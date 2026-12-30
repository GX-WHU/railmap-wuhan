"""Audit the pinned 2027-01-01 edition against its predecessor, without network access.

This checks the model, not the actual signal path of a train. The CSV retains every
journey including cross-midnight instances with an otherwise identical public code.
"""
import argparse
from collections import Counter
from datetime import datetime
import csv
from io import StringIO
import json
import math
from pathlib import Path

if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

from build_paths import compile_paths, through_nodes
from package_app import compile_data

ROOT = Path(__file__).resolve().parents[1]
DIR = ROOT/"data"/"2027-01-01"
SRC = ROOT/"sources"
SUP = SRC/"supplement-20261226.json"
CSV = ROOT/"docs"/"逐车线路复核.csv"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def require(condition, *detail):
    if not condition:
        raise ValueError(detail)


def changes(edges):
    checks = [
        ("汉口 新墩", "汉口西侧改经新墩"),
        ("汉西 丹水池", "京广正线绕汉口客站"),
        ("武汉东 花山所", "余花联络线直入花山所"),
        ("武汉东 汤逊湖", "改经南湖北疏解线"),
        ("楠姆庙 武昌东", "环线经楠姆庙线路所及武汉站货车外绕线"),
    ]
    details = [
        ("汉西 新墩", "细分汉西联络线"),
        ("肖马杨 花山所", "细分武石段分岔"),
        ("武昌东 武汉东", "细分南环东二联络线"),
    ]
    corrected = [msg for e,msg in checks if frozenset(e.split()) in edges]
    refined = [msg for e,msg in details if frozenset(e.split()) in edges]
    return corrected, refined


def through_check(raw, path, midnight):
    def seconds(t):
        return (datetime.fromisoformat(t)-midnight).total_seconds()

    a,b = raw["segment"]
    x,y = raw["km"]
    dep,arr = [(s["depart"],r["arrive"]) for s,r in zip(raw["stops"],raw["stops"][1:])
               if (s["station"],r["station"])==(a,b)][0]
    entry,exit = raw["through"]
    require((path[0][0],path[-1][0])==(entry,exit), raw["id"], "gate direction")
    km = {"信阳东向":1160,"横店东":1199,"武汉":1222,"咸宁北向":1286}
    for n,t,u in path:
        estimate = seconds(dep)+(seconds(arr)-seconds(dep))*(km[n]-x)/(y-x)
        require(t==u and abs(t-estimate)<=1, raw["id"], n, estimate, t)
    return a,b


def distance(a,b):
    return math.hypot(96000*(a[0]-b[0]),111000*(a[1]-b[1]))


def heading(a,b):
    return math.degrees(math.atan2(111000*(b[1]-a[1]),96000*(b[0]-a[0])))


def approach(points):
    return next((p for p in points if distance(p,points[0])>=100),points[-1])


def geo_check(tr,path,geo,stats):
    """Resolve direction- and neighbor-dependent geometry, including turnbacks on different tracks."""
    prev=None
    passed=through_nodes(tr,path)
    ns=[n for n,a,b in path]
    labels,flips,timing,choices=[],[],[],[]
    peak=0
    prefix=tr["codes"][0][0]
    for i,(a,b) in enumerate(zip(path,path[1:])):
        pair={a[0],b[0]}
        neighbors=(ns[max(0,i-1):i] if a[1]==a[2] else [])+(ns[i+2:i+3] if b[1]==b[2] else [])
        options=[]
        for j,e in enumerate(geo["edges"]):
            if {e["a"],e["b"]}!=pair:
                continue
            if e.get("passFrom"):
                if a[0]==e["passFrom"] and passed.intersection(e["passAt"]):
                    options.append((5,j,e))
                continue
            if e.get("wuhanFaces"):
                face=geo["wuhanFaces"].get(tr["id"])
                direction="out" if a[0]=="武汉" else "in"
                if face in e["wuhanFaces"] and e["direction"] in ("both",direction):
                    options.append((4,j,e))
                continue
            via=e["via"]
            accepted=via if isinstance(via,list) else [via]
            reverse_only = e.get("reverseOnly", False)
            if reverse_only and a[0] != e["b"]:
                continue
            if e.get("afterStop"):
                if i and ns[i-1] in accepted:
                    options.append((2+int(reverse_only),j,e))
            elif not via or set(neighbors).intersection(accepted):
                options.append((2*int(bool(via))+int(reverse_only),j,e))
        require(options,tr["id"],"unmapped",pair)
        _,j,e=max(options)
        direct=e["a"]==a[0]
        pts=e["pts"] if direct else e["pts"][::-1]
        require(len(pts)>1 and e["m"]>0,tr["id"],"empty rail")
        choices.append(str(j))
        peak=max(peak,e["m"]*3.6/(b[1]-a[2]))
        for line in (e["line"] if direct else e["line"][::-1]):
            if not labels or line!=labels[-1]:
                labels.append(line)
        if prev:
            stats["joins"]+=1
            require(prev[-1]==pts[0],tr["id"],"geometry gap",a[0])
            angle=abs((heading(approach(prev[::-1]),prev[-1])-heading(pts[0],approach(pts))+180)%360-180)
            if angle>=90:
                stats["reversals"]+=1
                require(a[2]>a[1] and any(s[:3]==a and s[3] for s in tr["stops"]),
                        tr["id"],"turnback without a scheduled stop",a)
                flips.append(f"{a[0]}停{(a[2]-a[1])//60}分")
        if pair=={"何刘","鄂州向"} and prefix in ("V","N") or pair=={"高桥所","汉川向"} and prefix=="D":
            timing.append(f"{a[0]}至{b[0]}估算{b[1]-a[2]}秒")
            stats["weight"]+=1
        stats["steps"]+=1
        prev=pts
    limit=dict(V=120,N=140,Z=160,Y=120,C=200,K=250,D=160,T=300,G=350,S=200)[prefix]
    if tr["day"]<"2026-12-28":
        limit={"K":120,"T":140,"D":250,"S":200}.get(prefix,limit)
    require(peak<=limit,tr["id"],"check timing weight",peak)
    return [" → ".join(labels),"、".join(flips),"、".join(timing)," ".join(choices),round(peak,1)]


def audit(check):
    rule=read(SRC/"route-audit.json")
    reference=read(DIR/"timetable.json")
    require(reference["date"]==rule["date"], "date")
    midnight=datetime.fromisoformat(reference["date"]+"T00:00:00+08:00")
    previous=compile_paths(reference,rule["baseline"])
    current=compile_paths(reference,read(SRC/"corridors.json"))
    supplement={r["id"]:r for r in read(SUP)["trains"]}
    app=compile_data(DIR,SUP,routes=current)
    geom=(ROOT/"web"/"rail.js").read_text(encoding="utf-8").strip()
    geo=json.loads(geom.removeprefix("window.GEO=").removesuffix(";"))
    platforms=(ROOT/"web"/"platform-data.js").read_text("utf8").strip()
    geo["wuhanFaces"]=json.loads(platforms.removeprefix("window.PLATFORM_DATA=").removesuffix(";"))["wuhanFaces"]
    stats=Counter()
    if check:
        require(current==read(DIR/"paths.json"),"Outdated paths.json")
        payload=(ROOT/"web"/"data.js").read_text(encoding="utf-8").strip()
        require(json.loads(payload.removeprefix("window.RAIL=").removesuffix(";"))==app,
                "Stale application package")
    lines={}
    for chain,label in rule["labels"]:
        nodes=chain.split()
        for a,b in zip(nodes,nodes[1:]):
            key=frozenset([a,b])
            require(key not in lines,key)
            lines[key]=(a,label.split("、"))
    rows=StringIO(newline="")
    out=csv.writer(rows)
    out.writerow(["行程ID","始发日","全程车次","始发站","终到站","复核分类","变更依据","进图前客站","市内计划停站",
                  "出图后客站","调整前节点","复核后节点","武汉范围内候选走线","地图所用线路名称","地理线形换向",
                  "外段车种用时调整","地理线段索引","最高区段均速估算(km/h)","时刻来源","仍需核实"])
    classes=Counter()
    used=set()
    anchors=turns=calls=0
    for tr in app["trains"]:
        uid=tr["id"]
        path,=tr["paths"]
        p=[n for n,a,b in path]
        edges=[frozenset([a,b])for a,b in zip(p,p[1:])]
        used.update(edges)
        ss=tr["stops"]
        c=[i for i,s in enumerate(ss)if s[3]]
        codes=set(tr["codes"])
        calls+=len(c)
        notes=[]
        if tr.get("adjacent"):
            require(not c and path[0][1]<86400 and path[-1][2]>0,uid,"bad date boundary")
            left,right=ss[0][0],ss[-1][0]
            original=p[:]
            corrected,refined=[],[]
            kind="跨日推算"
            notes.append("相邻日市内停站不计入当天，经过时间按区间估算")
        elif uid in supplement:
            require(not c,uid,"unplanned in-city stop")
            left,right=through_check(supplement[uid],path,midnight)
            original=p[:]
            corrected,refined=[],[]
            kind="过境推算"
            notes.append("仅有市外时刻，市内经过时间与路径按里程估算")
        else:
            original=[n for n,a,b in previous[uid][0]]
            left=ss[c[0]-1][0] if c[0]>0 else ""
            right=ss[c[-1]+1][0] if c[-1]+1<len(ss) else ""
            require(c==list(range(c[0],c[-1]+1)),uid,"unmodelled second visit")
            for external,gate in ((left,p[0]),(right,p[-1])):
                if not external:
                    require(not gate.endswith("向"),uid,gate)
                    continue
                anchors+=1
                require(external in rule["anchors"][gate].split(),uid,external,gate)
                if external=="南阳":
                    require(codes.intersection({"Z230","Z232"}) and gate=="云梦向",uid,external,gate)
                if external=="宜昌东":
                    via_han_dan=bool(codes.intersection({"V1258","V1256"}))
                    require(gate==("云梦向" if via_han_dan else "汉川向"),uid,external,gate)
                if external=="郑州":
                    require(gate==("信阳东向" if "武汉" in p else "孝感向"),uid,external,gate)
            corrected,refined=changes(edges)
            if codes.intersection({"Z230","Z232"}):
                corrected.append("南阳改按焦柳、汉丹方向进出")
            require(bool(corrected or refined)==(original!=p),uid,"unclassified change")
            kind="改正走向" if corrected else "细分节点" if refined else "节点不变"
            if "汉西" in p and "丹水池" in p and "汉口" not in [ss[i][0]for i in c]:
                require("汉口" not in p,uid,"Hankou station detour")
                notes.append("按京广正线绕汉口站北侧，未取得实际进路")
            if "汉口" in p and "汉西" in p:
                i=p.index("汉口")
                if i and p[i-1]=="汉西":
                    notes.append("经汉口线路所转汉口汉西联络线上行线进汉口，具体股道待核")
                elif i and p[i-1]=="后湖":
                    notes.append("汉口停靠后按武孝京广外绕线往汉西，具体股道待核")
            if codes.intersection({"G1933","G1934","T868","T870"}):
                notes.append("汉口和武汉东之间按武昌方向推算，未取得通过时分")
            if "武昌东" in p:
                require("楠姆庙" in p and "武汉" not in p and "肖马杨" not in p,uid,"tour bypass")
                junction="滠口" if p.index("丹水池")<p.index("楠姆庙") else "谌家矶"
                notes.append(f"北岸按{junction}线路所接入，具体通过时间与股道待核")
            if "南阳" in (left,right):
                notes.append("南阳至武昌里程支持汉丹线，调图当日进路未公开")
            if "V1258" in codes:
                notes.append("宜昌东方向按反向车应城等经停推算")
            if "天河机场" in p and "天河机场" not in [ss[i][0] for i in c]:
                notes.append("机场只通过，不计停站")
        for j in range(1,len(p)-1):
            if p[j-1]==p[j+1]:
                n,arrive,depart=path[j]
                require(depart>arrive and any(ss[i][:3]==[n,arrive,depart]for i in c),uid,n)
                turns+=1
        require(all(s[2]<r[1] for s,r in zip(path,path[1:])),uid,"time order")
        labels=[]
        for k,e in enumerate(edges):
            origin,names=lines[e]
            if origin!=p[k]:
                names=names[::-1]
            if e=={"丹水池","汉口"} and "横店东" in p:
                if p[max(0,k-1)]=="横店东" or p[min(k+2,len(p)-1)]=="横店东":
                    names=["沪蓉线合武段"]
            if p[k:k+2]==["汉西","汉口"]:
                names=["京广线","汉口汉西联络线上行线"]
            if p[k:k+2]==["汉口","汉西"]:
                names=["武孝京广外绕线","京广线"] if k and p[k-1]=="后湖" else ["汉口汉西联络线下行线"]
            for label in names:
                if not labels or label!=labels[-1]:
                    labels.append(label)
        local=" → ".join(ss[i][0]for i in c)
        classes[kind]+=1
        out.writerow([uid,tr["day"],"/".join(tr["codes"]),ss[0][0],ss[-1][0],kind,"，".join(corrected+refined),
                      left,local,right," → ".join(original)," → ".join(p)," → ".join(labels),
                      *geo_check(tr,path,geo,stats),tr["src"],"，".join(notes) or "区间通过时分和股道未公开"])
    require(used==set(lines),"Unverified edge",used.symmetric_difference(lines))
    require(calls==1220 and turns==4 and len(app["trains"])==1054+app["through"], classes,calls,turns)
    content=rows.getvalue().encode("utf-8-sig")
    if check:
        require(CSV.read_bytes()==content,"Outdated review file")
    else:
        CSV.write_bytes(content)
    print(dict(classes),"edges",len(used),"calls",calls,"anchors",anchors,"same-edge turns",turns,dict(stats))


def history_audit(day, check):
    folder=ROOT/"data"/day
    table=read(folder/"timetable.json")
    midnight=datetime.fromisoformat(day+"T00:00:00+08:00")
    paths=compile_paths(table,read(SRC/"corridors.json"))
    app=compile_data(folder,folder/"supplement.json",paths)
    def script(name, head):
        raw=(ROOT/"web"/name).read_text(encoding="utf-8").strip()
        return json.loads(raw.removeprefix("window."+head+"=").removesuffix(";"))
    require(app==script(f"data-{day}.js","RAIL"),day,"stale schedule")
    geo=script("rail.js","GEO")
    platform=script(f"platform-data-{day}.js","PLATFORM_DATA")
    require(platform["date"]==day,day,"stale platforms")
    geo["wuhanFaces"]=platform["wuhanFaces"]
    extra={r["id"]:r for r in read(folder/"supplement.json").get("trains",[])}
    report=StringIO()
    out=csv.writer(report)
    out.writerow(["行程ID","始发日","车次","始发站","终到站","类型","市内停站","图内节点","地图线路",
                  "换向","外段车种用时调整","地理线段索引","最高区段均速估算(km/h)","时刻来源"])
    stats=Counter()
    for tr in app["trains"]:
        stops=tr["stops"]
        calls=[s[0] for s in stops if s[3]]
        stats["calls"]+=len(calls)
        if tr.get("adjacent") or tr.get("corridor"):
            require(not calls and tr["paths"][0][0][1]<86400 and tr["paths"][0][-1][2]>0,tr["id"],"outside day")
        elif tr.get("pass"):
            require(not calls,tr["id"],"stop on through service")
            through_check(extra[tr["id"]],tr["paths"][0],midnight)
        for path in tr["paths"]:
            cols=geo_check(tr,path,geo,stats)
            out.writerow([tr["id"],tr["day"],"/".join(tr["codes"]),stops[0][0],stops[-1][0],
                          "客运停站" if calls else "过境推算"," → ".join(calls),
                          " → ".join(p[0] for p in path),*cols,tr["src"]])
    require(stats["calls"]==sum(v or 0 for v in table["station_counts"].values()),day,stats)
    file=folder/"逐车线路复核.csv"
    content=report.getvalue().encode("utf-8-sig")
    if check:
        require(file.read_bytes()==content,"Stale route report",day)
    else:
        file.write_bytes(content)
    print(day,dict(stats))


if __name__=="__main__":
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check",action="store_true",help="Also check packaged data and existing CSV, no writes.")
    args=ap.parse_args()
    audit(args.check)
    for day in ("2026-11-22","2026-12-25"):
        history_audit(day,args.check)
