"use strict";
// A train number can outlive a timetable revision. Use the common part of the
// ID for discovery only. Confirm a stop pattern, the service day and the endpoints.
const DailyCheck=(()=>{
  function gaps(feeds,date,base){
    const missing=new Map(),local=new Set(Object.keys(base.counts));
    const indexes=new Map(),operator=new Set((datedAdditions[date]||[]).map(t=>t.day+"_"+t.id));
    if(base.date===date)for(const t of base.trains)operator.add(t.id);
    const key=(day,id)=>day+"_"+id;
    for(const {block,day,ids} of feeds.compass?.lists||[]){
      if(!indexes.has(block))indexes.set(block,new Set(block.trains.map(t=>t.n)));
      const catalog=indexes.get(block);
      for(const id of ids){
        if(catalog.has(id)||operator.has(key(day,id)))continue;
        missing.set(key(day,id),{day,id});
      }
    }
    if(!missing.size)return [];
    const observed=new Map();
    for(const p of [feeds.panorama,feeds.earlier]){
      if(!p)continue;
      for(const [id,code,,,days,stops] of p.trains){
        for(const i of days){
          if(p===feeds.earlier&&feeds.panorama?.days.includes(p.days[i]))continue;
          missing.delete(key(p.days[i],id));
        }
        const stem=id.slice(0,-2);
        if(!observed.has(stem))observed.set(stem,[]);
        observed.get(stem).push({p,code,stops});
      }
    }
    const likely=[];
    for(const candidate of missing.values()){
      const delta=(Date.parse(date)-Date.parse(candidate.day))/60000;
      for(const {p,code,stops} of observed.get(candidate.id.slice(0,-2))||[]){
        let seen=false;
        for(let i=0;i<stops.length;i+=5){
          if(local.has(p.stations[stops[i]][0])&&stops[i+1]<delta+1440&&stops[i+2]>=delta){seen=true;break;}
        }
        if(seen){
          likely.push({...candidate,code,first:p.stations[stops[0]][0],last:p.stations[stops.at(-5)][0]});
          break;
        }
      }
    }
    return likely;
  }
  const minute=s=>/^\d{2}:\d{2}$/.test(s)&&+s.slice(0,2)<24&&+s.slice(3)<60?
    +s.slice(0,2)*60+Number(s.slice(3)):NaN;
  async function lookup({day,id,code,first,last},signal){
    const when=day.replaceAll("-","");
    const url="https://rg-api.zenglingkun.cn/api/v2/getTrainMain?trainNum="+encodeURIComponent(code)+"&date="+when;
    const {data}=await DailyFeed.json(url,signal,10000);
    const timetable=data?.timetable;
    if(!data?.rundays?.includes(when)||!data.numberFull?.includes(code)||
       timetable?.[0]?.station!==first||timetable?.at(-1)?.station!==last)throw Error(code+" 开行日期或首末站不符");
    const bc=timetable.map(t=>t.trainCode);
    const stops=timetable.map(t=>{
      let a=minute(t.arrive)+t.day*1440,b=minute(t.depart)+t.day*1440;
      if(b<a&&t.stopTime===b+1440-a){
        if(a===minute(timetable[0].depart)+t.runTime)b+=1440;
        else a-=1440;
      }
      if(!Number.isInteger(t.day)||!Number.isFinite(a+b)||b-a!==t.stopTime)throw Error(code+" 跨日停时有误");
      return [t.station,a,b];
    });
    return {id,day,stops,codes:[...new Set([...bc,...data.numberFull])],bc,url};
  }
  async function supplement(feeds,date,base,signal,progress){
    const todo=gaps(feeds,date,base);
    if(todo.length>20)throw Error("始发清单存在大批缺少时刻的列车，未保存。");
    const additions=[];
    for(const item of todo){
      progress("正在补查 "+item.day+" 始发的 "+item.code+"…");
      try{additions.push(await lookup(item,signal));}
      catch{
        signal.throwIfAborted();
        throw Error(item.day+" 始发的 "+item.code+" 可能途经武汉，未能核实逐站时刻，已保留原版。");
      }
    }
    return additions;
  }
  return {supplement,gaps};
})();
