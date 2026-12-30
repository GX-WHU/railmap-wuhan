"""Look up station platforms in RailGo by local calendar day and station-specific code."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re
from time import monotonic, sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen

if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

if __package__:
    from .work_files import atomic_write
else:
    from work_files import atomic_write


ROOT = Path(__file__).resolve().parents[1]
TELECODE = {
    "武汉": "WHN", "汉口": "HKN", "武昌": "WCN", "武汉东": "LFN", "天河机场": "TJN",
    "南湖东": "NDN", "汤逊湖": "THN", "庙山": "MSN", "普安": "PAN", "纸坊东": "ZMN",
    "山坡东": "SBN", "后湖": "IHN", "金银潭": "JTN", "天河街": "TEN", "花山南": "KNN",
    "左岭": "ZSN", "乌龙泉南": "WFN", "土地堂东": "TTN", "盘龙城": "PNN",
}
API = "https://rg-api.zenglingkun.cn/api/v2/getExit?"
TARGET = ROOT / "sources" / "platform-records.json"
ARCHIVE = ROOT / "sources" / "platform-railgo.json"
HISTORY_DAY = "2026-12-26"
SPEC = json.loads((ROOT/"sources"/"snapshots-20261226.json").read_text(encoding="utf-8"))["app.json"]


def events(data):
    """Prefer departures. For terminals use the station's arrival number."""
    tasks = defaultdict(list)
    for train in data["trains"]:
        codes = train["codes"]
        if train.get("pass"):
            continue
        for k, stop in enumerate(train["stops"]):
            station, arrive, depart, local, outgoing = stop[:5]
            if not local:
                continue
            departing = depart is not None and 0 <= depart < 86400
            if not departing and (arrive is None or not 0 <= arrive < 86400):
                continue
            if departing:
                code = outgoing
            else:
                code = stop[5] if len(stop) > 5 else train["stops"][k-1][4]
            if len(codes) == 1:
                code = codes[0]
            if code is None:
                continue
            kind = "departure" if departing else "arrival"
            task = (code, TELECODE[station], kind)
            t = depart if departing else arrive
            tasks[task].append((train["id"], k, station, t))
    # A response for a number that visits the same station twice cannot be matched by guesswork.
    unique = [(task, values[0]) for task, values in tasks.items() if len(values) == 1]
    return sorted(unique, key=lambda pair: (pair[1][2], pair[1][3], pair[1][0]))


def make_url(task, date):
    code, telecode, kind = task
    return API + urlencode(dict(trainNum=code, stationTelecode=telecode,
                                 date=date.replace("-", ""), kind=kind))


def key(names, k, a, b):
    return (names[0],names[-1],names[k-1] if k else None,names[k],
            names[k+1] if k+1<len(names) else None,a,b)


def prior_stops(path):
    raw = path.read_bytes()
    if sha256(raw).hexdigest()!=SPEC["sha256"]:
        raise ValueError("Wrong prior timetable version")
    prev = json.loads(raw)["previous"]
    lookup = defaultdict(list)
    for tr in prev["trains"]:
        names = ["".join(prev["stations"][s[0]][0].split()) for s in tr["s"]]
        for i,(st,a,b) in enumerate(tr["s"]):
            if st not in TELECODE.values():
                continue
            match = key(names,i,a%1440 if i else None,b%1440 if i<len(names)-1 else None)
            lookup[match].append([[tr["c"]]+tr.get("a",[]),tr["n"]])
    return lookup


def pair_tasks(data, lookup):
    byid = {tr["id"]:tr for tr in data["trains"]}
    pairs = []
    for task,(uid,k,station,_) in events(data):
        tr = byid[uid]
        names = [s[0] for s in tr["stops"]]
        a,b = (t//60%1440 if t is not None else None for t in tr["stops"][k][1:3])
        candidate = lookup.get(key(names,k,a,b),[])
        matched = tuple(candidate[0]) if len(candidate)==1 else None
        pairs.append((task,uid,k,station,matched))
    return pairs


def unresolved_codes(data):
    # The 21 New City Express compound numbers have no verified station-level number.
    # Query each printed alias, retaining these answers only in the source archive.
    for tr in data["trains"]:
        if tr["src"] != "newcity" or len(tr["codes"]) < 2:
            continue
        for station,a,b,local,number,*extra in tr["stops"]:
            if local and not number:
                for code in tr["codes"]:
                    yield make_url((code,TELECODE[station],"arrival" if b is None else "departure"),
                                   data["date"])


def old_queries(pair):
    (code,st,kind),_,_,_,matched = pair
    if not matched:
        return []
    # Parity is only a query priority. A platform always comes from a returned field.
    codes,_ = matched
    def order(c):
        return c!=code, c[-1]!=code[-1], int(c[-1])%2!=int(code[-1])%2
    return [(c,make_url((c,st,kind),HISTORY_DAY)) for c in sorted(codes,key=order)]


def queries(pairs,date,results,extras):
    for task,*_ in pairs:
        yield make_url(task,date)
    yield from extras
    for pair in pairs:
        current = make_url(pair[0],date)
        if not pair[-1] or (pair[0][0] in pair[-1][0] and results.get(current)):
            continue
        for code,url in old_queries(pair):
            yield url
            if results.get(url):
                break


def compile_records(pairs,date,results,conflicts=None):
    records = []
    reasons = Counter()
    for pair in pairs:
        (code,_,_),uid,k,station,matched = pair
        current = make_url(pair[0],date)
        if not matched:
            reasons["no match"]+=1
            continue
        old_codes,ref_id = matched
        old = [(c,url) for c,url in old_queries(pair) if results.get(url)]
        valid = [(code,current)] if code in old_codes and results.get(current) else []
        valid.extend(old)
        platforms = {str(results[url]).strip() for _,url in valid}
        if not platforms:
            reasons["no platform"]+=1
            continue
        if len(platforms)>1 or (results.get(current) and str(results[current]) not in platforms):
            reasons["conflict"]+=1
            if conflicts is not None:
                for previous,source in ([(code,current)] if results.get(current) else [])+old:
                    conflicts.append(dict(id=uid,station=station,k=k,platform=str(results[source]),
                                          date=date,source=source,quality="reference",
                                          previousCode=None if source==current else previous,
                                          queryDate=date if source==current else HISTORY_DAY))
            continue
        value = platforms.pop()
        if not re.fullmatch(r"[1-9]\d?", value):
            reasons["unclear platform"]+=1
            continue
        previous,source = valid[0]
        query_date = date if source==current else HISTORY_DAY
        reason = "调图前同号" if code==previous else "调图前 "+previous
        reason += "，首末站、相邻停站和本站时刻相符"
        records.append(dict(id=uid,station=station,k=k,platform=value,date=date,
                            source=source,quality="reference",reason=reason,
                            previousCode=previous,previousId=ref_id,queryDate=query_date))
    return records, reasons


def save(file,obj):
    atomic_write(file, json.dumps(obj,ensure_ascii=False,indent=2)+"\n")


def save_cache(results,lookup):
    previous = [[list(k),v] for k,v in lookup.items()]
    content = {"snapshot":SPEC,"historyDay":HISTORY_DAY,"previous":previous,"responses":results}
    atomic_write(ARCHIVE, json.dumps(content,ensure_ascii=False,separators=(",",":"))+"\n")


def collect(pairs,date,results,args,extras,lookup):
    last = backoff = calls = 0
    for url in queries(pairs,date,results,extras):
        if url in results:
            continue
        if calls >= args.limit:
            break
        sleep(max(0,last+max(.5,args.interval,backoff)-monotonic()))
        last = monotonic()
        calls += 1
        try:
            with urlopen(url,timeout=10) as response:
                payload = json.load(response)
            if not payload["success"] or not isinstance(payload["data"],dict):
                raise ValueError(payload["msg"])
            results[url] = payload["data"].get("platform")
            backoff = 0
        except (HTTPError,URLError,OSError,ValueError,KeyError) as exc:
            print("Unavailable",url,exc,flush=True)
            if getattr(exc,"code",0) in (403,429) or backoff>=8:
                break
            backoff = max(2,backoff*2)
            continue
        if calls%50==0:
            save_cache(results,lookup)
            rows,_ = compile_records(pairs,date,results)
            print("Queries",len(results),"matched",len(rows),flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=0, help="maximum new requests, default 0")
    parser.add_argument("--interval", type=float, default=.65, help="minimum interval in seconds")
    parser.add_argument("--cache",type=Path,help="additional local query cache in JSONL format")
    parser.add_argument("--previous",type=Path,help="rebuild previous stop index from pinned app.json")
    parser.add_argument("--check",action="store_true",help="verify the existing local records")
    args = parser.parse_args()
    raw = (ROOT / "web" / "data.js").read_text(encoding="utf-8")
    data = json.loads(raw.strip().removeprefix("window.RAIL=").removesuffix(";"))
    date = data["date"]
    if date!="2027-01-01":
        parser.error("Prior timetable comparison is only valid for the 2027-01-01 edition.")
    archive = json.loads(ARCHIVE.read_text(encoding="utf8")) if ARCHIVE.exists() else {}
    results = archive.get("responses",{})
    if args.previous:
        lookup = prior_stops(args.previous)
        if args.check and archive.get("previous")!=[[list(k),v] for k,v in lookup.items()]:
            raise ValueError("The prior timetable index does not match the snapshot.")
    else:
        if archive.get("snapshot")!=SPEC or archive.get("historyDay")!=HISTORY_DAY:
            parser.error("Missing or outdated prior stop index. Rebuild with --previous app.json.")
        lookup = {tuple(k):v for k,v in archive["previous"]}
    if args.cache:
        results.update(dict(json.loads(x) for x in args.cache.read_text(encoding="utf8").splitlines()))
    if not results and args.limit <= 0:
        parser.error("No cached responses, specify --limit to enable network requests.")
    pairs = pair_tasks(data,lookup)
    if args.limit>0 and not args.check:
        collect(pairs,date,results,args,unresolved_codes(data),lookup)
    conflicts = []
    issues = TARGET.with_name("platform-conflicts.json")
    rows,reasons = compile_records(pairs,date,results,conflicts)
    by_id = {tr["id"]:tr for tr in data["trains"]}
    for item in rows+conflicts:
        tr = by_id[item["id"]]
        k = item["k"]
        stops = tr["stops"]
        item.update(train="/".join(tr["codes"]), a=stops[k][1], b=stops[k][2],
                    start=stops[0][0], end=stops[-1][0],
                    before=stops[k-1][0] if k else None,
                    after=stops[k+1][0] if k+1<len(stops) else None)
    if args.check:
        missing = [u for u in queries(pairs,date,results,unresolved_codes(data)) if u not in results]
        if missing:
            raise ValueError(("Missing platform queries",len(missing)))
        if rows!=json.loads(TARGET.read_text(encoding="utf-8")):
            raise ValueError("Newly compiled records differ from saved version")
        if conflicts!=json.loads(issues.read_text(encoding="utf-8")):
            raise ValueError("Platform conflicts differ from saved version")
    else:
        save_cache(results,lookup)
        save(TARGET,rows)
        save(issues,conflicts)
    print("Requests",len(results),"records",len(rows),Counter(r["station"] for r in rows),reasons)


if __name__ == "__main__":
    main()
