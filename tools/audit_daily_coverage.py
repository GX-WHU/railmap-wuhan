"""Check the 2026-12-27 replay against independent GTFS archives and dated train labels.

Run with Python 3.10+ from any directory. Supply --cache to reuse archives named
gtfs-YYYYMMDD-HHMMSS.zip. The GTFS exported by this app is never an input.
"""
from argparse import ArgumentParser
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.request import urlopen
import csv
import io
import json
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
DAY = date(2026, 12, 27)
TAGS = ("gtfs-20261221-054817", "gtfs-20261225-083118", "gtfs-20261226-081537")
BASE = "https://github.com/wensimehrp/chinese-railway-gtfs/releases/download"


def read(path):
    return json.loads(path.read_text("utf-8-sig"))


def archive(tag, cache):
    target = cache / (tag + ".zip")
    if not target.exists():
        cache.mkdir(parents=True, exist_ok=True)
        with urlopen(f"{BASE}/{tag}/output_gtfs.zip", timeout=60) as response:
            content = response.read()
        if not zipfile.is_zipfile(io.BytesIO(content)):
            raise ValueError(f"Invalid archive for {tag}")
        target.write_bytes(content)
    return zipfile.ZipFile(target)


def minutes(stamp):
    h, m, s = map(int, stamp.split(":"))
    return h * 60 + m + s / 60


def read_gtfs(z, local):
    def rows(name):
        with z.open(name + ".txt") as raw:
            yield from csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig"))

    offsets = defaultdict(set)
    for r in rows("calendar_dates"):
        diff = (DAY - datetime.strptime(r["date"], "%Y%m%d").date()).days
        if 0 <= diff <= 4 and r["exception_type"] == "1":
            offsets[r["service_id"]].add(diff)
    trips = {r["trip_id"]: (r["trip_short_name"], offsets[r["service_id"]])
             for r in rows("trips") if r["service_id"] in offsets}
    stations = {r["stop_id"]: r["stop_name"] for r in rows("stops") if r["stop_name"] in local}
    calls = defaultdict(list)
    for r in rows("stop_times"):
        uid = r["trip_id"]
        station = stations.get(r["stop_id"])
        if uid not in trips or not station:
            continue
        a, b = minutes(r["arrival_time"]), minutes(r["departure_time"])
        if a > b and a - b > 720:
            a -= 1440  # Some archive rows represent a midnight stop as 47:xx to 24:xx.
        calls[uid].append((int(r["stop_sequence"]), station, a, b))
    for uid, (code, days) in trips.items():
        for offset in days:
            start = offset * 1440
            names = tuple(n for _, n, a, b in sorted(calls.get(uid, ())) if a < start+1440 and b >= start)
            yield str(DAY - timedelta(days=offset)), code, uid, names


def main():
    if __package__:
        from .work_files import input_folder
    else:
        from work_files import input_folder
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, help="Keep or reuse GTFS archives in this directory")
    parser.add_argument("--output", type=Path, default=ROOT/"docs"/f"更新覆盖-{DAY}.csv")
    args = parser.parse_args()
    with input_folder(args.cache, "gtfs") as cache:
        audit(cache, args.output)


def audit(cache, output):
    rail = read(ROOT/"open-data"/str(DAY)/"replay.json")["rail"]
    assert rail["date"] == str(DAY)
    local = set(rail["counts"])
    trains = rail["trains"]
    codes = (ROOT/"web"/"daily-codes.js").read_text("utf-8-sig")
    verified = json.loads(codes.split("=", 1)[1].strip().rstrip(";"))
    by_code, by_id, errors = {}, {}, defaultdict(list)
    calls = Counter()
    signatures = {}
    for t in trains:
        uid = t["id"]
        if uid in by_id:
            raise ValueError(f"Duplicate ID {uid}")
        by_id[uid] = t
        signature = tuple(tuple(s[:3]) for s in t["stops"])
        if signature in signatures:
            errors[uid].append("同站同刻重复行程 " + signatures[signature])
        signatures[signature] = uid
        evidence = verified.get(uid)
        if evidence and [s[0] for s in evidence["labels"]] != [s[0] for s in t["stops"]]:
            errors[uid].append("换号资料站序变化")
            evidence = None
        for code in set(t["codes"]) | set(evidence["codes"] if evidence else ()):
            key = t["day"], code
            if key in by_code:
                errors[uid].append("同始发日重复车次 " + code)
            by_code[key] = uid
        points = {tuple(p) for run in t["paths"] for p in run}
        for n, arrival, departure, live, *_ in t["stops"]:
            a = arrival if arrival is not None else departure
            b = departure if departure is not None else arrival
            if bool(live) != (n in local and a < 86400 and b >= 0):
                errors[uid].append(n + "停站日界有误")
            if live:
                calls[n] += 1
                if (n, a, b) not in points:
                    errors[uid].append(n + "路径缺少原始到发")
        if not any(run[0][1] < 86400 and run[-1][2] >= 0 for run in t["paths"]):
            errors[uid].append("当天无区间")
    assert all(calls[n] == (count or 0) for n, count in rail["counts"].items())

    dates = defaultdict(set)
    missing = defaultdict(set)
    for tag in TAGS:
        with archive(tag, cache) as z:
            for day, code, tid, names in read_gtfs(z, local):
                uid = by_code.get((day, code))
                if not uid:
                    if names:
                        missing[(day, code, tid, names)].add(tag)
                    continue
                if not names and not by_id[uid].get("pass"):
                    continue
                dates[uid].add(tag)
                actual = tuple(s[0] for s in by_id[uid]["stops"] if s[3])
                if names != actual:
                    errors[uid].append(tag + " 市内停站有差异")

    # The local suburban timetable is published separately from national GTFS.
    local_plan = read(ROOT/"sources"/"newcity-2026-12-25.json")
    for plan in local_plan:
        uid = by_code.get((str(DAY), plan["codes"][0]))
        if not uid:
            raise ValueError(f"Missing regional train {plan['codes']}")
        def clock(value):
            return None if value is None else minutes(value[11:16]+":00") * 60
        if [(s["station"], clock(s["arrive"]), clock(s["depart"])) for s in plan["stops"]] != [
                tuple(s[:3]) for s in by_id[uid]["stops"]]:
            errors[uid].append("新城快线公布表不一致")

    totals = Counter()
    with output.open("w", encoding="utf-8-sig", newline="") as stream:
        out = csv.writer(stream)
        out.writerow(["始发日", "行程标识", "回放车次", "类别", "当日市内客停", "回放来源",
                      *TAGS, "区间车次依据", "核查结果"])
        for t in trains:
            uid = t["id"]
            kind = "邻日片段" if t.get("adjacent") else "过境推算" if t.get("pass") else "客停"
            names = [s[0] for s in t["stops"] if s[3]]
            if errors[uid]:
                status = "、".join(errors[uid])
            elif t["src"] == "newcity":
                status = "新城快线公布表一致"
            elif not dates[uid]:
                status = "三版GTFS未匹配，不能据此判停运"
            elif kind == "客停":
                status = "始发日与市内停站匹配"
            else:
                status = "始发日匹配，区间时刻为推算"
            totals[status] += 1
            out.writerow([t["day"], uid, "/".join(t["codes"]), kind, "、".join(names), t["src"],
                          *["是" if tag in dates[uid] else "" for tag in TAGS],
                          verified.get(uid, {}).get("source", ""), status])
        for (day, code, tid, names), tags in sorted(missing.items()):
            out.writerow([day, tid, code, "未匹配", "、".join(names), "GTFS",
                          *["是" if tag in tags else "" for tag in TAGS], "", "待核开行"])
    print(dict(totals))
    print(f"GTFS unmatched station services: {len(missing)}. Replay anomalies: {sum(map(bool, errors.values()))}.")
    if missing or any(errors.values()):
        raise SystemExit(1)


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    main()
