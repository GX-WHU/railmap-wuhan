"""Build the two historical Wuhan passenger timetables from fixed daily snapshots."""
import argparse
from collections import Counter, defaultdict
import csv
from datetime import date, datetime, timedelta
import gzip
from hashlib import sha256
import io
import json
from pathlib import Path
from urllib.request import urlopen
import zipfile

if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

if __package__:
    from .build_schedule import ROOT, SOURCES, STATIONS, LOCAL, dated, local, read, write
    from .work_files import input_folder
else:
    from build_schedule import ROOT, SOURCES, STATIONS, LOCAL, dated, local, read, write
    from work_files import input_folder


MANIFEST = SOURCES / "history-snapshots.json"
NEWCITY = "https://www.wuhan.gov.cn/hdjl/rdhy/202610/t20261009_2858147.shtml"
NOTICE = ("data/app.json 中的列车时刻来自中国铁路 12306 公开发布的时刻表，仅作出行参考，"
          "与 12306 无任何关联。转载或再分发本数据时请保留此说明。")
# November GTFS only lists the initial number. December route_id sorts the aliases.
# Keep the initial train code first, independently of how the train is numbered in Wuhan.
EXTRA = {
    "2026-11-22": {
        (1, "41000K42880C"): ["K4288", "K4285"],
        (0, "4e000G242102"): ["G2421", "G2424"],
        (0, "39000D30120T"): ["D3012", "D3009"],
    },
    "2026-12-25": {
        (0, "39000V535202"): ["V5352", "V5353"],
        (0, "42000V535401"): ["V5354", "V5351"],
        (2, "87000V129500"): ["V1295", "V1298"],
        (0, "490000G95403"): ["G954", "G951"],
    },
}


def collect_inputs(spec, folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name, source in spec["files"].items():
        f = folder / name
        if f.exists():
            data = f.read_bytes()
        else:
            with urlopen(source["url"], timeout=120) as remote:
                data = remote.read()
        if sha256(data).hexdigest() != source["sha256"]:
            raise ValueError(f"Unexpected version of {name}")
        if not f.exists():
            f.write_bytes(data)


def gtfs(path, dates):
    """Read just the dated services with a Wuhan call. Arrival hours can exceed 23."""
    def records(name):
        return csv.DictReader(io.TextIOWrapper(z.open(name+".txt"), encoding="utf-8-sig"))

    def minutes(text):
        h, m, s = map(int, text.split(":"))
        if s != 0:
            raise ValueError(text)
        return h * 60 + m

    selected = {day.strftime("%Y%m%d"): i for i, day in enumerate(dates)}
    with zipfile.ZipFile(path) as z:
        stations = {r["stop_id"]: r["stop_name"] for r in records("stops")}
        services = defaultdict(set)
        for row in records("calendar_dates"):
            when = row["date"]
            if row["exception_type"] == "1" and when in selected:
                services[row["service_id"]].add(selected[when])
        trips = {r["trip_id"]: r for r in records("trips") if r["service_id"] in services}
        stops = defaultdict(list)
        for r in records("stop_times"):
            if r["trip_id"] in trips:
                stops[r["trip_id"]].append((int(r["stop_sequence"]), stations[r["stop_id"]],
                                            minutes(r["arrival_time"]), minutes(r["departure_time"])))
    for tid, trip in trips.items():
        seq = [x[1:] for x in sorted(stops[tid])]
        for i in sorted(services[trip["service_id"]]):
            if local(dated(seq, i)):
                aliases = trip["route_id"].split("/")
                initial = trip["trip_short_name"]
                if initial not in aliases:
                    raise ValueError(("GTFS trip vs route number", tid, initial, aliases))
                yield i, tid, [initial] + [c for c in aliases if c != initial], seq


def extract(target, spec, folder):
    collect_inputs(spec, folder)
    dates = [target - timedelta(days=i) for i in range(5)]
    result = {"panorama": [], "compass": [], "gtfs": []}
    # Panorama's Dec 24 publication also covers Dec 25. Always use the day index
    # in meta.json, not the commit date or a day-of-week rule.
    for i, service in enumerate(dates):
        pub = min(service, date(2026, 12, 24)).strftime("%m-%d")
        stations = read(folder / f"{pub}-stations.json")["rows"]
        idx = read(folder / f"{pub}-meta.json")["dates"].index(str(service))
        for tid, main, joint, _, active, raw in read(folder / f"{pub}-trains.json")["rows"]:
            if idx not in active:
                continue
            seq = [(stations[raw[j]][0].strip(), raw[j+1], raw[j+2])
                   for j in range(0, len(raw), 5)]
            if local(dated(seq, i)):
                codes = list(dict.fromkeys([main] + (joint.split("/") if joint else [])))
                result["panorama"].append([i, tid, codes, seq])

    if "app.json" in spec["files"]:
        app = read(folder / "app.json")["previous"]
        if app["meta"]["window"] != {"from": "2026-12-21", "to": "2026-12-27"}:
            raise ValueError("Unexpected Train Compass timetable window")
        ids = [set(read(folder / f"{day}.json")) for day in dates]
        for t in app["trains"]:
            seq = [("".join(app["stations"][n][0].split()), a if a is not None else b,
                    b if b is not None else a) for n, a, b in t["s"]]
            # An origin has no incoming time and a terminal has no outgoing time.
            # V437 has a spurious next-day departure at its terminus in this file.
            seq[0] = (seq[0][0], seq[0][2], seq[0][2])
            seq[-1] = (seq[-1][0], seq[-1][1], seq[-1][1])
            for i, day_ids in enumerate(ids):
                if t["n"] in day_ids and local(dated(seq, i)):
                    result["compass"].append([i, t["n"], [t["c"]] + t.get("a", []), seq])
    name = next(n for n in spec["files"] if n.endswith(".zip"))
    result["gtfs"] = list(gtfs(folder / name, dates))
    return json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def archive(day, spec, cache, refresh):
    path = SOURCES / f"history-{day}.json.gz"
    data = extract(date.fromisoformat(day), spec, cache) if refresh else gzip.decompress(path.read_bytes())
    if sha256(data).hexdigest() != spec["archive_sha256"]:
        raise ValueError(f"Unrecognized snapshot for {day}")
    if refresh:
        path.write_bytes(gzip.compress(data, mtime=0))
    return json.loads(data)


def november_exclusions(tables):
    """Resolve only the three overlapping services checked against the November calendar."""
    panorama, active = tables["panorama"], tables["gtfs"]
    # The first two alternatives start on December 1. On November 22
    # C9262 takes over the Wuhan–Badong section of the suspended G1156.
    alternatives = {
        "39000G687904": "39000G68210F",
        "7b000G688001": "7b000G682202",
        "63000G115601": "4e000C926200",
    }
    for old, current in alternatives.items():
        if (0, old) in active or (0, current) not in active:
            raise ValueError(("Review operating dates", old, current))
        original = panorama[0, old][1]
        replacement = panorama[0, current][1]
        if old == "63000G115601":
            if replacement != active[0, current][1] or replacement[0][0] != "武汉":
                raise ValueError(("Review short service", current))
            # C9262 starts in Wuhan. Only G1156 has an arrival from the south.
            section = original[-len(replacement):]
            station, _, departure = section[0]
            original = ((station, departure, departure),) + section[1:]
        if original != replacement:
            raise ValueError(("Review overlapping trips", old, current))
    return {(0, tid) for tid in alternatives}


def select(day, archived):
    tables = {}
    for name, rows in archived.items():
        table = {(i, tid): (codes, dated(stops, i)) for i, tid, codes, stops in rows}
        if len(table) != len(rows):
            raise ValueError(f"Duplicate service in {name}")
        tables[name] = table
    excluded = november_exclusions(tables) if day == "2026-11-22" else set()
    trips, differences = [], []
    for key in sorted((tables["panorama"].keys() | EXTRA[day].keys()) - excluded):
        i, tid = key
        source = next(s for s in ("compass", "panorama", "gtfs") if key in tables[s])
        if day == "2026-12-25" and tid == "38000G116308":
            # G1163: 10:20 would leave only five minutes for 57.7 km to 明港东.
            # The date-specific Panorama record has 10:08, also seen in both adjacent editions.
            assert tables["panorama"][key][1][3:5] == (("驻马店西",602,608),("明港东",625,632))
            source = "panorama"
        primary, seq = tables[source][key]
        if key in EXTRA[day]:
            codes = EXTRA[day][key]
            assert set(tables["gtfs"][key][0]) <= set(codes)
        else:
            codes = tables["panorama"][key][0]
        assert set(primary) <= set(codes)
        if tid == "41000K42880C":
            # At Zhengzhou the GTFS arrival is assigned the departure's calendar date.
            assert seq[5] == ("郑州", 1435, 23)
            seq = seq[:5] + (("郑州", -5, 23),) + seq[6:]
        compare = {}
        for name, table in tables.items():
            if name == source or key not in table:
                continue
            other = table[key][1]
            compare[name] = "full" if seq == other else "local" if local(seq) == local(other) else "differs"
            if compare[name] == "differs":
                service = date.fromisoformat(day) - timedelta(days=i)
                differences.append({"id": f"{service}_{tid}", "train": "/".join(codes),
                                    "selected": source, "other": name,
                                    "calls": local(seq), "alternate": local(other)})
        trips.append((i, tid, codes, seq, source, compare))
    if len({r[3] for r in trips})!=len(trips):
        raise ValueError("Duplicate itinerary with identical times")
    return trips, differences


def export(day, trips, differences, spec, out):
    target = date.fromisoformat(day)
    zero = datetime.combine(target, datetime.min.time())
    folder = out / day
    folder.mkdir(exist_ok=True, parents=True)
    sources = dict(spec["sources"])

    def stamp(m):
        return (zero + timedelta(minutes=m)).isoformat(timespec="minutes") + "+08:00"

    trains = []
    for i, tid, codes, seq, src, comparisons in trips:
        service = str(target - timedelta(days=i))
        stops = []
        for j, (n, a, b) in enumerate(seq):
            stops.append(dict(station=n, arrive=stamp(a) if j else None,
                              depart=stamp(b) if j+1 < len(seq) else None,
                              in_scope=n in LOCAL and a < 1440 and b >= 0))
        trains.append(dict(codes=codes, source=src, comparisons=comparisons,
                           id=service+"_"+tid, service_date=service, stops=stops))
    newcity = SOURCES / f"newcity-{day}.json"
    if newcity.is_file():
        trains.extend(read(newcity))
        sources["newcity"] = NEWCITY
    rows = []
    labels, unique = set(), set()
    trains.sort(key=lambda t: next(s["arrive"] or s["depart"] for s in t["stops"] if s["in_scope"]))
    for train in trains:
        stops = train["stops"]
        assert train["id"] not in unique
        unique.add(train["id"])
        for code in train["codes"]:
            key = (train["service_date"], code)
            assert key not in labels, key
            labels.add(key)
        assert stops[0]["depart"][:10] == train["service_date"]
        for j, s in enumerate(stops):
            a, b = s["arrive"], s["depart"]
            assert (a is None) == (j == 0) and (b is None) == (j == len(stops)-1)
            assert not j or stops[j-1]["depart"] < a, train["id"]
            assert not (a and b) or a <= b
            assert s["in_scope"] == (s["station"] in LOCAL and (a or b)[:10] <= day <= (b or a)[:10])
            if not s["in_scope"]:
                continue
            note = "运营方时刻表" if train["source"] == "newcity" else "历史开行日及全程时刻"
            rows.append([s["station"], a or "", b or "", "/".join(train["codes"]),
                         stops[0]["station"], stops[-1]["station"], train["service_date"],
                         train["source"], note, "", train["id"], j+1])
    rows.sort(key=lambda r: (r[1] or r[2], r[0], r[3]))
    counts = Counter(r[0] for r in rows)
    total = (898, 1038) if day == "2026-11-22" else (971, 1137)
    n = 63 if newcity.is_file() else 0
    assert (len(trains), len(rows)) == (total[0]+n, total[1]+n)
    obj = dict(date=day, timezone="Asia/Shanghai", as_of="2026-12-26",
               kind="passenger_plan_draft", notice=NOTICE if "compass" in sources else "历史计划时刻，仅供回放参考。",
               sources=sources, station_counts={s: counts.get(s) for s in STATIONS}, trains=trains)
    write(folder / "timetable.json", obj)
    write(folder / "history-differences.json", differences)
    with (folder / "stations.csv").open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["本站", "计划到达", "计划开车", "全程车次号集合", "始发站", "终到站", "始发日期",
                    "时刻来源", "行程核对依据", "本站额外核对字段", "行程ID", "站序"])
        w.writerows(rows)
    print(day, len(trains), "trips", len(rows), "calls", Counter(t["source"] for t in trains))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh", action="store_true", help="Re-extract archived rows from pinned inputs")
    parser.add_argument("--cache", type=Path, help="Keep or reuse downloaded snapshots during --refresh")
    parser.add_argument("--out", type=Path, default=ROOT / "data")
    parser.add_argument("--date", choices=EXTRA)
    args = parser.parse_args()
    with input_folder(args.cache if args.refresh else SOURCES, "history") as cache:
        for day, spec in read(MANIFEST).items():
            if args.date is None or args.date == day:
                data = archive(day, spec, cache, args.refresh)
                export(day, *select(day, data), spec, args.out)
