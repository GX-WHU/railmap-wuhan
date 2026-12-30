// Node.js standard library only. Assertions are for the pinned New Year's Day edition.
"use strict";
const assert=require("node:assert/strict");
const {Railway,TYPES,hhmm,hms,firstAt,motion}=require("../web/engine.js");
global.window={};require("../web/data.js");
const db=window.RAIL,rail=new Railway(db);
const opts={types:new Set(TYPES.map(t=>t.key)),through:true};
const counts=t=>rail.active(t,opts);
assert.equal(db.date,"2027-01-01");
assert.equal(rail.trains.length,1077);
assert.equal(rail.events.length,1860);
assert.equal(rail.events.filter(e=>e.kind==="arr").length,928);
assert.equal(rail.bins.reduce((a,b)=>a+b),1860);
assert.equal(rail.stations.length,19);
assert.equal(db.through,23);
assert.equal(rail.byStation.天河机场.all.length,52);
assert.equal(rail.byStation.武汉东.calls.length,94);
assert.equal(rail.byStation.后湖.calls.length,0);
assert.equal(rail.byCode.has("K4902"),true);
assert.equal(hms(-1),"23:59:59");assert.equal(hhmm(86400),"00:00");
function at(code,time){
  const [h,m,s=0]=time.split(":").map(Number),t=h*3600+m*60+s;
  const present=counts(t).filter(p=>p.tr.codes.includes(code));assert.equal(present.length,1,code+" "+time);return present[0];
}
assert.equal(at("K5278","11:08").s.n,"汉口");
assert.equal(at("K5278","11:08").s.at,true);
assert.equal(at("K5278","11:13:59").s.code,"K5278");
assert.equal(at("K5278","11:14").s.code,"K5279");
assert.equal(at("K5279","11:20").s.n,"金银潭");
assert.equal(at("K5279","11:26").s.n,"天河机场");
assert.equal(at("K5279","11:27:59").s.at,true);
assert.equal(at("K5279","11:28").s.dest,"天河街");
assert.equal(at("V529","00:00").s.at,true);
assert.equal(at("V529","23:59:59").s.at,true);
assert.notEqual(at("V529","00:00").tr.id,at("V529","23:59:59").tr.id);
assert.equal(at("Y718","19:13").s.at,true);
assert.equal(at("Y718","19:19").s.code,"Y719");
assert.equal(at("K4731","01:59").s.n,"汉口");
assert.equal(at("K4902","02:03").s.n,"汉口");
assert.equal(at("K4738","02:46").s.n,"武汉");
assert.equal(at("K4735","03:09").s.code,"K4735");
assert.equal(at("T4045","15:45").s.n,"汉口");
assert.equal(at("D1107","10:30").s.n,"武昌");
assert.deepEqual(rail.trains.filter(t=>t.uncertain).map(t=>t.codes[0]).sort(),["G1631","T1402"]);
assert.equal(at("K4901","01:29").s.n,"汉口");
assert.equal(rail.byCode.get("G348")[0].stops[0][2],40680);
assert.equal(rail.byCode.get("G38")[0].stops[0][2],49200);
assert.equal(hhmm(rail.byCode.get("Z138")[0].stops.find(s=>s[0]==="长沙")[2]),"16:09");
for(let start of [true,false])for(let end of [true,false]){
  let v=-1;
  for(let t=0;t<=1000;t++){
    const a=motion(t/1000,start,end);
    assert(a>=v && a>=0 && a<=1.000001);v=a;
  }
}
const edges=new Set(),expected=new Int32Array(86401),sums=new Int32Array(86401);
let calls=0;
for(const tr of rail.trains){
  assert.equal(rail.byId.get(tr.id),tr);
  for(const [k,s] of tr.stops.entries()){
    if(k>0)assert(tr.stops[k-1][2]<s[1],tr.id);
    if(k>0&&k<tr.stops.length-1)assert(s[1]<=s[2],tr.id);
  }
  for(const path of tr.paths){
    // The external exit boundary is exclusive. A station arrival is visible at the exact event.
    const atTerminal=path.at(-1)[0]===tr.end && tr.stops.at(-1)[3];
    const a=Math.max(0,path[0][1]),b=Math.min(86400,path.at(-1)[2]+Number(atTerminal));
    expected[a]++;expected[b]--;sums[a]+=tr.key;sums[b]-=tr.key;
    for(let i=1;i<path.length;i++){
      assert(path[i][1]>path[i-1][2]);
      edges.add([path[i-1][0],path[i][0]].sort().join(" "));
    }
  }
  for(const {name,a,b,k} of tr.calls){
    calls++;const st=rail.byStation[name];
    for(const [t,kind] of [[a,"arr"],[b,"dep"]]){
      if(t==null||t<0||t>=86400)continue;
      const ev=st[kind].find(e=>e.tr===tr&&e.k===k);
      assert.equal(ev.t,t);
      const p=rail.locate(tr,t);assert.equal(p.s.n,name);
      assert.equal(p.s.code,ev.code);
      if(kind==="arr"&&b!==null)assert(p.s.at);
      if(kind==="dep")assert(!p.s.at);
    }
  }
}
assert.equal(calls,1220);assert.equal(edges.size,48);
for(let [n,st] of Object.entries(rail.byStation)){
  assert.equal(st.calls.length,db.counts[n]||0);
  for(const seq of [st.all,st.dep,st.arr]){
    for(let e of seq){
      const a=firstAt(seq,e.t);assert.equal(seq[a].t,e.t);
      assert(a===0||seq[a-1].t<e.t);
    }
  }
}
let peak=0,total=0,sum=0;
for(let t=0;t<86400;t++){
  const v=counts(t);total+=expected[t];sum+=sums[t];
  assert.equal(v.length,total,"second "+t);
  assert.equal(v.reduce((a,p)=>a+p.tr.key,0),sum);
  for(let p of v)assert(p.f>=0&&p.f<=1.000001);
  peak=Math.max(peak,total);
}
console.log("PASS 86,400 seconds | 1,077 journeys | 1,220 calls | 1,860 events | "+edges.size+" edges | peak "+peak);
