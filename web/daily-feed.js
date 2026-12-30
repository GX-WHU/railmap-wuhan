"use strict";
// Daily departure lists and their timetable must belong to the same data revision.
const DailyFeed=(()=>{
  const raw="https://raw.githubusercontent.com/";
  const add=(d,n)=>new Date(Date.parse(d+"T00:00:00Z")+86400000*n).toISOString().slice(0,10);
  const inRange=(d,w)=>w&&w.from<=d&&w.to>=d;
  const sets=["et4f/train-compass","linkboyx/railway-panorama"];
  const december="f958ce7acba3a8bb1da6ec27c857cd2a826182bb";
  const november="993e27bfded43e7c33c7e201bb141780548a5770";
  async function json(url,signal,timeout=26000){
    const ctrl=new AbortController();
    const cancel=()=>ctrl.abort();
    signal.throwIfAborted();
    const timer=setTimeout(cancel,timeout);
    signal.addEventListener("abort",cancel,{once:true});
    try{
      const response=await fetch(url,{signal:ctrl.signal,credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer"});
      if(!response.ok)throw Error("HTTP "+response.status);
      if(+response.headers.get("content-length")>48000000)throw Error("数据文件过大");
      const text=await response.text();
      if(text.length>48000000)throw Error("数据文件过大");
      return JSON.parse(text);
    }finally{
      clearTimeout(timer);signal.removeEventListener("abort",cancel);
    }
  }
  async function revision(repo,signal){
    try{
      const head=await json("https://api.github.com/repos/"+repo+"/commits/main",signal,6500);
      if(/^[0-9a-f]{40}$/.test(head.sha))return head.sha;
    }catch{signal.throwIfAborted();}
    return "main";
  }
  async function compass(date,signal){
    const repo=sets[0],sha=await revision(repo,signal);
    const dir=raw+repo+"/"+sha+"/data/";
    const app=await json(dir+"app.json",signal);
    const blocks=[app,app.previous].filter(p=>p?.meta?.window&&Array.isArray(p.trains));
    if(!blocks.length)throw Error("车次罗盘格式已变化");
    for(const p of blocks){
      if(p.meta.trainCount!==p.trains.length||p.meta.stationCount!==Object.keys(p.stations).length||
         new Set(p.trains.map(t=>t.n)).size!==p.trains.length)
        throw Error("车次罗盘的时刻表与发布清单不符");
    }
    if(!blocks.some(p=>inRange(date,p.meta.window)))return {outside:true};
    const days=Array.from({length:5},(_,i)=>add(date,-i));
    const lists=await Promise.all(days.map(async day=>{
      const block=blocks.find(p=>inRange(day,p.meta.window));
      if(!block)return null;
      try{
        const ids=await json(dir+"history/daily/"+day+".json",signal);
        if(!Array.isArray(ids)||ids.length<8000||!ids.every(id=>typeof id==="string")||new Set(ids).size!==ids.length)return null;
        return {day,block,ids:new Set(ids)};
      }catch{signal.throwIfAborted();return null;}
    }));
    const missing=days.filter((day,i)=>!lists[i]&&blocks.some(p=>inRange(day,p.meta.window)));
    if(missing.length)throw Error("未完整取得 "+missing.join("、")+" 的始发清单");
    return {lists:lists.filter(Boolean),sha,repo,generated:app.meta.generated};
  }
  async function panorama(date,signal,archive){
    const repo=sets[1];
    let sha=archive||await revision(repo,signal);
    const read=file=>json(raw+repo+"/"+sha+"/web/data/"+file+".json",signal);
    let meta=await read("meta");
    // The built-in historic dates also have a pinned independent source.
    if(!meta.dates?.includes(date)&&["2026-11-22","2026-12-25","2026-12-26","2026-12-27"].includes(date)){
      sha=date==="2026-11-22"?november:december;
      meta=await read("meta");
    }
    if(!meta.dates?.includes(date))return {outside:true};
    const [locations,services]=await Promise.all([read("stations"),read("trains")]);
    if(!Array.isArray(locations.rows)||!Array.isArray(services.rows)||meta.counts?.trains!==services.rows.length||
       meta.counts.stations!==locations.rows.length||services.fields?.join()!=="no,code,codes,cls,days,stops"||
       services.stopFields?.length!==5||services.stopFields.slice(0,3).join()!=="station,arr,dep"||
       services.rows.some(t=>t[5].length%5)||new Set(services.rows.map(t=>t[0])).size!==services.rows.length||
       services.rows.filter(t=>t[4].includes(meta.dates.indexOf(date))).length<8000)throw Error("铁路全景格式已变化");
    return {days:meta.dates,stations:locations.rows,trains:services.rows,repo,sha,generated:meta.generatedAt};
  }
  async function load(date,signal,progress){
    progress("正在核对始发日和跨夜列车…");
    const [a,b]=await Promise.allSettled([compass(date,signal),panorama(date,signal)]);
    signal.throwIfAborted();
    const failed=[a,b].find(r=>r.status==="rejected");
    if(failed)throw Error("未取得两份可校验的时刻表，原数据保留。"+failed.reason?.message);
    if(b.value.outside||a.value.outside&&!pinnedDays.includes(date))
      throw Error("公开资料尚不能交叉核对这个日期，未保存。");
    const primary=a.value.outside?undefined:a.value;
    let earlier;
    const previous=add(date,-1);
    if(previous>="2026-12-24"&&previous<="2027-01-07"&&
       [previous,add(date,-2)].some(d=>d>="2026-12-24"&&!b.value.days.includes(d))){
      progress("正在核对前一晚始发的列车…");
      earlier=await panorama(previous,signal,december);
    }
    return {compass:primary,panorama:b.value,earlier};
  }
  return {load,add,json};
})();
