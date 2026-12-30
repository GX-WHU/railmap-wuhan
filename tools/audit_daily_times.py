"""Recheck dated local timetable disagreements without changing a replay.

Default: python tools/audit_daily_times.py
Rebuild evidence from local downloads: --cache DIR --gtfs TAG=ZIP [--gtfs ...].
Cache names: CODE.json (RailGo), search-CODE.json (12306), A-to-B.html (Qunar).
"""
import argparse
import csv
from datetime import date, datetime
from hashlib import sha256
import io
import json
from pathlib import Path
import re
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
DAY = "2026-12-27"
EVIDENCE = DOCS / "更新时刻证据.json"
REPORT = DOCS / "更新时刻分歧"
GTFS = "https://github.com/wensimehrp/chinese-railway-gtfs/releases/tag/"
RAILGO = "https://rg-api.zenglingkun.cn/api/v2/getTrainMain?"
SEARCH = "https://search.12306.cn/search/v1/train/search?"
QUOTES = "https://huoche.qunar.com/train/tickets/"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, obj):
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n"
    path.write_bytes(text.encode())


def sec(text):
    h, m, *s = map(int, text.split(":"))
    return h*3600 + m*60 + (s or [0])[0]


def stamp(n):
    return "" if n is None else f"{n//3600:02}:{n//60%60:02}"


def gtfs_calls(path, trains, local):
    """Check service date and complete route identity before comparing times."""
    with ZipFile(path) as z:
        def rows(name):
            return csv.DictReader(io.TextIOWrapper(z.open(name+".txt"), encoding="utf-8-sig"))
        stations = {r["stop_id"]: r["stop_name"] for r in rows("stops")}
        enabled = {(r["service_id"], r["date"]) for r in rows("calendar_dates")
                   if r["exception_type"] == "1"}
        wanted = {uid.split("_", 1)[1]: uid for uid in trains}
        stops = {}
        for r in rows("trips"):
            tid = r["trip_id"]
            if tid not in wanted:
                continue
            tr = trains[wanted[tid]]
            if ((r["service_id"], tr["day"].replace("-", "")) in enabled
                    and set(tr["codes"]).intersection(r["route_id"].split("/"))):
                stops[tid] = []
        for r in rows("stop_times"):
            if r["trip_id"] in stops:
                stops[r["trip_id"]].append((int(r["stop_sequence"]), stations[r["stop_id"]],
                                           sec(r["arrival_time"]), sec(r["departure_time"])))
    result = {}
    for tid, entries in stops.items():
        uid = wanted[tid]
        tr = trains[uid]
        entries.sort()
        if [e[1] for e in entries] != [s[0] for s in tr["stops"]]:
            continue
        shift = (date.fromisoformat(tr["day"])-date.fromisoformat(DAY)).days*86400
        result[uid] = [[name, a+shift if i else None, b+shift if i+1<len(entries) else None]
                       for i, (_, name, a, b) in enumerate(entries) if name in local]
    return result


def collect(cache, archives, trains, local):
    sources = {}
    rows = {uid: {"gtfs": {}, "od": []} for uid in trains}
    for ref in archives:
        tag, filename = ref.split("=", 1)
        path = Path(filename)
        sources[tag] = {"url": GTFS+tag, "sha256": sha256(path.read_bytes()).hexdigest()}
        for uid, calls in gtfs_calls(path, trains, local).items():
            rows[uid]["gtfs"][tag] = calls
    for uid, tr in trains.items():
        code = tr["codes"][0]
        compact = tr["day"].replace("-", "")
        file = cache/(code+".json")
        if file.is_file():
            data = read(file)["data"]
            ss = data["timetable"]
            if [s["station"] for s in ss] == [s[0] for s in tr["stops"]]:
                calls = [[s["station"], sec(s["arrive"]) if i else None,
                          sec(s["depart"]) if i+1<len(ss) else None]
                         for i, s in enumerate(ss) if s["station"] in local]
                rows[uid]["railgo"] = dict(url=RAILGO+f"trainNum={code}&date={compact}",
                                           calls=calls, listed=compact in data["rundays"])
        file = cache/("search-"+code+".json")
        if file.is_file():
            for r in read(file)["data"]:
                if (r["date"] == compact and r["train_no"] == uid.split("_", 1)[1]
                        and r["from_station"] == tr["stops"][0][0] and r["to_station"] == tr["stops"][-1][0]
                        and int(r["total_num"]) == len(tr["stops"])):
                    rows[uid]["identity"] = dict(url=SEARCH+f"keyword={code}&date={compact}", **r)
    # Only accept a quoted pair when both endpoints occur in the advertised order.
    pattern = re.compile(r'"trainNumber":"([^"]+)".*?"departureTime":"([^"]+)".*?"arrivalTime":"([^"]+)"'
                         r'.*?"departureStation":\{"@type":"TrainStation","name":"([^"]+)"'
                         r'.*?"arrivalStation":\{"@type":"TrainStation","name":"([^"]+)"')
    midnight = datetime.fromisoformat(DAY+"T00:00:00+08:00")
    for page in sorted(cache.glob("*-to-*.html")):
        for code, de, ar, a, b in pattern.findall(page.read_text("utf-8")):
            if de[:10] != DAY:
                continue
            x, y = [int((datetime.fromisoformat(h)-midnight).total_seconds()) for h in (de, ar)]
            for uid, tr in trains.items():
                if code not in tr["codes"]:
                    continue
                names = [s[0] for s in tr["stops"]]
                if a in names and b in names[names.index(a)+1:]:
                    rows[uid]["od"].append([code, a, x, b, y, QUOTES+page.stem+"/"+DAY])
    return dict(date=DAY, sources=sources, records=rows)


def snapshot(day):
    table = read(ROOT/"data"/day/"timetable.json")
    def clock(h):
        return sec(h[11:16]) if h else None
    return {tr["id"].split("_", 1)[1]:
            [[s["station"], clock(s["arrive"]), clock(s["depart"])]
             for s in tr["stops"] if s["in_scope"]]
            for tr in table["trains"] if tr["service_date"] == day}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--gtfs", action="append")
    args = parser.parse_args()
    if bool(args.cache) != bool(args.gtfs):
        parser.error("Use --cache and --gtfs together")
    packet = read(ROOT/"open-data"/DAY/"replay.json")
    alternatives = {r["id"]: r for r in packet["report"]["alternatives"]}
    trains = {tr["id"]: tr for tr in packet["rail"]["trains"] if tr["id"] in alternatives}
    if set(trains) != set(alternatives) or any(t["day"] != DAY for t in trains.values()):
        raise ValueError("This audit compares only the listed same-day departures")
    if args.cache:
        evidence = collect(args.cache, args.gtfs, trains, packet["rail"]["counts"])
        write(EVIDENCE, evidence)
    evidence = read(EVIDENCE)
    if evidence["date"] != DAY or set(evidence["records"]) != set(trains):
        raise ValueError("The evidence belongs to a different replay")
    november, december = snapshot("2026-11-22"), snapshot("2026-12-25")
    report, fields = [], []
    for uid, r in alternatives.items():
        tr = trains[uid]
        code = "/".join(tr["codes"])
        selected, alternate = r["selected"], r["alternate"]
        if selected != [s[:3] for s in tr["stops"] if s[3]]:
            raise ValueError("Stale alternatives: "+uid)
        tid = uid.split("_", 1)[1]
        ev = evidence["records"][uid]
        gt = [tag for tag, ss in ev["gtfs"].items() if ss == selected]
        rg = ev.get("railgo", {})
        dated = bool(rg.get("listed") and rg["calls"] == selected)
        identity = ev.get("identity", {}).get("url", "")
        conflicts = [tag for tag, ss in ev["gtfs"].items() if ss != selected]
        if rg.get("listed") and not dated:
            conflicts.append("RailGo")
        before, after = november.get(tid), december.get(tid)
        action = "keep" if (gt or dated) and not conflicts else "retain_review"
        extra = ""
        if tr["codes"][0] == "G3239":
            extra = "https://train-cn.buildhub.top/p/train-g3239/"
        details = []
        for i, (a, b) in enumerate(zip(selected, alternate)):
            if a[0] != b[0]:
                raise ValueError("Different stations: "+uid)
            for k, kind in [(1, "arrive"), (2, "depart")]:
                if a[k] == b[k]:
                    continue
                relevant = [(q[2] if k == 2 else q[4], q[5]) for q in ev["od"]
                            if q[1 if k == 2 else 3] == a[0]]
                if any(n != a[k] for n, _ in relevant):
                    raise ValueError("Recheck OD: "+uid)
                details.append([a[0], kind, a[k], b[k], [url for _, url in relevant]])
                fields.append([uid, code, a[0], "到" if k == 1 else "开", stamp(a[k]), stamp(b[k]),
                               (b[k]-a[k])//60, stamp(before[i][k]) if before else "",
                               stamp(after[i][k]) if after else "", "、".join(gt),
                               stamp(rg["calls"][i][k]) if rg else "",
                               ("是" if rg["listed"] else "未列出") if rg else "",
                               rg.get("url", ""), relevant[0][1] if relevant else "", identity, extra,
                               "保留主表" if action=="keep" else "保留，待核"])
        report.append(dict(id=uid, codes=tr["codes"], action=action, fields=details,
                           gtfs=gt, railgo_dated=dated, conflicts=conflicts,
                           matches_1122=before == alternate, matches_1225=after == selected,
                           identity=identity, reference=extra))
    with REPORT.with_suffix(".csv").open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["行程ID", "车次", "车站", "事件", "现选时刻", "备选时刻", "备选减现选分钟",
                    "11月22日", "12月25日", "相符GTFS版本", "RailGo时刻", "RailGo列明开行日",
                    "RailGo链接", "区间票链接", "国铁车次检索", "其他时刻参考", "建议"])
        w.writerows(fields)
    obj = dict(date=DAY, units="seconds since 00:00 Asia/Shanghai",
               field_schema=["station", "event", "selected", "alternate", "od_urls"],
               corrections=[], recommendations=report)
    write(REPORT.with_suffix(".json"), obj)
    print("Trips", len(report), "fields", len(fields), "GTFS", sum(bool(r["gtfs"]) for r in report),
          "RailGo dated", sum(r["railgo_dated"] for r in report),
          "OD fields", sum(bool(r[13]) for r in fields),
          "review", [r["codes"] for r in report if r["action"] != "keep"])


if __name__ == "__main__":
    main()

