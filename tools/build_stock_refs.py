"""Build offline rolling stock references. Each suggestion retains its source and date."""
from collections import defaultdict, Counter
from datetime import datetime, timezone, timedelta
import csv, json, re, sys
from pathlib import Path
from build_stock import atomic_write

ROOT=Path(__file__).resolve().parents[1]
CACHE=ROOT/".cache/stockref"
WEB=ROOT/"web"
SRC=ROOT/"sources"
TZ=timezone(timedelta(hours=8))


def read(file):
    return json.loads(file.read_text("utf8"))


def read_js(file):
    return json.loads(file.read_text("utf8").split("=",1)[1].strip().rstrip(";"))


def clock(t):
    if t is None:
        return ""
    return f"{t//3600%24:02d}:{t//60%60:02d}"


def ends(t):
    return [t['stops'][0][0],clock(t['stops'][0][2]),t['stops'][-1][0],clock(t['stops'][-1][1])]


def sign(t):
    return '|'.join([t["codes"][0],*ends(t)])


def snapshot():
    observations={}
    for path in sorted(CACHE.glob("*.json")):
        page=read(path)
        for row in page['items']:
            if not row.get("referenceModels"):
                continue
            codes=[c['prefix']+str(c['number']) for c in row['allCodes']]
            station=page['stationName']
            event=datetime.fromtimestamp(row.get("departAt") or row["arriveAt"],TZ)
            opts=[[m['model'],m['weightedShare']] for m in row['referenceModels']]
            a,b=[clock((row[k]+28800)%86400) if row.get(k) else "" for k in ["arriveAt","departAt"]]
            obs=[station,event.date().isoformat(),row["startStation"],row["endStation"],a,b,opts]
            for code in codes:
                observations.setdefault(code,[]).append(obs)
    cars={p.stem:read(p) for p in sorted((CACHE/'cars').glob("*.json")) if p.stat().st_size>5}
    if not observations or not cars:
        raise ValueError("采集缓存不完整，保留已有站点和车型快照")
    return {"stations":observations,"coach":cars}


def dated_refs(days):
    # Near matches stay in the reference layer, never the observed service-day table.
    index=defaultdict(lambda:defaultdict(set))
    for file in (ROOT/'.cache'/'stock').glob("????-??-??.csv"):
        with file.open(encoding="utf-8-sig") as f:
            for r in csv.DictReader(f):
                pair=(r['trainCode'],r['startStation'].strip(),r['endStation'].strip())
                key=(file.stem,r['startTime'],r['endTime'].split("+")[0])
                index[pair][key].add(r['emuCode'].replace('-',''))
    def minutes(hm):
        h,m=hm.split(':')
        return int(h)*60+int(m)
    records={}
    for day,ts in days.items():
        records[day]={}
        for t in ts:
            code=t['codes'][0]
            if day<"2026-12-28" and code[0] not in "GDC":
                continue
            start,d,end,a=ends(t)
            choices=[]
            if not a or not d:continue
            for (date,dep,arr),units in index[code,start,end].items():
                if (date<"2026-12-28")!=(day<"2026-12-28"):continue
                md=abs(minutes(dep)-minutes(d))
                ma=abs(minutes(arr)-minutes(a))
                if (md==ma==0 and date==t['day']) or md+ma>4 or max(md,ma)>3:continue
                if len(units)>2 or not all(re.fullmatch(r'CR[A-Z0-9]{2,12}\d{4}',u) for u in units):continue
                models=sorted(set(u[:-4] for u in units))
                if len(units)==2 and (len(models)!=1 or re.match(r'CRH(?:2[BE]|1[BE]|380(?:AL|BL|CL|DL))|CR400[AB]F[AB]',models[0])):
                    continue
                delta=abs((datetime.fromisoformat(date)-datetime.fromisoformat(t["day"])).days)
                item=dict(kind="near",date=date,code=code,models=models,units=sorted(units),
                          source="https://crh.lihugang.top/api/v2/exports/daily/"+date.replace("-",""),
                          times=dep+" 至 "+arr)
                choices.append(((int(delta>0),md+ma,delta),item))
            if choices:
                best=min(choices,key=lambda v:v[0])
                records[day][t["id"]]=best[1]
    return records


def direct(t,db):
    # A station observation must agree with both endpoints and the local stop times.
    route=ends(t)
    picks=[]
    generic=None
    for code in t["codes"]:
        spot=db["railgo"].get(code)
        if spot and spot["route"]==route and t["day"].replace("-","") in spot["dates"]:
            ref=dict(kind="railgo",date=t["day"],code=code,model=spot["model"],source=spot["source"])
            diagram=db["coach"].get(code)
            if diagram and diagram["route"]==route and diagram["cars"] in (8,16,17) and spot["model"].startswith("CR200J"):
                ref.update(cars=diagram["cars"],diagram=diagram["date"])
            return ref
    for code in t['codes']:
        if (row:=db['coach'].get(code)) and row['route']==route:
            model=row['model']
            if model=="CR200J":
                generic=dict(model=model,kind="coach",date=row['date'],cars=row['cars'],code=code)
            elif re.match(r'^CR[H\d]',model) and not re.search(r'25[GTK]',model):
                return dict(model=model,kind="coach",date=row['date'],cars=row['cars'],code=code)
        for n,date,start,end,a,b,options in db["stations"].get(code,[]):
            if (start,end)!=(route[0],route[2]):
                continue
            if not any(s[0]==n and (a or b) and (not a or clock(s[1])==a) and
                       (not b or clock(s[2])==b) for s in t['stops']):
                continue
            models=sorted(options,key=lambda v:-v[1])
            top,weight=models[0]
            if len(models)>1 and (weight<.53 or weight-models[1][1]<.10):
                continue
            picks.append((weight,n,date,top,code))
    if picks:
        weight,n,date,top,code=max(picks)
        if any(other!=top and w>=weight-.1 for w,_,_,other,_ in picks):
            return generic
        result=dict(kind="station",station=n,date=date,model=top,code=code)
        diagram=db['coach'].get(code)
        if top.startswith("CR200J") and diagram and diagram["route"]==route and diagram["cars"] in (8,16,17):
            if diagram["cars"]!=8 or "长编组" not in top:
                result.update(cars=diagram["cars"],diagram=diagram["date"])
        return result
    return generic


def alias(code,day):
    if day<"2026-11-25" and code[0] in "KT":
        return ("V" if code[0]=="K" else "N")+code[1:]
    return code


def family(code,day):
    c=alias(code,day)
    if c[0] in "VZN":
        return 'conventional'
    if c[0]=="Y":
        return 'tour'
    return "motor"


def revised_service_refs(days,actual,near,result):
    """A similar train across the timetable change is evidence for a model only."""
    previous=defaultdict(list)
    def route(t):
        return tuple(s[0] for s in t["stops"])
    def minutes_apart(a,b):
        if a is None or b is None:
            return 0 if a==b else 1440
        delta=abs(a-b)//60%1440
        return min(delta,1440-delta)
    for day,ts in days.items():
        if day>="2026-12-28":
            continue
        for t in ts:
            if t['codes'][0][0] not in 'GDC' or len(t['stops'])<3:
                continue
            ident=t["id"]
            obs=actual.get(day,{}).get(ident) or near.get(day,{}).get(ident)
            if not obs or len(obs.get('models',[]))!=1:
                continue
            previous[route(t)].append((obs.get('date',t['day']),t,obs))
    for day,ts in days.items():
        if day!="2027-01-01":
            continue
        for t in ts:
            ident=t["id"]
            row=result[day][ident]
            code=t["codes"][0]
            if row.get('ref') or code[0] not in "GTKCD" or ident in actual.get(day,{}):
                continue
            candidates=[]
            for date,b,obs in previous[route(t)]:
                delta=max(minutes_apart(s[j],z[j]) for s,z in zip(t["stops"],b["stops"]) for j in (1,2))
                renumbered=(code[0],b["codes"][0][0]) in [('K','D'),('T','G')] and code[1:]==b["codes"][0][1:]
                if delta <= (5 if renumbered else 3):
                    candidates.append((delta,date,b["codes"][0],obs["models"][0],obs.get('source','https://rail.re/')))
            if len({(item[2],item[3]) for item in candidates})==1:
                delta,date,old,model,url=min(candidates,key=lambda r:(r[0],-datetime.fromisoformat(r[1]).toordinal()))
                row["ref"]=dict(kind="revised",date=date,code=old,model=model,source=url,delta=delta)


def stop_positions(days):
    positions={}
    ids={t['id']:t for ts in days.values() for t in ts}
    for row in read(SRC/'stock-stops.json'):
        key=row["trainId"]
        name=row["station"]
        face=str(row["face"])
        index="|".join([key,name,face])
        if key not in ids or name not in [s[0] for s in ids[key]['stops']] or index in positions or not face:
            raise ValueError("请核对车次、站台或重复记录 "+index)
        if not re.fullmatch(r'https://[A-Za-z0-9.-]+/[^\s"<>]*',row["source"]):
            raise ValueError("停车位置缺少资料来源 "+index)
        platform,length,left=(float(row[f]) for f in ('platformM','lengthM','leftM'))
        if not (50<=platform<=1200 and 20<length<=platform and 0<=left<=platform-length):
            raise ValueError("请核对站台和列车长度 "+index)
        positions[index]=dict(platformM=platform,lengthM=length,leftM=left,source=row["source"])
    return positions


def stop_boards():
    """Index posted distances by platform face, approach direction and full car count."""
    result={}
    lengths={}
    for row in read(SRC/'stock-boards.json'):
        name,face=row['station'],str(row['face'])
        direction,counts=row['direction'],row['counts']
        if (not isinstance(name,str) or not name.strip() or '|' in name or
                not re.fullmatch(r'[1-9][0-9]*',face) or type(direction) is not int or direction not in (-1,1)):
            raise ValueError("请核对停车标的站名、台号及方向")
        if not isinstance(counts,list) or not counts or any(type(n) is not int or not 1<=n<=32 for n in counts):
            raise ValueError("请填写停车标适用的编组辆数")
        if not re.fullmatch(r'https://[A-Za-z0-9.-]+/[^\s"<>]*',row["source"]):
            raise ValueError("停车标缺少资料来源 "+name)
        platform,inset=row["platformM"],row["insetM"]
        if (type(platform) not in (float,int) or type(inset) not in (float,int) or
                not 50<=platform<=1200 or not 0<=inset<=platform or
                lengths.setdefault((name,face),platform)!=platform):
            raise ValueError("站台长度或停车标距端值不符 "+name)
        offsets=row.get('cabM',{})
        if not isinstance(offsets,dict) or any(not k or type(v) not in (float,int) or not 0<v<=min(30,inset)
                                              for k,v in offsets.items()):
            raise ValueError("请核对车鼻与司机室对标点的间距 "+name)
        for n in counts:
            key="|".join([name,face,str(direction),str(n)])
            if key in result:
                raise ValueError("同一方向与编组有多个停车标 "+key)
            result[key]=dict(platformM=platform,insetM=inset,counts=sorted(counts),source=row["source"],cabM=offsets)
    return result


def main(refresh_daily=False):
    days={}
    for file in sorted(WEB.glob('data*.js')):
        if file.name.startswith("data-panel"):
            continue
        d=read_js(file)
        days[d["date"]]=d['trains']
    for f in sorted((ROOT/'open-data').glob('*/replay.json')):
        d=read(f)['rail']
        days.setdefault(d["date"],d["trains"])
    positions=stop_positions(days)
    boards=stop_boards()
    actual=read_js(WEB/"stock-data.js")["dates"]
    nearfile=SRC/"stock-matches.json"
    saved=read(nearfile) if nearfile.exists() else {}
    if '--snapshot' in sys.argv:
        db=snapshot()
    if refresh_daily or '--snapshot' in sys.argv or '--daily' in sys.argv:
        for d,links in dated_refs(days).items():
            target=saved.setdefault(d,{})
            for k,new in links.items():
                old=target.get(k)
                service=datetime.fromisoformat(k.split("_")[0])
                gap=lambda item:abs((datetime.fromisoformat(item["date"])-service).days)
                if not old or gap(new)<=gap(old):
                    target[k]=new
        for day in saved:
            saved[day]={k:v for k,v in saved[day].items() if k not in actual.get(day,{})}
        atomic_write(nearfile,json.dumps(saved,ensure_ascii=False,separators=(',',':')))
    observations=SRC/"stock-observations.json"
    if '--snapshot' in sys.argv:
        wanted=set(c for t in days["2027-01-01"] for c in t["codes"])
        db["stations"]={c:rows for c,rows in db["stations"].items() if c in wanted}
        if observations.exists():
            old=read(observations)
            for k in ('stations','coach'):
                db[k]={**old[k],**db[k]}
        atomic_write(observations,json.dumps(db,ensure_ascii=False,separators=(',',':')))
    db=read(observations)
    db["railgo"]=read(SRC/"stock-railgo.json")
    classic=read_js(WEB/'stock-classic.js')
    classic_refs={}
    for d,items in classic.items():
        for t in days.get(d,[]):
            if t["id"] in items:
                data=items[t["id"]]
                key=tuple([alias(t["codes"][0],d),*ends(t)])
                classic_refs.setdefault(key,[]).append((d,data))
    index=defaultdict(list)
    result={}
    for day,ts in days.items():
        result[day]={}
        for t in ts:
            ident=t['id']
            ref=direct(t,db) if day>="2026-12-28" else None
            item=dict(sig=sign(t))
            key=tuple([alias(t["codes"][0],day),*ends(t)])
            others=classic_refs.get(key,[])
            if others and ident not in classic.get(day,{}) and not actual.get(day,{}).get(ident):
                values={(r['model'],r.get('cars')) for _,r in others}
                if len(values)==1:
                    when,match=min(others,key=lambda x:abs((datetime.fromisoformat(day)-datetime.fromisoformat(x[0])).days))
                    ref=dict(match,kind="classic",note=f"同车次与起终时刻，沿用 {when} 的参考资料。"+match["note"])
            closest=saved.get(day,{}).get(ident)
            if closest and (not ref or closest["date"]==t["day"]):
                item["ref"]=closest
            elif ref:
                item["ref"]=ref
            result[day][ident]=item
            evidence=actual.get(day,{}).get(ident)
            if ref or evidence:
                index[tuple(ends(t))].append((day,t,evidence,ref))
    for day,ts in days.items():
        for t in ts:
            row=result[day][t["id"]]
            if actual.get(day,{}).get(t['id']):
                continue
            choices=[]
            for other,z,rec,ref in index[tuple(ends(t))]:
                if other==day or family(t['codes'][0],day)!=family(z["codes"][0],other):
                    continue
                same=alias(t["codes"][0],day)==alias(z["codes"][0],other)
                if not same:
                    # A change of number must preserve the entire stop sequence and every time.
                    times=lambda tr:[(s[0],clock(s[1]),clock(s[2])) for s in tr['stops']]
                    if (day<"2026-12-28")== (other<"2026-12-28") or times(z)!=times(t) or len(t['stops'])<3:
                        continue
                if rec:
                    selected=dict(kind="other",date=other,code=rec["code"],models=rec["models"],units=rec["units"],
                                  source=rec.get("source","https://rail.re/"))
                else:
                    selected=ref
                delta=abs((datetime.fromisoformat(day)-datetime.fromisoformat(other)).days)
                choices.append(((int(bool(rec)),int(same),-delta),selected))
            if choices:
                choices.sort(key=lambda x:x[0],reverse=True)
                best=choices[0][1]
                if not row.get("ref"):
                    row["ref"]=best
                elif best["kind"]=="other" and row["ref"]["kind"]=="station":
                    clean=lambda m:re.sub("[^A-Za-z0-9]","",m.split(" ")[0])
                    if all(clean(m)==clean(row["ref"]["model"]) for m in best["models"]):
                        row["ref"]=best
        print(day,len(ts),Counter('day' if t['id'] in actual.get(day,{}) else result[day][t['id']].get('ref',{}).get('kind','missing') for t in ts))
    revised_service_refs(days,actual,saved,result)
    dims=read(SRC/"stock-dimensions.json")
    packet={"dates":result,"specs":dims,"stops":positions,"boards":boards}
    atomic_write(WEB/"stock-refs.js","window.STOCK_REFS="+json.dumps(packet,ensure_ascii=False,separators=(',',':'))+";\n")


if __name__=="__main__":
    main()
