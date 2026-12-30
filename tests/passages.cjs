"use strict";
// node tests/passages.cjs [chrome|msedge]
const assert=require("node:assert/strict");
const {Railway}=require("../web/engine.js");
const Plan=require("../web/platform-model.js");
const Motion=require("../web/yard-motion.js");
global.window={};
require("../web/layouts.js");
for(const [date,total,wuhan,stops,events] of [
  ["2026-11-22",1187,18,1101,1699],
  ["2026-12-25",1338,0,1200,1828],
  ["2027-01-01",1362,13,1220,1860]
]){
  const suffix=date==="2027-01-01"?"":"-"+date;
  require("../web/data"+suffix+".js");
  require("../web/platform-data"+suffix+".js");
  const rail=new Railway(window.RAIL),plan=new Plan(rail,window.PLATFORM_LAYOUTS,window.PLATFORM_DATA);
  assert.equal(rail.events.length,events);
  assert.equal(plan.records.length,stops);
  const unique=new Set();
  for(const st of Object.values(plan.stations)){
    const schedule=Motion.schedule(st),tracks=Motion.rows(st),last=new Map();
    const passes=schedule.moves.filter(v=>v.b);
    assert.equal(passes.length,st.passes.length);
    for(const v of schedule.moves){
      assert((last.get(v.face)??-Infinity)<=v.start,st.name+" overlapped "+v.face);
      last.set(v.face,v.end);
      if(!v.b)continue;
      const {tr,t,code,inside,from,to}=v.b;
      const key=[tr.id,st.name,t].join("|");
      assert(!unique.has(key)&&inside&&t>=0&&t<86400,key);
      unique.add(key);
      assert(!st.calls.some(c=>c.tr===tr&&c.time===t),key);
      assert(!plan.records.includes(v.b));
      assert.equal(tracks.filter(r=>(r.face||r.lane)===v.face).length,1,key);
      const pos=rail.locate(tr,t);
      assert(pos&&!pos.s.at&&pos.s.n===st.name&&pos.s.dest===to&&pos.s.code===code,key);
      assert.equal(rail.locate(tr,t-.01).s.n,from,key);
      const before=Motion.pose(v,t-1),at=Motion.pose(v,t),after=Motion.pose(v,t+1);
      assert(at.offset===0&&before.offset*after.offset<0&&at.direction===v.depart,key);
      assert.equal(at.phase,"通过");
      assert(Motion.frames(schedule,t,false).some(p=>p.v===v));
      assert(!Motion.frames(schedule,t,true).some(p=>p.v===v));
      if(st.layout.toward){
        assert.equal(v.depart,Number(v.face)<=st.layout.faces.length/2?1:-1,key);
        assert.equal(v.b.route.includes("暂编"),!st.layout.numbered);
      }
      if(st.name==="武汉"){
        assert.equal(v.face,to==="横店东"?"7":"8");
        assert.equal(tr.pass,code);
        assert(!tr.tour);
      }
      if(st.name==="武昌")assert.equal(v.face,to==="汉西"?"jg-up":"jg-down");
      if(st.name==="武汉东"&&from==="花山所")assert.equal(v.face,"4");
      if(st.name==="汉口"){
        assert.equal(date,"2026-12-25");assert.equal(t,{D982:740,D986:1280,D984:7080,D988:7913}[code]);
        assert.equal(v.face,to==="后湖"?"16":"15");assert.equal(tr.hankou,"站内通过");
      }
    }
  }
  assert.equal(unique.size,total);
  assert.equal(rail.byStation.武汉.passes.length,wuhan);
  assert.equal(rail.byStation.汉口.passes.length,date==="2026-12-25"?4:0);
  console.log(date,total,"站内通过，时刻、方向、站场与地图一致");
}

if(!process.argv[2])process.exit(0);
const {withBrowser}=require("./browser.cjs");
const {pathToFileURL}=require("node:url"),path=require("node:path");
const index=pathToFileURL(path.resolve(__dirname,"../index.html")).href;
(async()=>{
  await withBrowser({channel:process.argv[2]},async browser=>{
    const p=await browser.newPage({viewport:{width:1360,height:864}});
    p.setDefaultTimeout(4500);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const click=async selector=>{await p.click(selector);await settle();};
    const text=selector=>p.textContent(selector);
    const seek=async t=>{
      await p.locator("#scrub").evaluate((el,t)=>{el.value=t;el.dispatchEvent(new Event("input"));},t);
      await settle();
    };
    const picture=()=>p.locator("#yardMotion").evaluate(c=>c.toDataURL());
    await p.goto(index+"?date=2027-01-01&time=1664#platforms");
    await p.waitForSelector("#yardPasses");
    await settle();
    assert.match(await text("#yardPasses"),/13/);
    assert.match(await text("#yardCount"),/^0 \/ 20/);
    const through=await picture();
    await seek(1665);assert.notEqual(through,await picture());
    await seek(1664);assert.equal(through,await picture());
    const box=await p.locator("#yardMotion").boundingBox();
    const x=box.x+(80+box.width-14)/2,y=box.y+38+(box.height-48)*6.5/20;
    await p.mouse.click(x,y);
    assert.match(await text("#dialog"),/K940.*站内通过.*00:27:44.*7 道/s);
    await click("#passMap");
    assert.equal(await p.textContent("#detail h2"),"K940");
    assert(await p.isChecked("[data-opt=through]"));
    await click("#seePass");assert.equal(await p.inputValue("#scrub"),"1664");
    await click("#sourcedOnly");assert.notEqual(through,await picture());
    await click("#yardPasses");
    assert.equal(await p.locator("[data-pass]").count(),13);
    await p.fill("#passFind","G897");
    await click("[data-pass]");assert.match(await text("#dialog"),/8 道.*K923/s);
    await click("#passLocate");assert.equal(await p.inputValue("#scrub"),"7275");
    assert(!await p.isChecked("#sourcedOnly"));
    await seek(1664);await click("#multi");await click("#boardYards");
    const grid=p.locator('[data-board="武汉"] .bYardGrid');
    assert.match(await grid.getAttribute("aria-label"),/通过 K940/);
    await click("#boardCells");assert.match(await grid.innerText(),/通过 K940/);
    await p.goto(index+"?date=2026-12-25&time=1280#platforms");
    await click("#yardPasses");assert.match(await text("#dialog"),/没有可核对/);await click("#closeDialog");
    await p.selectOption("#yardStation","汉口");
    await click("#yardPasses");assert.match(await text("#dialog"),/站内通过 4 次/);
    await p.fill("#passFind","站外绕行");assert(await p.locator("[data-pass]").count()>80);
    await p.fill("#passFind","D986");assert.equal(await p.locator("[data-pass]").count(),1);
    await click("[data-pass]");assert.match(await text("#dialog"),/站内通过.*18 道/s);
    await click("#passPlay");await p.waitForFunction(()=>+document.getElementById("scrub").value>1250);
    await seek(1280);await p.selectOption("#yardStation","后湖");await click("#yardPasses");
    assert.equal(await p.locator("[data-pass]").count(),138);
    await click("#closeDialog");await p.setViewportSize({width:360,height:800});
    await click("#yardView");await click("#yardPasses");await p.fill("#passFind","D986");
    await click("[data-pass]");await click("#passLocate");
    assert(await p.isVisible("#yardMotion"));assert.equal(await p.inputValue("#scrub"),"1400");
    assert.equal(await text("#yardCount"),"无停站记录");
    assert.deepEqual(errors,[]);
    console.log(process.argv[2],"PASS 通过动画、列表、筛选、地图、看板、跨日和手机");
  });
})().catch(error=>{console.error(error);process.exitCode=1;});
