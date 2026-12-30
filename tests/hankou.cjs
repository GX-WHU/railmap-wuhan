"use strict";
const assert=require("node:assert/strict");
global.window={};
global.Scene=class {};
require("../web/data.js");
require("../web/rail.js");
const {Railway}=require("../web/engine.js");
const {makeGeography}=require("../web/geography.js");
const rail=new Railway(window.RAIL);
const geo=makeGeography(window.GEO,rail);
const [x,y]=geo.nodes.汉口;

// All tracks are in projected units of 200 m. Use the closest point on the
// selected line, since neither 京广 segment has a node at the station.
function nearest(s){
  let best=Infinity,distance,north;
  const {pts,lengths,length}=s.edge;
  for(let i=1;i<pts.length;i++){
    const [a,b]=pts[i-1],[c,d]=pts[i];
    const u=c-a,v=d-b,size=Math.hypot(u,v);
    const t=Math.max(0,Math.min(1,((x-a)*u+(y-b)*v)/(size*size)));
    const m=200*Math.hypot(x-a-u*t,y-b-v*t);
    if(m<best){
      best=m;north=b+v*t<y;
      distance=lengths[i-1]+size*t;
    }
  }
  const f=s.reverse?1-distance/length:distance/length;
  return {m:best,north,t:s.a+(s.b-s.a)*f};
}

const tally={call:0,inside:0,down:0,up:0,other:0};
const uses=new Map(),outsideDay=[];
for(const tr of rail.trains){
  const stops=tr.calls.filter(c=>c.name==="汉口");
  const inYard=tr.paths.some(path=>path.some(p=>p[0]==="汉口"));
  const ab=tr.sections.filter(s=>!s.at);
  const north=ab.filter(s=>[s.n,s.dest].sort().join(" ")==="丹水池 汉西");
  assert(north.length<=1&&!((stops.length||inYard)&&north.length),tr.name);
  for(const s of ab){
    uses.set(s.edge.i,(uses.get(s.edge.i)||0)+1);
    const {m,north:above,t}=nearest(s);
    if(north.includes(s)){
      const down=s.n==="丹水池";
      assert.equal(s.edge.i,down?8:61,tr.name);
      assert.deepEqual(s.edge.data.line,["京广线"]);
      assert(above&&m>150&&m<250,tr.name);
      assert(!s.start&&!s.end,tr.name);
      assert.equal(rail.locate(tr,t).s,s);
      if(t<0||t>=86400)outsideDay.push(tr.codes[0]);
    }else if([s.n,s.dest].includes("汉口")){
      assert(m<1e-6,tr.name);
      if(s.n==="汉西")assert.equal(s.edge.i,62);
      if(s.dest==="汉西")assert.equal(s.edge.i,tr.paths.some(p=>p.some(r=>r[0]==="后湖"))?63:12);
    }else assert(m>2500,tr.name);
  }
  if(stops.length)tally.call++;
  else if(inYard)tally.inside++;
  else if(north.length)tally[north[0].n==="丹水池"?"down":"up"]++;
  else tally.other++;
}
assert.deepEqual(tally,{call:429,inside:0,down:48,up:49,other:551});
assert.deepEqual(outsideDay.sort(),["N172","V107","V1348","V184","Z336"]);
for(const [id,count] of [[8,48],[61,49],[12,6],[62,9],[63,4],[51,4],[64,4],[57,39],[58,39]]){
  assert.equal(uses.get(id),count,"Hankou edge "+id);
}
assert.equal(rail.byStation.汉口.calls.length,tally.call);
console.log("PASS Hankou",tally,"pre-midnight bypass",outsideDay);
