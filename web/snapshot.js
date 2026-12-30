"use strict";
const Snapshot=(()=>{
  // Railway appends positions, indexes and draw state to each trip. Never persist these.
  function pack(rail,platforms,updated,report={}){
    const trains=rail.data.trains.map(t=>{
      const {id,codes,day,src,stops,paths,pass,adjacent,corridor,uncertain}=t;
      return {id,codes,day,src,stops,paths,pass,adjacent,corridor,uncertain};
    });
    return {schema:1,updated,rail:{...rail.data,trains},platforms,report};
  }
  async function baseline(date,signal){
    const day=date<"2026-11-25"?"2026-11-22":date<"2026-12-28"?"2026-12-25":"2027-01-01";
    const frame=document.createElement("iframe");
    frame.hidden=true;
    document.body.append(frame);
    try{
      await loadBundled(day,frame.contentDocument);
      signal.throwIfAborted();
      const {RAIL:rail,PLATFORM_DATA:platforms}=frame.contentWindow;
      if(rail?.date!==day||platforms?.date!==day)throw Error("缺少本地换号和站台参考。");
      return structuredClone({rail,platforms});
    }finally{frame.remove();}
  }
  function checkLinks(packet){
    // An imported backup is data only. No markup, user-defined scripts or external script URLs.
    const inspect=(v,k,depth)=>{
      if(depth>16)throw Error("备份结构不符合要求。");
      if(v&&typeof v==="object"){
        for(const key of Object.keys(v)){
          if(["__proto__","prototype","constructor"].includes(key))throw Error("无效字段");
          inspect(v[key],key,depth+1);
        }
      }else if(typeof v==="string"){
        if(/[<>\x00]/.test(v)||v.length>4096)throw Error("备份含无效文本。");
        if(["source","calendar","timetable","planned"].includes(k)&&v&&!/^https:\/\//.test(v))
          throw Error("备份中的来源地址无效。");
      }
    };
    inspect(packet,"",0);
    for(const url of Object.values(packet.rail.sources||{})){
      if(typeof url!=="string"||!url.startsWith("https://"))throw Error("来源链接必须使用 HTTPS。");
    }
  }
  function verify(packet,imported=false){
    const {rail:data,platforms}=packet;
    const isDay=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&new Date(d).toISOString().slice(0,10)===d;
    if(packet.schema!==1||!isDay(data?.date)||!isDay(data.asof)||platforms?.date!==data.date||
       !Array.isArray(data.trains)||data.trains.length>5000||data.trains.length<1||
       !Array.isArray(platforms.records)||!Array.isArray(data.conflicts)||!Array.isArray(data.pending)){
      throw Error("运行图备份格式或日期无效。");
    }
    if(imported)checkLinks(packet);
    const nodes=new Set(Object.keys(window.GEO.nodes)),ids=new Set(),counts={};
    const stations=Object.keys(window.PLATFORM_LAYOUTS),runs=new Set(),names=new Set();
    if(Object.keys(data.counts).length!==stations.length||stations.some(n=>!Object.hasOwn(data.counts,n)))
      throw Error("车站清单和站场资料不匹配。");
    for(const name of stations)counts[name]=0;
    let through=0;
    for(const t of data.trains){
      if(ids.has(t.id)||!isDay(t.day)||!t.id.startsWith(t.day+"_")||!/^[\w-]+$/.test(t.id)||
         !t.codes.length||!t.codes.every(c=>/^[A-Z0-9]+$/.test(c))||!t.paths.length||t.stops.length<2||
         t.pass&&!t.pass.split("/").every(c=>t.codes.includes(c)))throw Error("列车编号、路径或始发日异常。");
      ids.add(t.id);
      const first=(Date.parse(t.day)-Date.parse(data.date))/1000;
      if(first>0||first< -4*86400||t.stops[0][2]<first||t.stops[0][2]>=first+86400||
         !t.paths.some(p=>p.length&&p[0][1]<86400&&p.at(-1)[2]>=0))
        throw Error(t.codes[0]+" 始发日或运行区间与回放日不符。");
      const route=JSON.stringify(t.stops.map(s=>s.slice(0,3)));
      if(runs.has(route))throw Error(t.codes[0]+" 与另一个行程完全重叠。");
      runs.add(route);
      for(const c of t.codes){
        const key=t.day+"_"+c;
        if(names.has(key))throw Error(c+" 在同一始发日重复。");
        names.add(key);
      }
      let last=-Infinity,local=0;
      for(const p of t.paths){
        if(!p.length)throw Error("列车走线为空。");
        for(const [name,a,b] of p){
          if(!nodes.has(name)||!Number.isInteger(a)||!Number.isInteger(b)||b<a||a<=last)
            throw Error(t.codes[0]+" 的线路节点或时序不正确。");
          last=b;
        }
      }
      last=-Infinity;
      for(const [k,[n,a,b,inScope,c,terminal]] of t.stops.entries()){
        if(typeof n!=="string"||!n||n.length>50||/^[=+@-]/.test(n)||!Number.isInteger(a??b)||!Number.isInteger(b??a)||
           (a===null)!==(k===0)||(b===null)!==(k===t.stops.length-1)||(a??b)<=last||(b??a)<(a??b)||
           (c&&!t.codes.includes(c))||(terminal&&!t.codes.includes(terminal)))
          throw Error(t.codes[0]+" 的车站到发记录不正确。");
        last=b??a;
        const called=Object.hasOwn(counts,n)&&(a??b)<86400&&(b??a)>=0;
        if(called!==!!inScope)throw Error(t.codes[0]+" 的停靠日期不一致。");
        if(called){
          if(t.paths.reduce((count,p)=>count+p.filter(([name,x,y])=>name===n&&x===(a??b)&&y===(b??a)).length,0)!==1)
            throw Error(t.codes[0]+" 的停站与地图不一致。");
          local++;counts[n]++;
        }
      }
      if(Boolean(t.pass)===Boolean(local))throw Error(t.codes[0]+" 的通过标记有误。");
      if(t.pass)through++;
    }
    if(through!==data.through||stations.some(n=>counts[n]!==Number(data.counts[n])))
      throw Error("到发次数汇总不相符。");
    const rail=new Railway(structuredClone(data)),plan=new PlatformPlan(rail,window.PLATFORM_LAYOUTS,platforms);
    const geometry=makeGeography(window.GEO,rail,plan),bypass=hankouPassages(rail,geometry);
    for(const row of platforms.records){
      const tr=rail.byId.get(row.id),call=tr?.stops[row.k];
      if(!call?.[3]||tr.name!==row.name||call[0]!==row.station||call[1]!==row.a||call[2]!==row.b)
        throw Error("站台资料与列车或到发时刻不符。");
    }
    for(const tr of rail.trains){
      const speed=limit(tr);
      for(const s of tr.sections){
        if(s.at)continue;
        const edge=s.edge?.data;
        if(!edge||(s.reverse?edge.b:edge.a)!==s.n||(s.reverse?edge.a:edge.b)!==s.dest||
           edge.passFrom&&edge.passFrom!==s.n||!(edge.m>0)||edge.m*3.6>speed*(s.b-s.a))
          throw Error(tr.codes[0]+" 在 "+s.n+" 至 "+s.dest+" 的线路或运行时分异常。");
      }
    }
    for(const station of Object.values(plan.stations)){
      for(const [face,calls] of station.assigned){
        let last=-Infinity;
        for(const c of calls){
          if(c.from<last||c.until<=c.from||!PlatformPlan.routeFaces(c,station.layout).includes(face))
            throw Error(station.name+"站的占用时间或进路存在冲突。");
          last=c.until;
        }
      }
      YardMotion.schedule(station,bypass);
    }
    return {rail,plan,bypass};
  }
  function limit(tr){
    const c=tr.codes[0][0];
    if(tr.day<"2026-11-25"&&"KT".includes(c))return c==="K"?120:140;
    if(tr.day<"2026-12-28"&&c==="D")return 250;
    return ({G:350,T:300,K:250,C:200,S:200,D:160,N:140,Z:160,Y:120,V:120})[c]||350;
  }
  // Match by service day and identity or alias. An extra train cannot offset a lost call.
  function protect(before,after){
    const byId=new Map(),byCode=new Map();
    for(const t of after.trains){
      byId.set(t.id,t);
      for(const c of t.codes)byCode.set(t.day+"_"+c,t);
    }
    for(const t of before.trains){
      const other=byId.get(t.id)||t.codes.map(c=>byCode.get(t.day+"_"+c)).find(Boolean);
      const calls=other?.stops.filter(s=>s[3]).map(s=>s[0])||[];
      let start=0;
      for(const [name,,,inside] of t.stops){
        if(!inside)continue;
        start=calls.indexOf(name,start)+1;
        if(!start)break;
      }
      if(!other||!t.pass&&!start)
        throw Error(t.day+" 始发的 "+t.codes[0]+" 行程或停站减少，已保留旧版。");
    }
  }
  function checkUpdate(packet,baseline,previous){
    const {rail,report}=packet;
    if(report.invalid.length||report.issues.length)
      throw Error("存在异常时刻或缺失线路，已保留原数据。");
    if(rail.date===baseline.date)protect(baseline,rail);
    else if(report.missingDays.length)
      throw Error("缺少 "+report.missingDays.join("、")+" 始发资料，无法核全跨夜行程。");
    if(previous)protect(previous.rail,rail);
    const known=checkedCalls[rail.date];
    if(known){
      const trains=new Map(rail.trains.map(t=>[t.id,t]));
      for(const [id,expected] of Object.entries(known.calls)){
        const t=trains.get(id);
        if(!t)throw Error(id+" 未匹配到已核行程，未保存。");
        const visits=t.stops.filter(s=>s[3]);
        let k=0;
        for(const [name] of visits)if(expected[k]===name)k++;
        if(k!==expected.length)throw Error(t.codes[0]+" 缺少已核停站，未保存。");
        for(const [name,column,seconds] of known.times[id]||[]){
          if(!visits.some(s=>s[0]===name&&s[column]===seconds))
            throw Error(t.codes[0]+" 在"+name+"的时刻与复核记录冲突，未保存。");
        }
      }
      report.checkedTimes=Object.keys(known.times).length;
    }
    const calls=rail.trains.filter(t=>!t.pass&&t.src!=="newcity");
    const dayCounts=[0,1,2].map(i=>calls.filter(t=>t.day===DailyFeed.add(rail.date,-i)).length);
    if(dayCounts[0]<600||dayCounts[1]<50||!dayCounts[2]||
       rail.date>="2026-10-11"&&rail.date!=="2026-12-20"&&
       (report.newcity!==63||rail.trains.filter(t=>t.src==="newcity").length!==63))
      throw Error("当天、跨夜或新城快线行程异常，未保存。");
    report.departureCounts=dayCounts;
    if(previous?.report?.published){
      for(const key of ["compass","panorama"]){
        const old=previous.report.published[key],fresh=report.published[key];
        if(old&&(!fresh||Date.parse(fresh)<Date.parse(old))&&rail.date!==baseline.date)
          throw Error("来源版本早于已保存数据，保留本地版。");
      }
    }
    return true;
  }
  return {baseline,pack,verify,checkUpdate};
})();
