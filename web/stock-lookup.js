"use strict";
// Only contact the provider when a user requests a single train from its detail view.
const StockLookup=(()=>{
  const origin="https://rg-api.zenglingkun.cn/api/v2/getTrainMain";
  const roster="https://emu.railgo.zenglingkun.cn/api/query";
  const cache=new Map();
  let pauseUntil=0,working=false;
  const day=()=>new Date(Date.now()+8*3600e3).toISOString().slice(0,10);
  async function read(url){
    const response=await fetch(url,{signal:AbortSignal.timeout(10000),credentials:"omit",referrerPolicy:"no-referrer"});
    if(response.status===429||response.status===503){
      pauseUntil=Date.now()+1000*Math.max(60,Number(response.headers.get("Retry-After"))||0);
      throw Error("查询服务繁忙，请稍后再试。");
    }
    if(!response.ok)throw Error("车型服务暂不可用。");
    return (await response.json()).data;
  }
  function parse(t,info,history){
    const code=t.codes[0],from=t.stops[0],to=t.stops.at(-1);
    const table=info?.timetable,a=table?.[0],b=table?.at(-1);
    if(!a||!b||!info.rundays?.map(String).includes(t.day.replace(/-/g,""))||
       a.station!==from[0]||b.station!==to[0]||a.depart!==hhmm(from[2])||b.arrive!==hhmm(to[1])||
       a.trainCode!==code||Number(b.day)!==Math.floor(to[1]/86400)-Math.floor(from[2]/86400))
      throw Error("未匹配到相同日期、起终站和时刻的列车。");
    const record={kind:"railgo",date:t.day,code,source:"https://api.railgo.dev/"};
    if(Array.isArray(history)){
      const runs=history.filter(v=>v.runDate?.slice(0,10)===t.day&&v.trainNum?.split("/")[0]===code&&
        (v.runDate.length===10||v.runDate.slice(11,16)===a.depart));
      if(runs.length===1){
        const {trainCode:units,coupling}=runs[0];
        if(Array.isArray(units)&&units.length===(coupling===true?2:coupling===false?1:0)&&
           units.every(u=>/^CR[A-Z0-9-]{1,16}-\d{4}$/.test(u))&&new Set(units).size===units.length){
          const observed={...record,units,models:units.map(u=>u.slice(0,-5)),observed:true};
          if(units.length===1||Stock.make(t,observed,true).coupled)return observed;
        }
      }
    }
    const model=info.car;
    if(typeof model!=="string"||!/^CR(?:H|[234]00)[A-Za-z0-9-.() （）\u4e00-\u9fa5]{1,36}$/.test(model))
      throw Error("该次列车未公开可核对的车型。");
    return {...record,model};
  }
  async function query(t){
    const code=t.codes[0],key=t.day+"|"+t.id+"|"+Stock.signature(t);
    if(cache.has(key))return cache.get(key);
    if(working||Date.now()<pauseUntil)throw Error("请稍后再查询。");
    if(!/^[GKTCDS]\d{1,4}$/.test(code))throw Error("该类车次暂无车型查询。");
    working=true;
    try{
      const info=await read(origin+"?trainNum="+code+"&date="+t.day.replaceAll("-",""));
      let history;
      if(info?.timetable?.length&&t.day<=day()){
        try{history=await read(roster+"?keyword="+code);}catch{}
      }
      const rec=parse(t,info,history);
      cache.set(key,rec);
      return rec;
    }finally{
      working=false;pauseUntil=Math.max(pauseUntil,Date.now()+1800);
    }
  }
  return {query,parse};
})();
