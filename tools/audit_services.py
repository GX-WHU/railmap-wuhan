"""Check the three offline releases against their dated evidence. Generate one row per journey."""
import argparse
import csv
import gzip
import io
import json
from collections import Counter, defaultdict
from datetime import date, timedelta

if __name__ == "__main__":
    import sys
    sys.dont_write_bytecode = True

from package_app import ROOT, load

SRC = ROOT / "sources"
DAYS = ["2026-11-22", "2026-12-25", "2027-01-01"]
SOURCE = {"compass":"车次罗盘","panorama":"铁路全景","railgo":"RailGo","gtfs":"GTFS","newcity":"新城快线"}
HEADER = ["回放日期","行程ID","全程车次","始发站","终到站","分类","时刻底表","车次罗盘","铁路全景","GTFS",
          "区间票佐证到发数","当日到发数","开行核查","市内停站及站台依据","站内通过推算","区间段数","核查备注","补查链接","市内采用时刻","其他版本时刻","附加核对"]


def clock(t):
    return "—" if t is None else f"{t//3600%24:02d}:{t//60%60:02d}"


def local_time(n, a, b):
    def fmt(value):
        if value is None:
            return "—"
        offset = value//86400
        return (f"{offset:+d}日 " if offset else "") + clock(value)
    return n+" "+fmt(a)+" 到 / "+fmt(b)+" 开"


def extra_check(day, tr, calls, review):
    uid = tr["id"]
    if day == DAYS[0]:
        versions = [r["stops"][uid] for r in review["november"].values() if uid in r["stops"]]
        if versions:
            assert all(row == versions[0] for row in versions)
            return f"另有 {len(versions)} 期 GTFS 列相同备选，待核"
    if day == DAYS[1] and uid in review["december"]:
        record = review["december"][uid]
        assert len(record["stops"]) == len(calls)
        for (name, arr, dep), (_, (n, a, b, *_)) in zip(record["stops"], calls):
            # Day in getTrainMain refers to the departing day for a midnight dwell.
            if a is not None and b is not None and arr > dep:
                arr -= 1440
            assert name == n and (a is None or a == arr*60) and (b is None or b == dep*60), uid
        return "RailGo 日期、时刻吻合" if record["listed"] else "RailGo 时刻吻合，未列始发日"
    return ""


def records(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def archive(day, local, review):
    if day == DAYS[-1]:
        return review["local"]
    with gzip.open(SRC/f"history-{day}.json.gz", "rt", encoding="utf8") as f:
        dataset = json.load(f)
    result = {}
    for source, rows in dataset.items():
        index = result[source] = {}
        for offset, tid, codes, seq in rows:
            uid = str(date.fromisoformat(day)-timedelta(days=offset))+"_"+tid
            start = offset*1440
            index[uid] = [codes, [[n,a-start,b-start] for n,a,b in seq
                                  if n in local and a < start+1440 and b >= start]]
    return result


def compare(tr, source, snapshots, table):
    uid = tr["id"]
    row = snapshots.get(source,{}).get(uid)
    if row is None:
        if source == "gtfs" and uid in table:
            flag = table[uid].get("comparisons",{}).get(source)
            if table[uid]["source"] == source:
                return "底表"
            return {"full":"一致","local":"一致","differs":"有差异"}.get(flag, "")
        return ""
    codes, actual = row
    expected = [[n,(a if a is not None else b)//60,(b if b is not None else a)//60]
                for n,a,b,k,*_ in tr["stops"] if k]
    if expected != actual:
        return "有差异"
    return "一致" if set(tr["codes"]) == set(codes) else "同分，号码集不同"


def check_day(day, writer, review, od):
    folder = ROOT / "data" / day
    latest = day == DAYS[-1]
    reports = ROOT/"docs" if latest else folder
    name = "data.js" if latest else "data-"+day+".js"
    app = json.loads((ROOT/"web"/name).read_text("utf8").strip().removeprefix("window.RAIL=").removesuffix(";"))
    timetable = load(folder/"timetable.json")
    table = {row["id"]:row for row in timetable["trains"]}
    details = archive(day, app["counts"], review)
    stops, passes = defaultdict(list), defaultdict(list)
    for row in records(reports/"逐站次站台核查.csv"):
        stops[row["行程ID"]].append(row)
    for row in records(reports/"逐站通过推算.csv"):
        passes[row["行程ID"]].append(row)
    routes = {r["行程ID"]:r for r in records(reports/"逐车线路复核.csv")}
    tickets, calendars = defaultdict(list), {}
    if latest:
        for uid,n,kind,t,number,page in od["matches"]:
            tickets[uid].append((n,kind,t,od["pages"][page]))
        calendars = {r["id"]:r for r in od["calendars"]}
        assert len(tickets)==984 and sum(map(len,tickets.values()))==1695
        assert set(tickets).isdisjoint(calendars)
        assert set(tickets)|set(calendars) == {uid for uid,t in table.items() if t["source"]!="newcity"}
    crossing = {r["service_date"]+"_"+r["tid"]:r for r in load(SRC/"overlap.json")[day]}
    counts, statuses = Counter(), Counter()
    ids = {t["id"] for t in app["trains"]}
    assert len(ids)==len(app["trains"]) and ids==set(routes) and set(stops)==set(table) and set(passes)<=ids
    for tr in app["trains"]:
        uid, seq = tr["id"], tr["stops"]
        calls = [(i,s) for i,s in enumerate(seq,1) if s[3]]
        actual = {(s[0],kind,clock(s[j])) for i,s in calls for kind,j in (("arrive",1),("depart",2))
                  if s[j] is not None and 0<=s[j]<86400}
        actual_stops = {(int(r["全程站序"]),r["车站"]) for r in stops[uid]}
        assert actual_stops=={(i,s[0]) for i,s in calls} and len(stops[uid])==len(calls), uid
        observed = {(r["车站"],r["推算通过时刻"]) for r in passes[uid]}
        predicted = {(n,clock(a)+f":{a%60:02d}") for path in tr["paths"] for n,a,b in path[1:-1]
                     if n in app["counts"] and a==b and 0<=a<86400
                     and not any(s[0]==n and a in s[1:3] for s in seq)}
        assert predicted==observed and len(observed)==len(passes[uid]),uid
        anchors = tickets.get(uid, [])
        for n,kind,t,url in anchors:
            assert (n,kind,t) in actual, (uid,n,kind,t)
        assert len(set(a[:3] for a in anchors))==len(anchors)
        url = anchors[0][3] if anchors else ""
        status, note, kind = "", "", "市内停靠"
        if uid in calendars:
            record = calendars[uid]
            assert record["calls"]==[[s[0],clock(s[1]),clock(s[2])] for _,s in calls],uid
            status = "开行待核" if tr.get("uncertain") else "日历及停站吻合"
            assert bool(tr.get("uncertain"))==(record["calendar"]=="停运")
            url, note = record["page"], tr.get("uncertain","")
        elif anchors:
            status = "区间票有记录"
        elif tr["src"]=="newcity":
            status = "运营方时刻表"
            url = timetable["sources"]["newcity"]
        elif uid in crossing:
            kind = "跨日区间" if tr.get("adjacent") else "跨线动卧"
            status = "相邻日时刻" if tr.get("adjacent") else "市外客站时刻"
            row = crossing[uid]
            url = row.get("numbers_url", row.get("route_url",""))
            note = "区间位置与通过时刻为推算。" + row.get("number_note","")
        elif tr.get("pass"):
            kind, status = "京广高速过境", "相邻客站及区间号吻合"
            row = review["through"][uid]
            url = row["url"]
            code,n,a,dep,m,b,arr = row["segment"]
            offset = (date.fromisoformat(day)-date.fromisoformat(tr["day"])).days
            assert code==tr["pass"] and any(x[0]==n and y[0]==m and x[2]//86400+offset==a and
                clock(x[2])==dep and y[1]//86400+offset==b and clock(y[1])==arr for x,y in zip(seq,seq[1:])),uid
            note = "市内通过时间、股道为推算。"
        else:
            status = "历史运行图"
        hits = [compare(tr,src,details,table) for src in ("compass","panorama","gtfs")]
        if calls and "有差异" in hits:
            counts["有分歧"]+=1
        if calls and sum(v.startswith(("一致","同分","底表")) for v in hits)>=2:
            counts["至少两份时刻吻合"]+=1
        legs = sum(len(p)-1 for p in tr["paths"])
        assert len(routes[uid]["地理线段索引"].split())==legs
        counts.update({"行程":1,"停站":len(calls),"到发":len(actual),"通过":len(observed),"区间":legs})
        statuses[status]+=1
        station_labels = "、".join(r["车站"]+" "+(r["图示站台面"] or "—")+" "+r["站台依据"] for r in
                                  sorted(stops[uid],key=lambda r:int(r["全程站序"])))
        timings = "、".join(r["车站"]+" "+r["推算通过时刻"] for r in sorted(passes[uid],key=lambda r:r["推算通过时刻"]))
        selected = "、".join(local_time(s[0],s[1],s[2]) for _,s in calls)
        alternatives = []
        for label,flag in zip(("compass","panorama","gtfs"),hits):
            if flag=="有差异" and uid in details[label]:
                versions = [local_time(n,a*60,b*60) for n,a,b in details[label][uid][1]]
                alternatives.append(SOURCE[label]+" "+"、".join(versions))
        checked = extra_check(day,tr,calls,review)
        if checked and day==DAYS[1]:
            url = review["december"][uid]["url"]
        writer.writerow([day,uid,"/".join(tr["codes"]),seq[0][0],seq[-1][0],kind,SOURCE[tr["src"]],*hits,
                         len(anchors),len(actual),status,station_labels,timings,legs,note,url,selected," | ".join(alternatives),checked])
    print(day,dict(counts),dict(statuses))


def event_audit(od):
    # Each row names the source actually checked for that arrival or departure.
    import build_schedule
    table = load(ROOT/"data"/DAYS[-1]/"timetable.json")
    direct = {(uid,n,kind,stamp):od["pages"][page] for uid,n,kind,stamp,c,page in od["matches"]}
    prior = defaultdict(set)
    for group in ("checks-20261226.json", "codes-20261226.json"):
        for record in load(SRC/group)["qunar"]:
            for c,origin,de,dest,ar in record["pairs"]:
                for station,kind,t in ((origin,"depart",de),(dest,"arrive",ar)):
                    if 0 <= t < 1440:
                        prior[record["page"]].add((station,kind,clock(t*60)))
    for r in load(SRC/"railgo-20261226.json"):
        for n,a,b,c in r["times"]:
            prior[r["url"]].update([(n,"arrive",a),(n,"depart",b)])
    calendars = {r["id"]:r for r in od["calendars"]}
    printed = build_schedule.newcity()
    body = []
    for tr in table["trains"]:
        uid = tr["id"]
        for index,s in enumerate(tr["stops"],1):
            if not s["in_scope"]:
                continue
            for field in ("arrive","depart"):
                when = s[field]
                if not when or when[:10] != DAYS[-1]:
                    continue
                n,stamp = s["station"],when[11:16]
                hit = direct.get((uid,n,field,stamp))
                note = ""
                if hit:
                    evidence,url = "12 月 27 日区间票",hit
                elif uid in calendars:
                    r = calendars[uid]
                    col = 1 if field=="arrive" else 2
                    assert [n,stamp] in [[x[0],x[col]] for x in r["calls"]]
                    evidence,url = "全程时刻",r["page"]
                    if r["calendar"]=="停运":
                        note = "开行来源有分歧，保留计划"
                elif tr["source"]=="newcity":
                    station,arr,dep = printed[0,tr["codes"][0]]["seq"][index-1]
                    assert n==station and stamp==clock((arr if field=="arrive" else dep)*60)
                    evidence,url = "运营方时刻表",table["sources"]["newcity"]
                else:
                    ref = s["checks"][field]
                    url = ref["source"]
                    assert (n,field,stamp) in prior[url],(uid,n,stamp)
                    evidence = "RailGo 逐站" if "zenglingkun" in url else "12 月 26 日区间票"
                    if ref.get("service_date_listed") is False:
                        note = "此接口的日期列表未列当日，另有当日区间票"
                body.append([stamp,n,"到" if field=="arrive" else "开","/".join(tr["codes"]),uid,index,evidence,note,url])
    assert len(body)==1860 and len({(r[4],r[5],r[2]) for r in body})==len(body)
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["时刻","车站","到发","全程车次","行程ID","站序","核验依据","说明","来源"])
    writer.writerows(sorted(body))
    print(DAYS[-1],"到发证据",dict(Counter(r[6] for r in body)))
    return output.getvalue().encode("utf-8-sig")


def save(name, content, check):
    file = ROOT/"docs"/name
    if check:
        if content != file.read_bytes():
            raise ValueError("Outdated report: "+str(file))
    else:
        file.write_bytes(content)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check",action="store_true")
    args = parser.parse_args()
    review = load(SRC/"daycheck-20261227.json")
    od = load(SRC/"od-verification-20261227.json")
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(HEADER)
    for day in DAYS:
        check_day(day,writer,review,od)
    save("三日逐车核验.csv", output.getvalue().encode("utf-8-sig"), args.check)
    save("元旦到发证据.csv", event_audit(od), args.check)


if __name__ == "__main__":
    main()
