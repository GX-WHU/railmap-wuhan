"""Reproduce the 2027-01-01 Wuhan stop-based plan from pinned, public snapshots."""
import argparse
import collections
import csv
from datetime import date, datetime, timedelta
from hashlib import sha256
import io
import json
from pathlib import Path
from urllib.request import urlopen
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "sources"
TARGET = date(2027, 1, 1)
ZERO = datetime.combine(TARGET, datetime.min.time())
STATIONS = "武汉 汉口 武昌 武汉东 天河机场 后湖 金银潭 天河街 花山南 左岭 南湖东 汤逊湖 庙山 普安 纸坊东 乌龙泉南 土地堂东 山坡东 盘龙城".split()
LOCAL = set(STATIONS)
COUNT = collections.Counter


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def get_inputs(folder):
    manifest = read(SOURCES / "snapshots-20261226.json")
    folder.mkdir(parents=True, exist_ok=True)
    for file, spec in manifest.items():
        path = folder / file
        if path.exists():
            payload = path.read_bytes()
        else:
            with urlopen(spec["url"], timeout=60) as response:
                payload = response.read()
        if sha256(payload).hexdigest() != spec["sha256"]:
            raise ValueError(f"Unexpected input version: {file}")
        if not path.exists():
            path.write_bytes(payload)


def stamp(m):
    return (ZERO + timedelta(minutes=m)).isoformat(timespec="minutes")+"+08:00"


def minute(x):
    s = x.replace(":", "")
    if len(s)!=4 or int(s[-2:]) >= 60 or int(s[:2]) >= 24:
        raise ValueError(x)
    return int(s[:2])*60 + int(s[-2:])


def local(stops):
    return tuple((n, a, b) for n, a, b in stops if n in LOCAL and a < 1440 and b >= 0)


def dated(stops, shift):
    return tuple((n, a-1440*shift, b-1440*shift) for n, a, b in stops)


def load_gtfs(path, days):
    def records(file):
        return csv.DictReader(io.TextIOWrapper(z.open(file+".txt"), encoding="utf-8-sig"))

    def gt(s):
        h, m, sec = map(int, s.split(":"))
        assert sec == 0
        return 60*h + m

    with zipfile.ZipFile(path) as z:
        stations = {r["stop_id"]:r["stop_name"] for r in records("stops")}
        services = collections.defaultdict(set)
        for r in records("calendar_dates"):
            if r["exception_type"]=="1":
                services[r["service_id"]].add(r["date"])
        trips = {r["trip_id"]:r for r in records("trips")}
        rows = collections.defaultdict(list)
        for r in records("stop_times"):
            rows[r["trip_id"]].append((int(r["stop_sequence"]), stations[r["stop_id"]],
                                          gt(r["arrival_time"]), gt(r["departure_time"])))
    out = {}
    for tid, r in trips.items():
        stops = tuple(row[1:] for row in sorted(rows[tid]))
        if not any(s[0] in LOCAL for s in stops):
            continue
        for day in days:
            if (TARGET-timedelta(days=day)).strftime("%Y%m%d") in services[r["service_id"]]:
                out[day,tid] = (r["route_id"].split("/"), dated(stops, day))
    return out


def snapshots(folder):
    app = read(folder/"app.json")
    assert app["meta"]["baseDate"] == "20261228"
    # Service-day lists are preferable to the unreliable day-of-week mask.
    days = {d:set(read(folder / f"{TARGET-timedelta(days=d)}.json")) for d in range(5)}
    compass, panorama = {}, {}
    for t in app["trains"]:
        seq = tuple((app["stations"][code][0], a if a is not None else b,
                     b if b is not None else a) for code, a, b in t["s"])
        for d in days:
            if t["n"] in days[d]:
                compass[d,t["n"]] = ([t["c"]]+t.get("a", []), dated(seq,d))
    station_table = read(folder/"linkboyxstations.json")["rows"]
    dates = read(folder/"linkboyxmeta.json")["dates"]
    for tid, main, joined, _, indices, raw in read(folder/"linkboyxtrains.json")["rows"]:
        seq = tuple((station_table[raw[i]][0],raw[i+1],raw[i+2]) for i in range(0,len(raw),5))
        for idx in indices:
            d = (TARGET - date.fromisoformat(dates[idx])).days
            if d in days:
                codes = list(dict.fromkeys([main]+(joined.split("/") if joined else [])))
                panorama[d,tid] = (codes, dated(seq,d))
    gtfs = load_gtfs(folder/"gtfs.zip", days)
    # Select a timetable nationally *before* applying the Wuhan filter.
    result = {}
    for d in days:
        for tid in sorted(days[d]):
            key = (d,tid)
            found = [(name, table[key]) for name, table in
                     [("compass",compass), ("panorama",panorama), ("gtfs",gtfs)] if key in table]
            if not found:
                continue
            name, (codes, seq) = found[0]
            section = local(seq)
            if not section:
                continue
            comparisons = {}
            for other, (labels, other_seq) in found[1:]:
                same = local(other_seq)==section
                if other=="panorama" and same and set(codes) < set(labels):
                    codes = labels
                comparisons[other] = ("full" if other_seq==seq else "local" if same else "differs")
            result[key] = dict(codes=codes, seq=seq, source=name, comparisons=comparisons)
            if key in panorama and key in compass and local(panorama[key][1]) != section:
                result[key]["alternate"] = local(panorama[key][1])
    return result


def newcity():
    trips = {}
    totals = COUNT()
    for line in (SOURCES/"newcity-20261228.txt").read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        key, *cols = line.split()
        if key.startswith("@"):
            branch, stations = key[1:], cols
            continue
        assert len(cols)==len(stations)
        route = []
        for n, cell in zip(stations, cols):
            if cell != "-":
                ts = [minute(s) for s in cell.split("/")]
                route.append((n, ts[0], ts[-1]))
        assert "武汉东" in (route[0][0],route[-1][0])
        c, *rest = key.split("/")
        codes = [c]+[c[:-len(x)]+x for x in rest]
        assert (0,c) not in trips
        trips[0,c] = dict(codes=codes, seq=tuple(route), source="newcity", branch=branch,
                          comparisons={}, printed=key)
        totals[branch]+=1
    assert totals == {"武咸":21,"武石":24,"武冈":18}
    return trips


def corroborate(trips):
    checks = read(SOURCES/"checks-20261226.json")
    by_code = collections.defaultdict(list)
    for rec in trips.values():
        rec["proof"] = collections.defaultdict(dict)
        for code in rec["codes"]:
            by_code[code].append(rec)
    unmatched = []
    hits = set()
    for report in checks["qunar"]:
        for code, x, de, y, ar in report["pairs"]:
            matched = []
            for rec in by_code[code]:
                seq = rec["seq"]
                starts = [i for i,(n,_,b) in enumerate(seq) if x==n and de==b]
                ends = [j for j,(n,a,_) in enumerate(seq) if y==n and ar==a]
                matched.extend((rec,i,j) for i in starts for j in ends if i<j)
            if len(matched)!=1:
                unmatched.append([code,x,de,y,ar])
                continue
            rec, i, j = matched[0]
            for k, field in ((i,"depart"),(j,"arrive")):
                if rec["seq"][k][0] in LOCAL:
                    rec["proof"][k].setdefault(field, {"code":code,"source":report["page"]})
                    hits.add((rec["codes"][0],rec["seq"][0][1]))
    assert len(unmatched)==1 and unmatched[0][0]=="Z138", unmatched
    for code, table in checks["gaotie"].items():
        (rec,) = by_code[code]
        seq = rec["seq"]
        assert len(seq)==len(table)
        for i, (n, a, b) in enumerate(table):
            assert n == seq[i][0]
            for j, item in [(1,a), (2,b)]:
                if item in ("","终点站"):
                    continue
                if minute(item) != seq[i][j]:
                    assert (code,n,j,item)==("Y718","汉口",1,"19:10")
                    rec["review"] = "元旦车次罗盘和 RailGo 均为汉口19:13到，另一版本19:10，19:19开一致"
                    continue
                if n in LOCAL:
                    rec["proof"][i]["arrive" if j==1 else "depart"] = {
                        "source":f"https://www.gaotie.com.cn/checi/{code}.html"}
    assert len(hits)==979
    # A dated timetable cross-check is useful, though the upstream data may overlap.
    for item in read(SOURCES/"railgo-20261226.json"):
        (rec,) = (r for (offset,_),r in trips.items()
                  if item["train"] in r["codes"] and item["date"]==str(TARGET-timedelta(days=offset)))
        for name, arrival, departure, label in item["times"]:
            (i,) = [i for i, (n, _, _) in enumerate(rec["seq"]) if n == name]
            assert label in rec["codes"]
            assert rec["seq"][i] == (name,minute(arrival),minute(departure))
            for field in ("arrive", "depart"):
                rec["proof"][i].setdefault(field, {"source":item["url"],"code":label,
                                                   "service_date_listed":item["service_date_listed"]})
    for field, instructions in checks["mtrWuhan"].items():
        for code, time in instructions.items():
            (rec,) = by_code[code]
            assert rec["seq"][[x[0] for x in rec["seq"]].index("武汉")][1 if field=="arrive" else 2] == minute(time)
            rec["mtr"] = {"station":"武汉",field:time}
    return len(hits), unmatched


def add_extra(trips):
    """Join runs published after the main daily lists, keeping each renumbering in one trip."""
    extra = read(SOURCES/"verified-extra-20270101.json")
    assert extra["service_date"] == str(TARGET) and extra["timezone"] == "Asia/Shanghai"
    for item in extra["trains"]:
        assert TARGET.strftime("%Y%m%d") in item["rundays"]
        rows = item["stops"]
        codes = list(dict.fromkeys(row[3] for row in rows))
        seq = tuple((n, minute(a), minute(b)) for n,a,b,_ in rows)
        # A fare listing confirms a departure number only at the origin of the quoted pair.
        departures, arrivals = {}, {}
        for page, code, origin, dep, destination, arr in item["qunar"]:
            assert page.rstrip("/").endswith("/" + str(TARGET))
            i, = [i for i,(n,_,b,c) in enumerate(rows) if (n,b,c)==(origin,dep,code)]
            j, = [j for j,(n,a,_,_) in enumerate(rows) if j>i and (n,a)==(destination,arr)]
            departures.setdefault(i, page)
            arrivals.setdefault(j, page)
        proof = {}
        for i,(name,_,_,label) in enumerate(rows):
            proof[i] = {}
            if i and name in LOCAL:
                proof[i]["arrive"] = dict(source=arrivals[i], code=rows[i-1][3],
                                           service_date_listed=True)
            if i+1 < len(rows):
                if name in LOCAL:
                    assert i in departures, (codes, name)
                proof[i]["depart"] = dict(source=departures.get(i, item["railgo"]), code=label,
                                           service_date_listed=True)
        key = (0, item.get("train_no", codes[0]))
        assert key not in trips
        trips[key] = dict(codes=codes, seq=seq, source="railgo", comparisons={},
                          proof=proof, timetable_url=item["railgo"])
    return extra


def export(trips, dest, extra):
    dest.mkdir(parents=True, exist_ok=True)
    rows, all_trains, differences = [], [], []
    seen, labels = set(), set()
    for (d,tid), rec in sorted(trips.items()):
        initial = str(TARGET-timedelta(days=d))
        code = "/".join(rec["codes"])
        uid = initial+"_"+tid
        seq = rec["seq"]
        assert seq not in seen and local(seq)
        seen.add(seq)
        for label in rec["codes"]:
            assert (initial,label) not in labels, (initial,label)
            labels.add((initial,label))
        calls = []
        new = rec["source"]=="newcity"
        check = "运营方时刻表" if new else "列车时刻旁证" if code[0]=="Y" or code in ("G1631","T1402") else "指定日期区间旁证"
        if "review" in rec:
            check = "元旦时刻已复核，另有旧版差异"
        if "alternate" in rec:
            differences.append({"trip":uid,"train":code,"preferred":local(seq),"alternate":rec["alternate"]})
            for i,(n,a,b) in enumerate(seq):
                if n in LOCAL:
                    assert set(rec["proof"][i])=={"arrive","depart"}
        for i,(n,a,b) in enumerate(seq):
            assert a<=b and (not i or seq[i-1][2]<a), (code,seq)
            arr = stamp(a) if i else None
            dep = stamp(b) if i+1<len(seq) else None
            here = n in LOCAL and a < 1440 and b >= 0
            stop = dict(station=n,arrive=arr,depart=dep,in_scope=here)
            proofs = rec["proof"].get(i,{})
            if proofs and (here or rec["source"]=="railgo"):
                stop["checks"] = proofs
            if here:
                if not new:
                    assert proofs, (uid,n)
                rows.append([n,arr or "",dep or "",code,seq[0][0],seq[-1][0],initial,
                             rec["source"],check,"、".join("到" if k=="arrive" else "发" for k in sorted(proofs)),uid,i+1])
            calls.append(stop)
        record = {k:v for k,v in rec.items() if k not in ("proof","seq","alternate")}
        record.update(id=uid,service_date=initial,stops=calls)
        all_trains.append(record)
    all_trains.sort(key=lambda t:next(s["arrive"] or s["depart"] for s in t["stops"] if s["in_scope"]))
    rows.sort(key=lambda r:(r[1] or r[2],r[0],r[3]))
    obj = {"date":str(TARGET),"timezone":"Asia/Shanghai","as_of":extra["as_of"],"kind":"passenger_plan_draft",
           "notice":"data/app.json 中的列车时刻来自中国铁路 12306 公开发布的时刻表，仅作出行参考，与 12306 无任何关联。转载或再分发本数据时请保留此说明。",
           "sources":{"compass":"https://github.com/et4f/train-compass/tree/0f1e3e9f7296b78815443e38aec3590166b72896/data",
                      "panorama":"https://github.com/linkboyx/railway-panorama/tree/496abcbe454204be1dcfaef03f923c5c956f1245/web/data",
                      "gtfs":"https://github.com/wensimehrp/chinese-railway-gtfs/releases/tag/gtfs-20261226-081537",
                      "newcity":"https://www.wuhan.gov.cn/zwgk/tzgg/202612/t20261225_2903334.shtml",
                      "mtr":"https://www.highspeed.mtr.com.hk/res/pdf/long-haul-train-timetable-new.pdf",
                      "railgo":"https://api.railgo.dev/"},
           "station_counts":{s:COUNT(row[0] for row in rows).get(s) for s in STATIONS},
           "trains":all_trains}
    assert len(all_trains)==1054 and len(rows)==1220 and len(differences)==8
    assert len({t["id"] for t in all_trains})==len(all_trains)
    assert sum("mtr" in rec for rec in all_trains)==10
    assert {t["codes"][0] for t in all_trains if t["source"]=="railgo"} == {
        "K4731", "K4738", "K4902", "D1107", "T4045"}
    events = COUNT()
    for train in all_trains:
        for stop in train["stops"]:
            if not stop["in_scope"]:
                continue
            for field in ("arrive", "depart"):
                if (stop[field] or "").startswith(str(TARGET)):
                    assert train["source"]=="newcity" or field in stop["checks"]
                    events[field]+=1
    assert events == {"arrive":928,"depart":932}
    write(dest/"timetable.json",obj)
    write(dest/"wuchang-differences.json",differences)
    write(dest/"pending.json", {
        "date": str(TARGET), "as_of": extra["as_of"], "timezone": extra["timezone"],
        "announced_without_times": [],
        "unconfirmed_station_service": [s for s,c in obj["station_counts"].items() if not c],
        **extra["review"]
    })
    with (dest/"stations.csv").open("w",newline="",encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["本站","计划到达","计划开车","全程车次号集合","始发站","终到站","始发日期","时刻来源","行程核对依据","本站额外核对字段","行程ID","站序"])
        w.writerows(rows)
    print(obj["station_counts"])
    print(COUNT(t["source"] for t in all_trains), len(rows), "stops")
    print("local fields with evidence", COUNT(row[9] for row in rows))


if __name__=="__main__":
    import sys
    sys.dont_write_bytecode = True
    if __package__:
        from .work_files import input_folder
    else:
        from work_files import input_folder
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache",type=Path,help="Keep or reuse downloaded snapshots in this directory")
    parser.add_argument("--out",type=Path,default=ROOT/"data"/str(TARGET))
    args = parser.parse_args()
    with input_folder(args.cache,"schedule") as cache:
        get_inputs(cache)
        trips = snapshots(cache)
    trips.update(newcity())
    print("Dated OD matches and exceptions:",corroborate(trips))
    extra = add_extra(trips)
    export(trips,args.out,extra)
