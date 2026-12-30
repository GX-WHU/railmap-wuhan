"use strict";
// Archive records and map records deliberately have different inclusion criteria.
function freightModel(dataset,calendar,geo){
  const {region}=dataset;
  const stamp=t=>t==null?null:Number(t.slice(0,2))*3600+Number(t.slice(3))*60;
  const dayShift=(day,offset)=>new Date(Date.parse(day+"T00:00Z")+offset*86400000).toISOString().slice(0,10);
  function validDay(day){
    return /^\d{4}-\d{2}-\d{2}$/.test(day)&&day>="1900-01-01"&&day<="2100-12-31"&&
      Number.isFinite(Date.parse(day))&&dayShift(day,0)===day;
  }
  const stations=new Map();
  for(const [name,coords] of Object.entries(geo.stations)){
    if(!name||name.endsWith("向")||!Array.isArray(coords)||coords.length!==2||!coords.every(Number.isFinite))continue;
    const point=project(coords);
    if(point.every(Number.isFinite))stations.set(name,point);
  }
  function usable(e){
    return !!e&&typeof e.date==="string"&&validDay(e.date)&&typeof e.time==="string"&&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(e.time)&&stations.has(e.station)&&
      (e.wagons===undefined||Number.isInteger(e.wagons)&&e.wagons>0&&e.wagons<=5000)&&
      ["实录","计划"].includes(e.type)&&["发","到","作业","通过"].includes(e.action)&&
      [e.kind,e.origin,e.destination,e.source].every(v=>typeof v==="string"&&v.trim())&&
      /^https:\/\/[a-z0-9]/i.test(e.source)&&URL.canParse(e.source);
  }
  // Older backups may carry a proposed path. A single call cannot establish any leg.
  function records(archive){
    return archive.filter(usable).map(({path,reverse,...e})=>e);
  }
  const base=[...dataset.events,...calendar.events];
  const key=e=>JSON.stringify([e.date,e.time,e.station,e.action,e.code||"",e.origin,e.destination]);
  function merge(items){
    const seen=new Set(base.map(key));
    return base.concat(items.filter(e=>{const k=key(e);if(seen.has(k))return false;seen.add(k);return true;}))
      .sort((a,b)=>b.date.localeCompare(a.date)||(a.time||"99").localeCompare(b.time||"99"));
  }
  function validate(input,backup=false){
    if(input?.schema!=="railmap-freight/1"||input.region!==region||!Array.isArray(input.events)||
       !input.events.length||input.events.length>5000+(backup?base.length:0))throw Error("请选择本地区的货运回放 JSON，补录上限为 5000 条。");
    const seen=new Set();
    return input.events.map((e,i)=>{
      const fail=reason=>{throw Error("第 "+(i+1)+" 条"+reason+"，未写入。");};
      if(!e||typeof e!=="object"||!validDay(e.date))fail("日期无效");
      if(e.time!==null&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(e.time))fail("时间无效");
      for(const k of ["station","kind","origin","destination","source"]){
        if(typeof e[k]!=="string"||!e[k].trim())fail("缺少 "+k);
      }
      if(!["实录","计划"].includes(e.type)||!["发","到","作业","通过"].includes(e.action))fail("记录类型无效");
      const out={};
      for(const k of ["date","time","station","kind","code","origin","destination","source","type","action","track","note","path"]){
        if(e[k]===undefined)continue;
        const value=e[k];
        if(!(k==="time"&&value===null)&&(typeof value!=="string"||value.length>(k==="note"||k==="source"?600:48)||/[\u0000-\u001f]/.test(value)))fail("字段格式无效");
        out[k]=value;
      }
      if(!/^https:\/\/[a-z0-9]/i.test(e.source)||!URL.canParse(e.source))fail("缺少可核查的 HTTPS 来源");
      if(e.wagons!==undefined){
        if(!Number.isInteger(e.wagons)||e.wagons<1||e.wagons>5000)fail("编组辆数无效");
        out.wagons=e.wagons;
      }
      if(!Object.hasOwn(geo.stations,e.station)&&!base.some(b=>b.station===e.station))fail("站点未收录");
      if(e.track&&(!e.time||e.station.endsWith("向")||/^推演| · 待核 /.test(e.track)))fail("股道须有时刻且不能使用推演编号");
      if(e.path){
        const route=Object.hasOwn(geo.paths,e.path)?geo.paths[e.path]:null;
        if(!route||!(route.stops||[{name:route.from},{name:route.to}]).some(s=>s.name===e.station))fail("站点与线路不匹配");
        if(e.reverse!==undefined&&typeof e.reverse!=="boolean")fail("方向无效");
        if(e.reverse!==undefined)out.reverse=e.reverse;
        if(e.station!==route.from&&e.station!==route.to&&e.reverse===undefined&&["发","到"].includes(e.action))fail("中途站缺少 reverse 方向");
        const terminal=e.action==="发"?route.to:e.action==="到"?route.from:null;
        if(terminal&&e.reverse!==undefined&&e.reverse!==(terminal===e.station)&&
          (route.from===e.station||route.to===e.station))fail("起终方向矛盾");
      }
      const id=key(out);
      if(seen.has(id))fail("重复");
      seen.add(id);
      return out;
    });
  }
  function dateIndex(events){
    const index=new Map();
    for(const e of events)if(usable(e))index.set(e.date,(index.get(e.date)||0)+1);
    return index;
  }
  function build(all,day,kind=""){
    const rows=[],byStation=new Map(),places=new Map(),bins=Array(144).fill(0);
    for(const event of all){
      if(!usable(event)||event.date!==day||kind&&event.kind!==kind)continue;
      const anchor=stamp(event.time);
      const {station}=event;
      const row={event,anchor,point:stations.get(station)};
      rows.push(row);
      bins[Math.floor(anchor/600)]++;
      if(!byStation.has(station))byStation.set(station,[]);
      byStation.get(station).push(row);
      places.set(station,row.point);
    }
    rows.sort((a,b)=>a.anchor-b.anchor);
    for(const list of byStation.values())list.sort((a,b)=>a.anchor-b.anchor);
    return {rows,byStation,places,bins};
  }
  // Match the clock at source precision. This is a minute label, not a dwell period.
  function locate(row,t){
    return Math.floor(t/60)*60===row.anchor?row:null;
  }
  return {region,stations,merge,validate,key,usable,records,dateIndex,build,locate};
}
