"use strict";
// node tests/freight-model.cjs — offline, with no browser profile or working files.
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const path=require("node:path"),vm=require("node:vm");
const web=path.resolve(__dirname,"../web");
const win={};
const ctx=vm.createContext({window:win,URL});
for(const part of ["data","geo","calendar","model"]){
  const filename=path.join(web,"freight-"+part+".js");
  vm.runInContext(readFileSync(filename,"utf8"),ctx,{filename});
}
const {FREIGHT_DATA:data,FREIGHT_GEO:geo,FREIGHT_CALENDAR:calendar}=win;
const {region}=data;
assert(["wuhan","fujian"].includes(region));
assert.equal(calendar.region,region);
const [kx,ky]=region==="wuhan"?[96,111]:[100,111.2];
ctx.project=([x,y])=>[kx*x,-ky*y]; // same projection ratios as the map, in km
const model=ctx.freightModel(data,calendar,geo);
const {stations,locate}=model;
const check=events=>model.validate({schema:"railmap-freight/1",region,events});
const base=model.merge([]);
assert(base.length&&stations.size);
assert.equal(check(base).length,base.length);
assert.equal(model.merge(base).length,base.length);
assert.equal(new Set(base.map(model.key)).size,base.length);
assert(calendar.events.every(e=>e.type==="计划"&&!e.code));
const day="2027-01-01",prev="2026-12-31",next="2027-01-02";
const id=region==="wuhan"?"wh_west":"fj_fuzhou";
const first={id,...geo.paths[id]};
const sample={date:day,time:"06:00",kind:"测试",type:"实录",code:"示例",
  source:"https://example.org/",station:first.from,action:"发",path:first.id,origin:first.from,destination:first.to};
const invalid=[{wagons:-1},{wagons:0},{wagons:"55"},{wagons:2.2},{wagons:5001},{date:"2027-02-29"},{date:"2026-13-01"},{date:"2026-2-1"},
  {time:"24:00"},{time:"09:60"},{time:0},{time:undefined},{time:null,track:"3道"},
  {kind:" "},{source:"http://example.org"},{source:"javascript:alert(1)"},{source:"https://["},
  {station:"未登记站"},{path:"不存在"},{station:first.stops[1].name},{action:"出"},
  {reverse:1},{reverse:true},{type:"模拟"},{track:"推演 1"},{code:"A\nB"},{note:"a".repeat(601)}];
for(const change of invalid)assert.throws(()=>check([sample,{...sample,...change,code:change.code||"样例2"}]));
for(const fields of [{region:"wrong"},{schema:"other"},{events:[]},{events:Array(5001).fill(sample)}]){
  assert.throws(()=>model.validate({schema:"railmap-freight/1",region,events:[sample],...fields}));
}
assert.throws(()=>check([sample,{...sample,note:"重复导入"}]));
assert.equal(model.merge([sample,sample,...base]).length,base.length+1);
assert.equal(check([{...sample,date:"2028-02-29",extra:"ignore"}])[0].extra,undefined);
const events=model.records(base);
assert(events.length<base.length);
assert(events.every(e=>e.time&&stations.has(e.station)&&!e.path&&e.type!=="模拟"));
assert.equal(events.length,base.filter(e=>e.time&&stations.has(e.station)).length);
assert.equal(base.filter(e=>e.time===null).length,region==="wuhan"?1:7);
assert.equal(events.filter(e=>e.wagons===55).length,region==="wuhan"?3:0);
assert.equal(events.filter(e=>e.track).length,region==="wuhan"?0:2);
assert.equal(events.filter(e=>e.type==="实录").length,region==="wuhan"?5:4);
assert.equal(check(events).length,events.length);
const boundary=Object.keys(geo.stations).find(n=>n.endsWith("向"));
assert(boundary);
for(const diff of [{time:null},{time:"7:00"},{time:"23:60"},{station:boundary},{station:"未登记站"},
  {station:""},{type:"模拟"},{action:"待避"},{source:""},{date:"2026-02-30"},{wagons:0}]){
  const bad=[{...sample,...diff}];
  assert.equal(model.records(bad).length,0);
  assert.equal(model.dateIndex(bad).size,0);
  const result=model.build(bad,day);
  assert(!result.rows.length&&!result.places.size&&!result.byStation.size&&result.bins.every(n=>!n));
}
const late=check([{...sample,date:prev,time:"23:59"},{...sample,date:next,time:"00:00"}]);
assert(!model.dateIndex(late).has(day));
assert(!model.build(late,day).rows.length);
assert(model.build(late,prev).rows.length===1&&model.build(late,next).rows.length===1);
const dates=model.dateIndex(base);
for(const date of new Set([...base.map(e=>e.date),day,"2026-11-22","2026-12-25"])){
  const plan=model.build(events,date);
  const rows=events.filter(e=>e.date===date);
  assert.equal(dates.get(date)||0,rows.length);
  assert.equal(plan.rows.length,rows.length);
  assert.equal(plan.byStation.size,new Set(rows.map(e=>e.station)).size);
  assert.equal(plan.places.size,plan.byStation.size);
  assert.equal(plan.bins.length,144);
  assert.equal(plan.bins.reduce((a,b)=>a+b),rows.length);
  for(const row of plan.rows){
    const e=row.event;
    assert(!row.route&&!row.legs&&!row.calls);
    assert(!row.lane&&!row.in&&!row.out);
    assert(plan.byStation.get(e.station).includes(row));
    assert.equal(row.point,stations.get(e.station));
    const anchor=Number(e.time.slice(0,2))*3600+Number(e.time.slice(3))*60;
    assert.equal(row.anchor,anchor);
    assert.equal(locate(row,anchor-1),null);
    assert.equal(locate(row,anchor),row);
    assert.equal(locate(row,anchor+59.99),row);
    assert.equal(locate(row,anchor+60),null);
    assert(plan.bins[Math.floor(anchor/600)]>=1);
  }
}
const combined=check([sample,{...sample,kind:"不同种类",time:"06:10",code:"样例2",track:"3道",wagons:55}]);
assert.equal(model.build(combined,day,"测试").rows.length,1);
const confirmed=model.build(combined,day,"不同种类").rows[0];
assert.equal(confirmed.event.track,"3道");
assert.equal(confirmed.event.wagons,55);
assert.equal(model.merge([]).length,base.length);
console.log(region,"PASS:",events.length,"visible records,",base.length,"archived, station evidence, date boundaries, bins and wagon counts");
