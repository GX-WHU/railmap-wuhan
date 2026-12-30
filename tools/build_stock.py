"""Join dated passenger trainsets to built-in timetables and local replay packages.

No arguments rebuilds offline. --fetch adds missing rail.re records, --refresh
rechecks cached train numbers, and --daily YYYY-MM-DD downloads one completed
service day from Open CRH Tracker. No requests are made by the replay page.
"""
import argparse
import csv
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from io import StringIO
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from threading import Event, Lock
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
REGION = "wuhan"
BEIJING = timezone(timedelta(hours=8))
API = "https://api.rail.re/train/"
PREFIX = "window.STOCK_DATA="
TARGET = ROOT / "web" / "stock-data.js"
CODE = re.compile(r"[XGTKDCS][0-9]{1,4}")
STAMP = "%Y-%m-%d %H:%M"


def schedules(root):
    files = sorted((root / "web").glob("data-????-??-??.js"))
    if (root / "web/data.js").exists():
        files.append(root / "web/data.js")
    for file in files:
        s = file.read_text(encoding="utf8")
        if not s.startswith("window.RAIL="):
            raise ValueError(file)
        yield json.JSONDecoder().raw_decode(s.split("=", 1)[1])[0]
    for file in sorted((root / "open-data").glob("????-??-??/replay.json")):
        yield json.loads(file.read_text(encoding="utf8"))["rail"]


def runs(root):
    for table in schedules(root):
        day = table["date"]
        midnight = datetime.strptime(day, "%Y-%m-%d")
        for train in table["trains"]:
            code = train["codes"][0]
            if not CODE.fullmatch(code):
                continue
            first, last = train["stops"][0], train["stops"][-1]
            if first[2] is None or last[1] is None or last[1] <= first[2]:
                continue
            departure = midnight + timedelta(seconds=first[2])
            arrival = midnight + timedelta(seconds=last[1])
            if departure.date().isoformat() != train["day"]:
                continue
            if train["day"] < "2026-12-28" and code[0] in "TK":
                continue  # Before this timetable change these codes were conventional services.
            yield day, train, code, arrival.strftime(STAMP)


def atomic_write(path, content):
    if path.is_symlink():
        raise ValueError(path)
    text = content.encode("utf8")
    if path.is_file() and path.read_bytes() == text:
        return
    name = None
    try:
        with NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
            name = Path(tmp.name)
            tmp.write(text)
        name.replace(path)
    finally:
        if name is not None:
            name.unlink(missing_ok=True)


def valid_log(rows):
    if not isinstance(rows, list) or len(rows) > 10000:
        return False
    return all(isinstance(row, dict) and all(isinstance(row.get(key), str) and
               0 < len(row[key]) <= 64 for key in ("date", "train_no", "emu_no"))
               for row in rows)


def gather(roots, refresh=False, interval=1.0):
    """Limit all concurrent downloads together, keep only small JSON caches under the project."""
    jobs = defaultdict(set)
    weights = Counter()
    now = datetime.now(BEIJING).date()
    oldest = (now - timedelta(days=29)).isoformat()
    for root in roots:
        cache = root / ".cache" / "stock"
        if cache.resolve() != cache or (cache.parent.exists() and cache.parent.resolve() != cache.parent):
            raise ValueError("Cache must be local: " + str(cache))
        cache.mkdir(exist_ok=True, parents=True)
        tables = timetable(root)
        stock = root / "web" / "stock-data.js"
        published = check(read_stock(stock), tables) if not refresh and stock.is_file() else {}
        for date, entries in tables.items():
            for tid, (code, at, *_) in entries.items():
                if at[:10] > now.isoformat() or tid in published.get(date, {}):
                    continue
                jobs[code].add(cache / (code + ".json"))
                weights[code] += 3 if date >= oldest else 1

    lock, stop = Lock(), Event()
    wait_until = 0.0

    def fetch(code):
        nonlocal wait_until
        files = sorted(jobs[code])
        if stop.is_set():
            return "deferred"
        if not refresh and all(f.exists() for f in files):
            return "cached"
        with lock:
            if stop.wait(max(0, wait_until - monotonic())):
                return "deferred"
            wait_until = monotonic() + interval
        req = Request(API + code, headers={"Accept": "application/json", "User-Agent": "Railmap/1.0 (offline timetable validation)"})
        try:
            with urlopen(req, timeout=10) as resp:
                if resp.status != 200 or resp.url != API + code:
                    return "invalid"
                raw = resp.read(131073)
            if len(raw) > 131072:
                return "invalid"
            logs = json.loads(raw)
            if not valid_log(logs) or any(row["train_no"] != code for row in logs):
                return "invalid"
            for f in files:
                if f.exists():
                    old = json.loads(f.read_text(encoding="utf8"))
                    if not valid_log(old):
                        raise ValueError(f)
                    merged = {(r["date"], r["train_no"], r["emu_no"]): r for r in old + logs}
                    data = sorted(merged.values(), key=lambda row: row["date"], reverse=True)
                else:
                    data = logs
                atomic_write(f, json.dumps(data, ensure_ascii=False, separators=(",", ":")))
            return "received" if logs else "empty"
        except HTTPError as e:
            if e.code in (403, 429, 503):
                stop.set()
            return str(e.code)
        except (URLError, TimeoutError, ConnectionError, json.JSONDecodeError) as e:
            return type(e).__name__

    print("Queries:", len(jobs), flush=True)
    counts = Counter()
    with ThreadPoolExecutor(max_workers=2) as pool:
        queue = sorted(jobs, key=lambda k: (-weights[k], int(k[1:]), k))
        tasks = [pool.submit(fetch, code) for code in queue]
        for i, future in enumerate(as_completed(tasks), 1):
            counts[future.result()] += 1
            if i == len(jobs) or (i % 100 == 0 and not stop.is_set()):
                print(i, dict(counts), flush=True)
            if i >= 12 and counts["received"] + counts["empty"] + counts["cached"] < i / 2:
                stop.set()
    return counts

DAILY = "https://crh.lihugang.top/api/v2/exports/daily/"
COLUMNS = ["trainCode", "emuCode", "startStation", "endStation", "startTime", "endTime"]
UNIT = re.compile(r"(CR(?:H(?:[1-6]|380)[A-Z]{0,4}|[234]00[A-Z]{1,6}|200J[123][ABCD]))[0-9]{4}")


def parse_daily(text):
    reader = csv.DictReader(StringIO(text.lstrip("\ufeff")))
    if reader.fieldnames != COLUMNS:
        raise ValueError("Unexpected CSV columns")
    rows = list(reader)
    if not rows or any(None in row or any(v is None for v in row.values()) for row in rows):
        raise ValueError("Invalid daily CSV")
    return rows


def fetch_day(roots, day):
    date = datetime.strptime(day, "%Y-%m-%d")
    if date.strftime("%Y-%m-%d") != day or date.date() >= datetime.now(BEIJING).date():
        raise ValueError("Only completed days can be requested")
    url = DAILY + date.strftime("%Y%m%d")
    req = Request(url, headers={"Accept": "application/json", "User-Agent": "Railmap/1.0 (offline timetable validation)"})
    with urlopen(req, timeout=35) as response:
        if response.status != 200 or response.url != url:
            raise ValueError("Unexpected report source")
        raw = response.read(8388609)
    if len(raw) > 8388608:
        raise ValueError("Daily report too large")
    result = json.loads(raw)
    data = result["data"]
    if result["ok"] is not True or data["serviceDay"] != (date - datetime(1970, 1, 1)).days:
        raise ValueError("Export date mismatch")
    rows = parse_daily(data["content"])
    if data["total"] != len(rows):
        raise ValueError("Incomplete daily report")
    for root in roots:
        cache = root / ".cache" / "stock"
        if cache.resolve() != cache:
            raise ValueError(cache)
        cache.mkdir(parents=True, exist_ok=True)
        destination = cache / (day + ".csv")
        if destination.is_file() and len(parse_daily(destination.read_text(encoding="utf8"))) > len(rows):
            raise ValueError("Would truncate existing daily report")
        atomic_write(destination, data["content"])
    print("Daily:", day, len(rows))


def timetable(root):
    tables = defaultdict(dict)
    for date, train, code, at in runs(root):
        midnight = datetime.strptime(date, "%Y-%m-%d")
        start = midnight + timedelta(seconds=train["stops"][0][2])
        spec = (code, at, train["day"], train["stops"][0][0], train["stops"][-1][0], start.strftime("%H:%M"))
        prev = tables[date].setdefault(train["id"], spec)
        if prev != spec:
            raise ValueError(f"Multiple schedules for {train['id']}")
    return {date: dict(sorted(trains.items())) for date, trains in sorted(tables.items())}


# Only publish a pair when both numbers describe matching short trainsets.
# A tracking feed can also list replacements under the same train and minute.
SHORT = {
    "CRH1A", "CRH1AA", "CRH2A", "CRH2C", "CRH3A", "CRH3C", "CRH5A",
    "CRH380A", "CRH380B", "CRH380BG", "CRH380D", "CR300AF", "CR300BF", "CR400AF",
    "CR400BF", "CR400AFS", "CR400BFS", "CR400AFZ", "CR400BFZ",
}


def ambiguous(units):
    if not units or len(units) == 1:
        return False
    models = {u[:-4] for u in units}
    return len(units) != 2 or len(models) != 1 or not models.issubset(SHORT)


def includes(complete, partial):
    """Match CR200J serials if one feed omits its manufacturer or A/B revision."""
    for unit in partial:
        if unit in complete:
            continue
        match = re.fullmatch(r"CR200J([ABCD]?)([0-9]{4})", unit)
        if not match:
            return False
        variant, serial = match.groups()
        pattern = "CR200J[123]" + (variant or "[AB]") + serial
        if not any(re.fullmatch(pattern, u) for u in complete):
            return False
    return True


def units_record(code, at, units, source=None):
    ids = sorted(set(units))
    if not ids or ambiguous(ids) or not all(UNIT.fullmatch(u) for u in ids):
        raise ValueError((code, at, ids))
    models = sorted({UNIT.fullmatch(u).group(1) for u in ids})
    result = {"code": code, "at": at, "units": ids, "models": models}
    if source:
        result["source"] = source
    return result


def csv_arrival(service, arrival):
    # Open CRH Tracker denotes day offsets relative to the train's origin day.
    end = datetime.strptime(arrival, STAMP)
    offset = (end.date() - datetime.fromisoformat(service).date()).days
    if offset < 0:
        raise ValueError("Arrival before service day")
    return arrival[-5:] + (f"+{offset}" if offset else "")


def read_daily(cache, service):
    by_trip = defaultdict(set)
    path = cache / (service + ".csv")
    if path.is_file():
        for r in parse_daily(path.read_text(encoding="utf8")):
            start, end = ("".join(r[k].split()) for k in ("startStation", "endStation"))
            key = (r["trainCode"], start, end, r["startTime"], r["endTime"])
            unit = r["emuCode"].replace("-", "").strip()
            by_trip[key].add(unit)
    return by_trip


def check(dataset, tables):
    if dataset.get("schema") != 1 or dataset.get("region") != REGION or dataset.get("source") != "https://rail.re/":
        raise ValueError("Invalid source or schema")
    dates = dataset["dates"]
    if not set(dates).issubset(tables):
        raise ValueError("Schedule dates differ")
    schedules_seen = Counter()
    for date, trips in dates.items():
        for key, entry in trips.items():
            code, at, service, *_ = tables[date][key]
            source = entry.get("source")
            if source and source != DAILY + service.replace("-", ""):
                raise ValueError("Source day inconsistent for " + key)
            if entry != units_record(code, at, entry["units"], source):
                raise ValueError("Trainset does not match schedule: " + key)
            schedules_seen[(date, code, at)] += 1
    if max(schedules_seen.values(), default=0) > 1:
        raise ValueError("Duplicate train/date/time in schedule")
    return dates


def read_stock(path):
    s = path.read_text(encoding="utf8").strip()
    if not s.startswith(PREFIX) or not s.endswith(";"):
        raise ValueError(path)
    return json.loads(s[len(PREFIX):-1])


def build(root, target, check_only=False):
    cache = root / ".cache" / "stock"
    if cache.resolve() != cache:
        raise ValueError(cache)
    tables = timetable(root)
    previous = {}
    if target.is_file():
        previous = check(read_stock(target), tables)
    elif check_only:
        raise FileNotFoundError(target)
    saved = {date: {} for date in tables}
    dataset = {"schema": 1, "region": REGION, "source": "https://rail.re/", "dates": saved}
    daily, rail, stats = {}, {}, Counter()
    for date, services in tables.items():
        for tid, (code, at, service, start, end, depart) in services.items():
            if service not in daily:
                daily[service] = read_daily(cache, service)
            if code not in rail:
                groups = defaultdict(set)
                path = cache / (code + ".json")
                if path.is_file():
                    rows = json.loads(path.read_text(encoding="utf8"))
                    if not valid_log(rows):
                        raise ValueError(path)
                    for r in rows:
                        if r["train_no"] == code:
                            groups[r["date"]].add(r["emu_no"])
                rail[code] = groups

            # rail.re stamps the terminal arrival, which may be on the next day.
            log = rail[code].get(at)
            assignment = daily[service].get((code, start, end, depart, csv_arrival(service, at)))
            old = previous.get(date, {}).get(tid)
            if old:
                if old.get("source") and not assignment:
                    assignment = set(old["units"])
                if not old.get("source") and not log:
                    log = set(old["units"])
            if ambiguous(log):
                stats["ambiguous log"] += 1
                if not assignment or ambiguous(assignment) or not assignment.issubset(log):
                    continue
                log = None
            if ambiguous(assignment):
                stats["ambiguous export"] += 1
                if not log or not log.issubset(assignment):
                    continue
                assignment = None
            if assignment and log and assignment != log:
                # The 30-row rail.re cutoff can split a two-unit train. Never combine
                # distinct records to infer coupling. Prefer a single complete source.
                if includes(assignment, log):
                    log = None
                elif includes(log, assignment):
                    assignment = None
                else:
                    stats["disagreements"] += 1
                    continue
            if not assignment and not log:
                continue
            source = DAILY + service.replace("-", "") if assignment else None
            try:
                record = units_record(code, at, assignment or log, source)
            except ValueError:
                stats["invalid units"] += 1
                continue
            if old and not includes(record["units"], old["units"]):
                raise ValueError("Changed evidence: " + tid)
            saved[date][tid] = record
            stats["daily" if assignment else "rail.re"] += 1
            if log and assignment:
                stats["agreement"] += 1
            if len(record["units"]) == 2:
                stats["paired"] += 1
    if not sum(map(len, saved.values())):
        raise ValueError("No assignments to save")
    check(dataset, tables)
    for date, runs_for_day in saved.items():
        if set(previous.get(date, {})) - set(runs_for_day):
            raise ValueError("Would remove previous evidence: " + date)
        print(date, len(runs_for_day), "/", len(tables[date]))
    print(dict(stats))
    if check_only:
        if previous != saved:
            raise ValueError("Cached evidence has changed. Rebuild to incorporate it.")
    else:
        atomic_write(target, PREFIX + json.dumps(dataset, ensure_ascii=False, separators=(",", ":")) + ";\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--check", action="store_true", help="validate the existing assignments offline")
    modes.add_argument("--fetch", action="store_true", help="query missing rail.re entries, respecting limits")
    modes.add_argument("--refresh", action="store_true", help="also refresh already fetched rail.re entries")
    modes.add_argument("--daily", metavar="YYYY-MM-DD", help="get one completed service day from Open CRH Tracker")
    args = parser.parse_args()
    if args.fetch or args.refresh:
        gather([ROOT], refresh=args.refresh)
    elif args.daily:
        try:
            fetch_day([ROOT], args.daily)
        except HTTPError as exc:
            wait = exc.headers.get("Retry-After")
            hint = f" Retry after {wait}s." if wait else ""
            parser.error(f"Daily export unavailable (HTTP {exc.code}).{hint}")
    build(ROOT, TARGET, args.check)


if __name__ == "__main__":
    main()
