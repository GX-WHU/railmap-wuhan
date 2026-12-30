"use strict";
const assert=require("node:assert/strict");
const {Railway}=require("../web/engine.js");
const Plan=require("../web/platform-model.js");
const motion=require("../web/yard-motion.js");
const {yardDirections,yardEnds}=require("../web/yard-directions.js");
global.window={};
require("../web/data.js");
require("../web/layouts.js");
require("../web/platform-data.js");
const rail=new Railway(window.RAIL),plan=new Plan(rail,window.PLATFORM_LAYOUTS,window.PLATFORM_DATA);
let visits=0,turns=0,frames=0;
const approx=(a,b)=>assert(Math.abs(a-b)<1e-6);
for(const station of Object.values(plan.stations)){
  const tt=motion.schedule(station);
  assert(yardEnds(station.name).every(Boolean));
  const tracks=motion.rows(station);
  const left=motion.leads(station,tt,tracks,-1),right=motion.leads(station,tt,tracks,1);
  const inUse=new Map();
  for(const v of tt.moves){
    if(v.b){
      assert(v.b.inside);
      assert.equal(motion.pose(v,v.b.t).phase,"通过");
      assert.equal(motion.pose(v,v.b.t,true),null);
      continue;
    }
    const {c,face,start,stop,leave,end,arrive,depart}=v;
    assert(c.face);
    visits++;
    assert(start<stop&&stop<leave&&leave<end);
    const last=inUse.get(face);
    if(last)assert(last.end<=start,station.name+" "+face+" "+last.c.code+" "+c.code);
    inUse.set(face,v);
    if(c.a!==null)assert.equal(stop,c.a);
    if(c.b!==null)assert.equal(leave,c.b);
    assert(stop-start<=90&&end-leave<=90);
    assert.equal(motion.pose(v,start-.01),null);
    assert.equal(motion.pose(v,end),null);
    assert.equal(motion.pose(v,stop).phase,"停靠");
    assert.equal(motion.pose(v,leave).phase,c.b===null?"调出":"出站");
    assert.equal(motion.pose(v,start).code,c.inbound);
    approx(motion.pose(v,start).offset,-arrive);
    approx(motion.pose(v,stop).offset,0);
    approx(motion.pose(v,leave).offset,0);
    if(arrive!==depart){turns++;assert(c.a!==null&&c.b!==null);}
    for(const d of [0,.1,.25,.55,.95]){
      const a=motion.pose(v,start+(stop-start)*d);
      const b=motion.pose(v,end-(end-leave)*(1-d));
      assert(a.offset*arrive<=0&&b.offset*depart>=0);
      assert.equal(a.direction,arrive);assert.equal(b.direction,depart);
      assert(Math.abs(a.offset)<=1&&Math.abs(b.offset)<=1);
      assert.equal(b.code,c.code);
    }
    if(c.level==="model")assert.equal(motion.pose(v,stop,true),null);
    else assert.equal(motion.pose(v,c.time,true).phase,"停靠");
    const i=tracks.findIndex(r=>r.face===face);
    assert(Number.isFinite(left[i])&&Number.isFinite(right[i]));
  }
  // Replay at each whole second, including the two visits spanning midnight.
  for(let t=0;t<86400;t++){
    const poses=motion.frames(tt,t,false);
    const faces=new Set();
    for(const p of poses){
      assert(!faces.has(p.v.face));faces.add(p.v.face);
      assert(Number.isFinite(p.offset));
    }
    frames++;
  }
}
assert.equal(visits,1218);
assert.equal(turns,28);
const bypass={t:55000,code:"N369",from:"丹水池",to:"汉西"};
const s=motion.schedule(plan.stations.汉口,[bypass]);
const pass=s.moves.find(v=>v.b);
assert.equal(motion.pose(pass,bypass.t).offset,0);
assert.equal(motion.pose(pass,bypass.t,true),null);
assert.equal(motion.pose(pass,bypass.t).direction,1);
assert.deepEqual(yardDirections({name:"汉口",prev:"后湖",next:"丹水池"}),{arrive:1,depart:-1});
console.log("PASS",visits,"visits",turns,"turnbacks",frames,"station seconds");

if(!process.argv[2])process.exit(0);
const {withBrowser}=require("./browser.cjs");
const {pathToFileURL}=require("node:url"),path=require("node:path");
(async()=>{
  await withBrowser({channel:process.argv[2]},async b=>{
    const p=await b.newPage({viewport:{width:1550,height:955}});
    p.setDefaultTimeout(4500);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    await p.goto(pathToFileURL(path.resolve(__dirname,"../index.html")).href+"#platforms");
    const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const seek=async t=>{
      await p.locator("#scrub").evaluate((el,t)=>{el.value=t;el.dispatchEvent(new Event("input"));},t);
      await settle();
    };
    const click=async s=>{await p.click(s);await settle();};
    const frame=()=>p.locator("#yardMotion").evaluate(el=>el.toDataURL());
    await seek(56110);
    const origin=await frame();
    await seek(56111);
    assert(origin!==await frame(),"approaching train did not move");
    await seek(56110);assert(origin===await frame(),"non-deterministic redraw");
    await click("#yardFull");assert(!await p.isVisible("#yardLine"));
    assert(origin!==await frame());
    await click("#sourcedOnly");assert(await p.isDisabled("#yardNext"));
    await click("#sourcedOnly");await click("#yardNext");
    await p.waitForFunction(()=>Number(document.querySelector("#scrub").value)>56161);
    await click("#play");const frozen=await frame();
    await settle();assert(frozen===await frame(),"pause failed");
    await click('[data-hours="3"]');assert(await p.isVisible("#yardLine"));
    await p.selectOption("#yardStation","汉口");await seek(61382);
    const hk=await frame();await seek(61383);assert(hk!==await frame());
    await p.selectOption("#yardStation","盘龙城");await settle();
    assert(await p.isEnabled("#yardNext"));
    for(const width of [320,390,700,701,755,900,1024,1440]){
      await p.setViewportSize({width,height:822});await settle();
      assert(await p.locator(".yardTools").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      assert(await p.locator("#yardMotion").isVisible());
      if(width<=700){
        await click("#yardView");assert(!await p.isVisible("#yardMotion"));
        await click("#yardView");assert(await p.isVisible("#yardMotion"));
      }
    }
    assert.deepEqual(errors,[]);
    console.log(process.argv[2],"PASS single station animation, seek, pause, next movement, bypass and phone");
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
