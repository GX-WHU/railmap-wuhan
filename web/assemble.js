"use strict";
const ReplayUpdate=(()=>{
  const DAY=86400;
  const signature=t=>t.stops.map(s=>s[0]).join("|");
  const timings=t=>JSON.stringify(t.stops.map(s=>s.slice(0,3)));
  const offsetSeconds=(date,day)=>(Date.parse(day)-Date.parse(date))/1000;
  const clean=n=>typeof n==="string"?n.replace(/\s/g,""):"";
  const trainNo=/^[A-Z0-9]{1,12}$/;
  const validName=name=>name.length>0&&name.length<48&&!/[<>"'&\x00-\x1F]/.test(name);
  const hasCall=t=>t.stops.some(s=>s[3]);
  const nightly=/^(?:[DK]9\d\d|G89[78])$/;
  function sourceRows(feeds,date,local,report,extra){
    const found=new Map(),invalid=new Set();
    function insert(day,tid,codes,seq,source,bc=[]){
      if(!seq.some(s=>local.has(s[0]))&&!nightly.test(codes[0]))return;
      const delta=offsetSeconds(date,day),id=day+"_"+tid;
      if(!/^[a-zA-Z0-9]+$/.test(tid)||!codes.every(c=>trainNo.test(c))||seq.length<2){
        invalid.add(id);return;
      }
      let last=-Infinity;
      const stops=[];
      for(let k=0;k<seq.length;k++){
        const [n,ar,dep]=seq[k];
        const a=k===0?null:ar,b=k===seq.length-1?null:dep;
        const begin=a??b,end=b??a;
        if(!validName(n)||!Number.isInteger(begin)||!Number.isInteger(end)||begin<0||end<begin||
           end>7200||begin<=last||(!k&&begin>=1440)){
          invalid.add(id);return;
        }
        last=end;
        const inside=local.has(n)&&begin*60+delta<DAY&&end*60+delta>=0;
        stops.push([n,a===null?null:a*60+delta,b===null?null:b*60+delta,Number(inside),codes.includes(bc?.[k])?bc[k]:null]);
      }
      if(stops.at(-1)[1]<-10800||stops[0][2]>=DAY)return;
      const tr={id,day,codes,stops,src:source};
      const old=found.get(id);
      if(old){
        if(timings(old)!==timings(tr)){
          const calls=t=>t.stops.filter(s=>s[3]).map(s=>s.slice(0,3));
          if(JSON.stringify(calls(old))!==JSON.stringify(calls(tr))){
            report.alternatives.push({id,primary:old.src,other:tr.src,selected:calls(old),alternate:calls(tr)});
          }
          report.differences++;
          // The older Compass snapshot gives a physically impossible five-minute run.
          if(tr.codes[0]==="G1163"&&tr.stops[3]?.[0]==="驻马店西"&&tr.stops[3][2]-delta===608*60&&
            old.stops[3][2]-delta===620*60)found.set(id,tr);
        }
        if(old.codes.every(c=>codes.includes(c)))found.get(id).codes=codes;
      }else found.set(id,tr);
    }
    for(const {day,block,ids} of feeds.compass?.lists||[]){
      for(const t of block.trains){
        if(!ids.has(t.n))continue;
        const seq=t.s.map(([key,a,b])=>[clean(block.stations[key]?.[0]),a,b]);
        insert(day,t.n,[...new Set([t.c,...(t.a||[])])],seq,"compass",t.bc);
      }
    }
    for(const p of [feeds.panorama,feeds.earlier]){
      if(!p)continue;
      const valid=new Set(Array.from({length:5},(_,i)=>{
        const day=DailyFeed.add(date,-i);
        if(p===feeds.earlier&&(!i||feeds.panorama?.days.includes(day)))return -1;
        return p.days.indexOf(day);
      }).filter(i=>i>=0));
      for(const [id,c,joint,,ds,s] of p.trains){
        const active=ds.filter(d=>valid.has(d));
        if(!active.length)continue;
        const seq=[];
        for(let j=0;j<s.length;j+=5)seq.push([clean(p.stations[s[j]]?.[0]),s[j+1],s[j+2]]);
        for(const i of active)insert(p.days[i],id,[...new Set([c,...(joint?joint.split("/"):[])])],seq,"panorama");
      }
    }
    report.supplements=[];
    for(const row of [...(datedAdditions[date]||[]),...extra]){
      if(found.has(row.day+"_"+row.id))continue;
      if([...found.values()].some(t=>t.day===row.day&&t.codes.some(c=>row.codes.includes(c))))continue;
      insert(row.day,row.id,row.codes,row.stops,"railgo",row.bc);
      if(found.has(row.day+"_"+row.id))report.supplements.push(row.url);
    }
    report.invalid=[...invalid].filter(k=>!found.has(k));
    return found;
  }

  // Interpolate only known long-distance pairs on the Beijing–Guangzhou corridor.
  const km={"北京西":0,"保定东":139,"定州东":194,"石家庄":274,"郑州东":686,"长沙南":1584,"祁东":1834,"广州北":2244,"广州":2271,"广州南":2291};
  function nonstop(tr,reference){
    if(!nightly.test(tr.codes[0]))return false;
    for(let i=1;i<tr.stops.length;i++){
      const [n,,dep,,bc]=tr.stops[i-1],[m,arr]=tr.stops[i];
      const x=km[n],y=/^[DK]939$/.test(tr.codes[0])&&n==="郑州东"&&m==="怀化南"?1916:km[m];
      if(!Number.isFinite(x)||!Number.isFinite(y)||Math.min(x,y)>=1160||Math.max(x,y)<=1286)continue;
      const section=[["信阳东向",1160],["横店东",1199],["武汉",1222],["咸宁北向",1286]];
      if(x>y)section.reverse();
      const bound=k=>Math.round(dep+(arr-dep)*(k-x)/(y-x));
      const start=bound(section[0][1]),end=bound(section.at(-1)[1]);
      const path=section.map(([name,k])=>{
        const t=Math.round(start+(end-start)*Math.abs(k-section[0][1])/126);
        return [name,t,t];
      });
      if(path[0][1]>=DAY||path.at(-1)[1]<=0)continue;
      tr.pass=bc||reference?.pass||tr.codes.join("/");
      tr.paths=[path];
      return true;
    }
    return false;
  }

  function platformReferences(trains,baseline,date,byId){
    const rows=new Map(),records=[],skipped=[];
    for(const r of baseline.platforms.records){
      const key=r.id+"|"+r.k;
      if(!rows.has(key))rows.set(key,[]);
      rows.get(key).push(r);
    }
    for(const t of trains){
      if(t.pass)continue;
      const example=byId.get(t.id);
      for(let k=0;k<t.stops.length;k++){
        const [name,a,b,inside]=t.stops[k];
        if(!inside)continue;
        const old=example?.stops[k];
        const refs=old&&old[0]===name&&old[1]===a&&old[2]===b&&old[3]&&rows.get(example.id+"|"+k);
        if(!refs){
          skipped.push([t.id,k,"未匹配同号、同站序及同到发时刻的站台资料"]);
          continue;
        }
        for(const r of refs)records.push({...r,id:t.id,name:t.codes.join("/"),
          quality:baseline.rail.date===date?r.quality:"reference"});
      }
    }
    return {date,records,skipped};
  }

  function build(feeds,date,baseline,asof,extra=[]){
    const base=baseline.rail,exact=base.date===date;
    const names=Object.keys(base.counts),local=new Set(names);
    const counts=Object.fromEntries(names.map(n=>[n,null]));
    const report={differences:0,alternatives:[],invalid:[],issues:[],retained:[],published:{},newcity:0,codeSources:{},duplicates:[],calendar:[],review:[]};
    const sources=exact?{...base.sources}:{};
    for(const [name,feed] of Object.entries(feeds)){
      if(!feed)continue;
      sources[name]="https://github.com/"+feed.repo+"/tree/"+feed.sha+(name==="compass"?"/data":"/web/data");
      report.published[name]=feed.generated;
    }
    const found=sourceRows(feeds,date,local,report,extra);
    for(const list of feeds.compass?.lists||[]){
      const indexed=new Set(list.block.trains.map(t=>t.n));
      report.calendar.push({day:list.day,departures:list.ids.size,listed:[...list.ids].filter(id=>indexed.has(id)).length});
    }
    report.alternatives=report.alternatives.filter(x=>x.selected.length||x.alternate.length);
    if(report.supplements.length){
      if(datedAdditions[date])sources.gtfs="https://github.com/wensimehrp/chinese-railway-gtfs/releases/tag/gtfs-20261226-081537";
      sources.railgo="https://api.railgo.dev/";
    }
    const departures=new Set([...(feeds.compass?.lists||[]).map(x=>x.day),...(feeds.panorama?.days||[]),
      ...(feeds.earlier?.days||[]).filter(d=>d<date)]);
    report.missingDays=[0,1,2].map(i=>DailyFeed.add(date,-i)).filter(d=>!departures.has(d));
    if(!departures.has(date)||[...found.values()].filter(hasCall).length<500)
      throw Error("当日列车数量异常或来源缺失，未保存。");
    const candidates=new Map(),byId=new Map(),trains=[],seen=new Set(),routes=new Set(),byIdentity=new Map();
    for(const t of base.trains){
      byIdentity.set(t.id,t);
      const key=t.codes[0]+"|"+signature(t);
      if(!candidates.has(key))candidates.set(key,[]);
      candidates.get(key).push(t);
    }
    function match(t){
      const same=byIdentity.get(t.id);
      if(exact&&same&&signature(same)===signature(t)&&t.codes.every(c=>same.codes.includes(c)))return same;
      const pool=candidates.get(t.codes[0]+"|"+signature(t))||[];
      return pool.find(e=>timings(t)===timings(e))||
        pool.find(e=>offsetSeconds(base.date,e.day)===offsetSeconds(date,t.day));
    }
    function add(t,example){
      const key=t.day+"|"+t.codes[0],run=timings(t);
      if(seen.has(key)||routes.has(run)){
        report.duplicates.push({id:t.id,code:t.codes[0],reason:seen.has(key)?"code":"schedule"});
        return;
      }
      if(example)byId.set(t.id,example);
      for(const [n,,,inside] of t.stops)if(inside)counts[n]=(counts[n]||0)+1;
      seen.add(key);routes.add(run);trains.push(t);
    }
    // Preserve locally verified additions in an edition which also exists on disk.
    // Older dates sometimes have no previous-day index at the current public endpoints.
    if(exact){
      for(const t of base.trains){
        if(t.src==="newcity")continue;
        const row=found.get(t.id);
        if(t.pass||t.src==="railgo"||t.uncertain||t.codes.includes("Z138")||!row||!hasCall(row)||
           (timings(row)===timings(t)&&row.codes.every(c=>t.codes.includes(c)))){
          if(!row&&!t.pass)report.retained.push(t.codes[0]);
          add(t,t);
        }
      }
    }
    for(const t of found.values()){
      if(exact&&byId.has(t.id))continue;
      const evidence=verifiedCodes[t.id];
      const verified=evidence&&t.codes.every(c=>evidence.codes.includes(c))&&
        evidence.labels.length===t.stops.length&&evidence.labels.every(([name],k)=>name===t.stops[k][0]);
      if(verified){
        t.codes=evidence.codes.slice();
        t.stops.forEach((s,k)=>{
          const [,section,terminal]=evidence.labels[k];
          s[4]=section;
          if(terminal)s[5]=terminal;
        });
        report.codeSources[t.id]=evidence.source;
      }
      const example=match(t);
      // Keep independently checked historical exclusions (identical replacement paths).
      if(date==="2026-11-22"&&["G6879","G6880","G1156"].includes(t.codes[0])&&!example)continue;
      if(!verified&&example&&t.codes.every(c=>example.codes.includes(c))){
        t.codes=example.codes;
        t.stops.forEach((s,i)=>{
          const old=example.stops[i];
          if(!s[4]&&old[4])s[4]=old[4];
          if(old[5])s[5]=old[5];
        });
      }
      if(t.id==="2026-12-26_270000D91820"){
        t.uncertain="两份始发清单均收录，RailGo 查询显示停运。暂按计划推算，实际开行待核。";
        report.review.push({id:t.id,kind:"service",source:"https://rg-api.zenglingkun.cn/api/v2/getTrainMain?trainNum=D918&date=20261226"});
      }
      const localStop=t.stops.some(s=>local.has(s[0]));
      if(!localStop){
        if(nonstop(t,example))add(t,example);
        else if(example?.corridor&&timings(t)===timings(example)){
          t.pass=example.pass;t.corridor=example.corridor;t.paths=example.paths;add(t,example);
        }
        continue;
      }
      const adjacent=!hasCall(t);
      if(adjacent&&!t.stops.some(([n,a,b])=>local.has(n)&&(b??a)>-10800&&(a??b)<DAY+10800))continue;
      const {paths,issues}=ReplayPaths.inspect(t,date,names,adjacent);
      if(issues.length&&(!adjacent||paths.length))report.issues.push({id:t.id,issues});
      if(!paths.length)continue;
      t.paths=paths;
      if(adjacent){
        t.adjacent=true;
        t.pass=t.stops.find(s=>s[0]==="武昌")?.[4]||example?.pass||t.codes.join("/");
      }
      add(t,example);
    }
    // Local operator's daily timetable is published separately, with its own effective dates.
    if(date>="2026-10-11"&&date!=="2026-12-20"){
      sources.newcity=base.sources.newcity;
      for(const t of base.trains.filter(t=>t.src==="newcity")){
        const n=trains.length;
        add({...t,id:date+t.id.slice(10),day:date},t);
        report.newcity+=trains.length-n;
      }
    }
    for(const t of trains){
      if(!t.pass&&t.stops.some(s=>s[3]&&s[0]==="汉口"&&s[1]===62460)&&t.codes.includes("G3239")&&date==="2026-12-27")
        report.review.push({id:t.id,kind:"time",station:"汉口",value:62460});
    }
    const stops=trains.filter(t=>!t.pass).length;
    if(stops<700||!["武汉","汉口","武昌","武汉东"].every(n=>counts[n]>40))
      throw Error("主要车站数据不全，未保存。");
    trains.sort((a,b)=>a.paths[0][0][1]-b.paths[0][0][1]||a.id.localeCompare(b.id));
    const rail={date,asof,counts,sources,notice:base.notice,trains,through:trains.length-stops,
      conflicts:exact?base.conflicts:[],pending:exact?base.pending:[],corrections:exact?base.corrections:0};
    const platforms=platformReferences(trains,baseline,date,byId);
    return {schema:1,updated:new Date().toISOString(),rail,platforms,report};
  }
  return {build};
})();
