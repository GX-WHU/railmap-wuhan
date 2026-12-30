"use strict";
const assert=require("node:assert/strict");
const {Railway,hhmm}=require("../web/engine.js");
const Plan=require("../web/platform-model.js");
const {schedule}=require("../web/yard-motion.js");
global.window={};
global.Scene=class {};
const {makeGeography}=require("../web/geography.js");
require("../web/layouts.js");
require("../web/rail.js");
const layouts=window.PLATFORM_LAYOUTS;
const dates=process.argv.slice(2);
if(!dates.length)dates.push("2026-11-22","2026-12-25","2027-01-01");

function layoutChecks(){
  let count=0;
  for(const [name,l] of Object.entries(layouts)){
    Plan.checkLayout(name,l);
    count+=l.faces.length;
    assert.equal(l.faces.length,new Set(l.platforms.flat()).size);
    assert(l.faces.length<=l.tracks);
    assert(l.access||l.toward);
    for(const t of l.through)assert(l.faces.includes(t.after));
    for(const [n,f] of Object.entries(l.toward||{})){
      if(l.reserved)continue;
      assert.deepEqual(Plan.routeFaces({next:n},l),[f]);
      assert(!Plan.routeFaces({prev:n},l).includes(f));
    }
  }
  assert.equal(count,89);
  const bad=structuredClone(layouts.汉口);
  bad.groups[1].faces.push("13");
  assert.throws(()=>Plan.checkLayout("汉口",bad),/分场/);
  assert.throws(()=>Plan.checkLayout("武汉",{...layouts.武汉,trackByFace:{"1":"1","2":"1"}}),/股道/);
  assert.equal(layouts.武昌.trackByFace["1"],"10");
  assert.equal(layouts.汉口.trackByFace["13"],"15");
}

function checkStation(st,plan){
  const {layout:l,calls,assigned,name}=st;
  const placed=new Set();
  for(const [f,lane] of assigned){
    let last=-Infinity,end=-Infinity;
    for(const c of lane){
      const id=c.key+" "+name+" "+f;
      assert(!placed.has(c.key),id);
      placed.add(c.key);
      assert.equal(plan.get(c.tr,c.k),c);
      assert.equal(c.face,f);
      assert(c.from>=end&&c.until>c.from&&c.time>last,id);
      last=c.b??c.time;
      end=c.until;
      assert.equal(l.groups.filter(g=>g.faces.includes(f)).length,1,id);
      assert.equal(l.platforms.filter(g=>g.includes(f)).length,1,id);
      const allowed=Plan.routeFaces(c,l);
      if(c.level!=="dated"||!l.toward)assert(allowed.includes(f),id);
      if(c.level==="model"){
        assert(Plan.preferred(c,allowed).includes(f),id);
        assert(!Plan.at(c,c.from,true),id);
      }else{
        assert(c.ref.some(r=>String(r.platform)===f&&!r.blocked),id);
      }
      const ends=[c.prev,c.next];
      if(name==="武汉"){
        if(ends.includes("横店东"))assert(+f<=15,id);
        if(ends.includes("肖马杨"))assert(+f<=4||+f>=13,id);
      }
      if(name==="汉口"){
        assert.equal(c.tr.hankou,"停靠");
        if(ends.includes("后湖"))assert(+f>=13,id);
      }
      if(name==="武汉东"){
        if(ends.some(n=>["武昌","武昌东","何刘"].includes(n)))assert(+f>=7,id);
        if(ends.some(n=>["花山所","南湖东","汤逊湖"].includes(n)))assert(+f<=6,id);
      }
    }
  }
  const prior=new Map();
  for(const c of calls){
    assert.equal(!!c.face,placed.has(c.key));
    if(!c.face)assert(c.reason,c.key);
    if(!c.face||c.level!=="reference")continue;
    for(const r of c.ref){
      if(!r.previousId)continue;
      const key=[r.previousId,c.tr.day,Plan.timeLabel(c)].join("|");
      if(prior.has(key))assert.equal(prior.get(key),c.tr.id);
      prior.set(key,c.tr.id);
    }
  }
  const frames=schedule(st).moves.filter(v=>v.c);
  assert.equal(frames.length,placed.size);
  const exits=new Map();
  for(const v of frames){
    assert(v.start<v.stop&&v.stop<v.leave&&v.leave<v.end,v.c.key);
    assert((exits.get(v.face)??-Infinity)<=v.start,v.c.key);
    exits.set(v.face,v.end);
  }
}

function checkMap(rail,plan,data){
  makeGeography(window.GEO,rail,plan);
  const counts={};
  for(const c of plan.stations.武汉.calls){
    assert.equal(data.wuhanFaces[c.tr.id],c.face??undefined,c.key);
    if(!c.face)continue;
    const tracks=c.tr.sections.filter(s=>!s.at&&(s.n==="武汉"||s.dest==="武汉"));
    for(const s of tracks){
      const neighbor=s.n==="武汉"?s.dest:s.n;
      const {line,wuhanFaces,direction}=s.edge.data;
      if(wuhanFaces){
        assert(wuhanFaces.includes(c.face),c.key);
        assert(direction==="both"||direction===(s.n==="武汉"?"out":"in"),c.key);
      }
      if(neighbor==="丹水池"){
        assert(line.includes(+c.face>=16?"滠武线":"京广高速线"),c.key);
        assert(!line.includes(+c.face>=16?"京广高速线":"滠武线"),c.key);
      }else if(neighbor==="肖马杨"){
        assert.equal(line.includes("武汉站普客联络线"),+c.face<16,c.key);
      }else assert(line.includes("京广高速线"),c.key);
      if(["丹水池","肖马杨"].includes(neighbor)){
        const key=neighbor+(+c.face<16?"·高速":"·普速城际");
        counts[key]=(counts[key]||0)+1;
      }
    }
  }
  console.log(rail.data.date,counts);
}

function challenge(rail,plan){
  const station=plan.stations.武汉;
  const ref=(c,f,extra={})=>({id:c.tr.id,k:c.k,name:c.tr.name,station:c.name,a:c.a,b:c.b,
    platform:f,quality:"reference",source:"test",...extra});
  function trial(c,...records){
    const p=new Plan(rail,layouts,{date:rail.data.date,records});
    return p.get(c.tr,c.k);
  }
  const north=station.calls.find(c=>c.prev==="横店东"&&c.next==="咸宁北向");
  const cross=station.calls.find(c=>c.prev==="肖马杨"&&c.next==="横店东");
  const airport=plan.stations.天河机场.calls.find(c=>c.next==="天河街");
  const east=plan.stations.武汉东.calls.find(c=>c.next==="花山所");
  const loop=plan.stations.武汉东.calls.find(c=>c.next==="武昌"||c.prev==="武昌东");
  for(const [c,f] of [[north,"16"],[cross,"6"],[airport,"1"],[east,"7"],[loop,"2"],[north,"21"]]){
    const bad=trial(c,ref(c,f));
    assert.equal(bad.face,null,c.key);
    assert.equal(bad.ref[0].platform,f);
    assert.equal(Plan.label(bad),"待核");
  }
  const row=ref(north,"11");
  assert.equal(trial(north,row,row).ref.length,1);
  assert.equal(trial(north,row,ref(north,"12")).face,null);
  assert.equal(trial(north,row,ref(north,"12",{quality:"dated"})).face,"12");
  const reuse={previousId:"old-trip"};
  assert.equal(trial(north,ref(north,"11",reuse),ref(cross,"1",reuse)).face,null);
  const touch=station.calls.find(c=>c.a!==null&&c.b!==null&&
    station.calls.some(t=>t.a===c.b&&t.prev!=="肖马杨"&&t.next!=="肖马杨")&&
    c.prev!=="肖马杨"&&c.next!=="肖马杨");
  assert(touch);
  const adjacent=station.calls.find(t=>t.a===touch.b&&t.prev!=="肖马杨"&&t.next!=="肖马杨");
  const conflict=trial(touch,ref(touch,"10"),ref(adjacent,"10"));
  assert.equal(conflict.face,null);
  assert.match(conflict.reason,/冲突/);
}

layoutChecks();
for(const date of dates){
  assert(/^\d{4}-\d\d-\d\d$/.test(date));
  const suffix=date==="2027-01-01"?"":"-"+date;
  require("../web/data"+suffix+".js");
  require("../web/platform-data"+suffix+".js");
  const rail=new Railway(window.RAIL),data=window.PLATFORM_DATA;
  assert.equal(rail.data.date,date);
  assert.equal(data.date,date);
  const services=new Map();
  for(const tr of rail.trains){
    const signature=JSON.stringify(tr.stops.map(s=>s.slice(0,3)));
    assert(!services.has(signature),[tr.id,services.get(signature),"全程停站和时刻重复"].join(" "));
    services.set(signature,tr.id);
  }
  const plan=new Plan(rail,layouts,data);
  if(date==="2026-11-22"){
    assert.equal(plan.records.length,1101);
    assert(!rail.byCode.has("G1156")&&rail.byCode.has("C9262"));
    assert(rail.byCode.has("G6821")&&rail.byCode.has("G6822"));
    assert(!rail.byCode.has("G6879")&&!rail.byCode.has("G6880"));
  }
  for(const st of Object.values(plan.stations))checkStation(st,plan);
  checkMap(rail,plan,data);
  const chengdu=plan.stations.武汉.calls.find(c=>!c.prev&&c.tr.end==="成都东"&&c.tr.stops[1][0]==="汉口");
  assert(chengdu);
  assert.equal(chengdu.next,"丹水池");
  assert.equal(hhmm(chengdu.b),date==="2027-01-01"?"08:48":"08:52");
  assert.equal(chengdu.face,"16");
  assert.equal(chengdu.level,"reference");
  assert.equal(chengdu.tr.coachStyle,"GTK");
  const second=plan.get(chengdu.tr,1);
  assert.equal(second.name,"汉口");
  assert.equal(second.prev,"丹水池");
  assert.equal(second.next,"新墩");
  assert.equal(second.face,"1");
  const current=date==="2027-01-01";
  assert.deepEqual(chengdu.tr.codes,current?["K618","K619"]:["D618","D619"]);
  const visits=(station,code)=>plan.stations[station].calls.filter(c=>c.tr.codes.includes(code));
  const overnight=visits("武昌",date==="2026-11-22"?"K529":"V529");
  assert.equal(new Set(overnight.map(c=>c.tr.id)).size,2);
  assert(overnight.some(c=>c.a<0)&&overnight.some(c=>c.b>86400));
  assert.equal(visits("武昌","D54")[0].face,current?"1":"2");
  assert.equal(visits("武昌",current?"D376":"D76")[0].face,current?null:"1");
  assert.equal(visits("武汉","G1190")[0].face,null);
  if(!current){
    const origin=visits("汉口","G3484")[0];
    assert.equal(origin.tr.stops[0][4],"G3484");
    assert.equal(origin.tr.stops[1][4],null);
    if(date==="2026-12-25"){
      const d986=visits("武昌","D986");
      assert.equal(d986.length,2);
      assert(d986.every(c=>c.face==="2"&&c.b-c.a===360));
    }
  }
  if(date==="2027-01-01")challenge(rail,plan);
  const pending=plan.records.filter(c=>!c.face);
  const warnings=plan.records.filter(c=>c.face&&c.level==="reference"&&c.reason);
  console.log(date,plan.records.length,"站次",pending.length,"待核",warnings.length,"方向例外");
  for(const c of [...pending,...warnings])console.log(" ",c.name,c.code,c.face||"—",c.reason);
}
