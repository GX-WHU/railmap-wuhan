"""Build the self-contained, file:// compatible data bundle. No network calls."""
import argparse
import json
import re
from datetime import datetime
from pathlib import Path
if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

from work_files import atomic_write
from overlap import overlaps

ROOT = Path(__file__).resolve().parents[1]


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def compile_data(folder, extra, routes=None, numbers=None):
    base = load(folder/"timetable.json")
    date = base["date"]
    day = datetime.fromisoformat(date+"T00:00:00+08:00")

    def sec(t):
        return None if t is None else int((datetime.fromisoformat(t)-day).total_seconds())

    routes = dict(load(folder/"paths.json") if routes is None else routes)
    if numbers is None:
        numbers = load(folder/"codes.json") if (folder/"codes.json").is_file() else {}
    raw = base["trains"]
    by_id = {t["id"]:t for t in raw}
    if len(by_id) != len(raw) or set(routes) != set(by_id):
        raise ValueError("Missing, duplicate or stale train paths")
    if set(numbers) - set(by_id):
        raise ValueError("Unmatched train numbers")
    if "武汉" not in base["station_counts"]:
        raise ValueError("Missing default station 武汉")
    pending = load(folder/"pending.json") if (folder/"pending.json").is_file() else {}
    conflicts = {r["id"]: r for r in pending.get("service_conflicts", [])}
    if set(conflicts) - set(by_id):
        raise ValueError("Unmatched service status")
    extra = load(extra) if extra else {}
    if extra and extra.get("date") != date:
        raise ValueError("Supplement date does not match timetable")
    terminals = {}
    for row in extra.get("terminal_numbers", []):
        tid = row["id"]
        train = by_id[tid]
        last = train["stops"][-1]
        if (tid in terminals or row["code"] not in train["codes"] or last["station"] != row["station"]
                or sec(last["arrive"]) != sec(row["arrival"])):
            raise ValueError(("Stale terminal number evidence", tid))
        terminals[tid] = row["code"]
    for c in extra.get("corrections", []):
        train = by_id[c["id"]]
        target, = [s for s in train["stops"] if s["station"]==c["station"]]
        if target["in_scope"]:
            raise ValueError("Changes to local calls require rebuilding paths and board")
        if [target["arrive"],target["depart"]] != c["previous"]:
            raise ValueError(("Stale correction", c["id"],c["station"]))
        for k in ("arrive","depart"):
            if k in c:
                target[k] = c[k]
    through = []
    for t in extra.get("trains",[]):
        if not (t.get("through") and t.get("window")):
            continue
        a,b = t["window"]
        north, south = "信阳东向", "咸宁北向"
        # Schematic crossing of the northern approach, Wuhan and southern approach.
        if (set(t["through"]) != {north,south} or a>=b or t["id"] in routes or
                t.get("pass_code") not in t["codes"] or any(s.get("in_scope") for s in t["stops"])):
            raise ValueError("Invalid supplemental segment")
        points = [(north,0),("横店东",39/126),("武汉",62/126),(south,1)]
        if t["through"][0]==south:
            points = [(n,1-r) for n,r in reversed(points)]
        routes[t["id"]] = [[[n,round(a+r*(b-a)),round(a+r*(b-a))] for n,r in points]]
        through.append(t)
    for train, runs in overlaps(base, day):
        if train["id"] in routes:
            raise ValueError(("Day overlap duplicates a train", train["id"]))
        routes[train["id"]] = runs
        through.append(train)
    out, totals = [], dict.fromkeys(base["station_counts"],0)
    for train in raw + through:
        tid = train["id"]
        codes = train["codes"]
        if not codes or not all(re.fullmatch("[A-Z0-9]+", c) for c in codes):
            raise ValueError(tid)
        paths = routes[tid]
        last = None
        nodes = []
        for path in paths:
            if not path:
                raise ValueError(tid)
            for name,a,b in path:
                if b < a or (last is not None and a < last):
                    raise ValueError((tid,name,a,b,last))
                last = b
                nodes.append((name,a,b))
        stops = []
        for k,s in enumerate(train["stops"],1):
            name = s["station"]
            a,b = sec(s["arrive"]),sec(s["depart"])
            if ((a is None)!=(k==1) or (b is None)!=(k==len(train["stops"])) or
                    (a is not None and b is not None and b<a) or (stops and a<=stops[-1][2])):
                raise ValueError(("Stop times out of order",tid,k,name,a,b))
            local = bool(s.get("in_scope"))
            if local:
                totals[name] += 1
                if not any(st==name and (a is None or a==at) and (b is None or b==bt) for st,at,bt in nodes):
                    raise ValueError(("Missing call",tid,name,a,b,nodes))
            num = numbers.get(tid,{}).get(str(k))
            if num is not None and num not in codes:
                raise ValueError((tid,num))
            stops.append([name,a,b,1 if local else 0,num])
            if k==len(train["stops"]) and tid in terminals:
                stops[-1].append(terminals[tid])
        if not nodes or not stops:
            raise ValueError(tid)
        out.append({"id":tid,"codes":codes,"day":train["service_date"],"src":train["source"],
                    "stops":stops,"paths":paths,
                    **({"uncertain":conflicts[tid]["note"]} if tid in conflicts else {}),
                    **{k:train[k] for k in ("adjacent","corridor") if k in train},
                    **({"pass":train["pass_code"]} if train.get("pass_code") else {})})
    if any((base["station_counts"][n] or 0)!=v for n,v in totals.items()):
        raise ValueError("Station totals changed")
    return dict(date=date,asof=base["as_of"],notice=base.get("notice",""),sources=base.get("sources",{}),
                counts=base["station_counts"],trains=out,through=len(through),
                conflicts=list(conflicts.values()),pending=pending.get("announced_without_times",[]),corrections=len(extra.get("corrections",[])))


def bundle(obj):
    return ("window.RAIL="+json.dumps(obj,ensure_ascii=False,separators=(",",":"))+";\n").encode("utf-8")


def run():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dir",type=Path,default=ROOT/"data"/"2027-01-01")
    ap.add_argument("--supplement",type=Path)
    ap.add_argument("--out",type=Path,default=ROOT/"web"/"data.js")
    args=ap.parse_args()
    extra=args.supplement
    file=ROOT/"sources"/"supplement-20261226.json"
    if extra is None and args.dir.name=="2027-01-01" and file.is_file():
        extra=file
    obj=compile_data(args.dir,extra)
    atomic_write(args.out, bundle(obj))
    print(f"{obj['date']} / {len(obj['trains'])-obj['through']} trips + {obj['through']} optional / {args.out.stat().st_size:,} bytes")


if __name__=="__main__":
    run()
