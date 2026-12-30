"""Find optional non-stop Wuhan crossings in the pinned historical archives."""
from argparse import ArgumentParser
import csv
from datetime import date, datetime, timedelta
import io
from pathlib import Path
import zipfile
if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

from history_schedule import collect_inputs, MANIFEST, LOCAL, read, write, SOURCES

# Same station mileages and outer boundaries as the January interpolation.
KM = {"北京西":0,"保定东":139,"石家庄":274,"郑州东":686,"长沙南":1584,
      "祁东":1834,"广州北":2244,"广州":2271,"广州南":2291}


def extract(day, spec, folder):
    collect_inputs(spec, folder)
    target = date.fromisoformat(day)
    midnight = datetime.combine(target, datetime.min.time())
    aliases = read(SOURCES / "through-codes-20261121.json")
    gtfs = folder / next(n for n in spec["files"] if n.endswith(".zip"))
    result = []
    with zipfile.ZipFile(gtfs) as archive:
        def rows(name):
            return csv.DictReader(io.TextIOWrapper(archive.open(name + ".txt"), encoding="utf-8-sig"))
        active = {(x["service_id"], x["date"]) for x in rows("calendar_dates") if x["exception_type"]=="1"}
        trips = {t["trip_id"]:t["service_id"] for t in rows("trips")}
    for offset in (0, 1):
        origin = target - timedelta(days=offset)
        prefix = min(origin, date(2026,12,24)).strftime("%m-%d")
        idx = read(folder / f"{prefix}-meta.json")["dates"].index(str(origin))
        names = read(folder / f"{prefix}-stations.json")["rows"]
        for uid, main, joint, kind, days, raw in read(folder / f"{prefix}-trains.json")["rows"]:
            if kind not in ("D","G") or idx not in days:
                continue
            if (trips.get(uid),origin.strftime("%Y%m%d")) not in active:
                continue
            seq = [(names[raw[i]][0].strip(),raw[i+1]-1440*offset,raw[i+2]-1440*offset)
                   for i in range(0,len(raw),5)]
            if any(n in LOCAL for n,_,_ in seq):
                continue
            for (_,_,dep), (_,arr,_) in zip(seq,seq[1:]):
                if arr<=dep:
                    raise ValueError(uid)
            for (a,_,dep),(b,arr,_) in zip(seq,seq[1:]):
                # Only the archived D939 has a checked Jingguang–Hukun connection.
                # Do not infer a Wuhan crossing for other trains serving Huaihua.
                if (str(origin), uid, main, a, b) == (
                        "2026-11-21", "240000D9391Q", "D939", "郑州东", "怀化南"):
                    x, y = KM[a], KM["长沙南"] + (1415 - 1083)
                else:
                    x, y = KM.get(a,1222), KM.get(b,1222)
                if min(x,y)>=1160 or max(x,y)<=1286:
                    continue
                def seconds(km):
                    return round(60*(dep+(arr-dep)*(km-x)/(y-x)))
                start,end = sorted([seconds(1160),seconds(1286)])
                if end<=0 or start>=86400:
                    continue
                codes = list(dict.fromkeys([main] + (joint.split("/") if joint else [])))
                number = main
                if len(codes)>1:
                    url = ("https://rg-api.zenglingkun.cn/api/v2/getTrainMain?trainNum=" + main +
                           "&date=" + origin.strftime("%Y%m%d"))
                    number, = [c for station,c,stamp in aliases[url] if station==a and
                               c in codes and stamp == f"{dep//60%24:02}:{dep%60:02}"]
                def stamp(m):
                    return (midnight+timedelta(minutes=m)).isoformat(timespec="minutes")+"+08:00"
                stops = [dict(station=n, arrive=stamp(s) if i else None,
                              depart=stamp(t) if i<len(seq)-1 else None, in_scope=False)
                         for i,(n,s,t) in enumerate(seq)]
                direction = ["信阳东向","咸宁北向"]
                result.append(dict(id=f"{origin}_{uid}", service_date=str(origin), codes=codes,
                                   source="panorama", pass_code=number, stops=stops,
                                   segment=[a,b], km=[x,y], window=[start,end],
                                   through=direction if x<y else direction[::-1]))
    return sorted(result,key=lambda r:r["window"])


if __name__=="__main__":
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("--cache",type=Path,required=True)
    args=parser.parse_args()
    for day,spec in read(MANIFEST).items():
        data=extract(day,spec,args.cache)
        print(day,len(data),[tr["pass_code"] for tr in data])
        write(SOURCES/f"through-{day}.json",data)
