"use strict";
const assert=require("node:assert/strict"),path=require("node:path"),{pathToFileURL}=require("node:url");
const {Railway}=require("../web/engine.js"),Plan=require("../web/platform-model.js");
global.window={};
require("../web/data.js");
require("../web/layouts.js");
require("../web/platform-data.js");
const rail=new Railway(window.RAIL),layouts=window.PLATFORM_LAYOUTS,data=window.PLATFORM_DATA;
const plan=new Plan(rail,layouts,data),all=plan.records;
assert.equal(rail.stations.length,19);
assert.equal(all.length,1220);
assert.equal(new Set(all.map(c=>c.key)).size,all.length);
assert.equal(all.filter(c=>Plan.label(c)==="参考").length,632);
assert.equal(all.filter(c=>Plan.label(c)==="推演").length,331);
assert.equal(all.filter(c=>Plan.label(c)==="计划").length,0);
assert.deepEqual(all.filter(c=>!c.face).map(c=>c.code).sort(),["D376","G1190"]);
const find=(station,code)=>plan.stations[station].calls.find(c=>c.code===code);
for(const [station,code,face] of [["武汉","G1164","10"],["武汉","G1167","9"],["武昌","D105","8"],
  ["武昌","V237","9"],["武昌","V1655","6"],["武昌","D345","5"],["武昌","D355","7"],["汉口","Y719","1"]]){
  const c=find(station,code);
  assert.equal(c.face,face,code);
  assert.equal(c.level,"reference");
}
assert.equal(all.filter(c=>Plan.label(c)==="相近").length,255);
assert.equal(all.filter(c=>c.face&&c.ref.some(r=>r.source.includes("china-emu"))).length,64);
assert(all.every(c=>c.level!=="model"||!c.face||c.excluded));
assert.equal(find("汉口","Y719").similar,true);
assert.deepEqual(all.filter(c=>c.name==="武昌"&&c.code==="V532").map(c=>c.face),["5","5"]);
const disputed=find("武汉","G1190");
assert.deepEqual(disputed.ref.map(r=>r.platform).sort(),["1","4"]);
const corrected=new Plan(rail,layouts,{...data,records:[...data.records,
  {...disputed.ref[0],quality:"dated",platform:"1",blocked:undefined}]});
assert.equal(corrected.get(disputed.tr,disputed.k).level,"dated");
assert.equal(corrected.get(disputed.tr,disputed.k).face,"1");
assert.equal(plan.stations.汉口.calls.length,429);
assert.equal(rail.trains.filter(tr=>tr.hankou==="北侧绕行").length,97);
assert(!plan.stations.汉口.calls.some(c=>c.tr.hankou!=="停靠"));
assert.equal(plan.stations.武昌.calls.filter(c=>Plan.at(c,0)&&c.tr.name.includes("V529")).length,1);
assert.equal(new Plan(rail,layouts,{...data,date:"2026-12-26"}).sources.size,0);
const stale={...data.records[0],a:-10000};
assert.equal(new Plan(rail,layouts,{date:data.date,records:[stale]}).sources.size,0);
let faces=0,assigned=0;
for(const station of Object.values(plan.stations)){
  const {layout}=station;
  assert.deepEqual(layout.platforms.flat().sort(),[...layout.faces].sort());
  for(const [face,list] of station.assigned){
    faces++;
    const diff=new Int8Array(86401);
    let previous=-Infinity;
    for(const c of list){
      assigned++;
      assert.equal(c.face,face);
      assert.equal(c.name,station.name);
      assert.equal(plan.get(c.tr,c.k),c);
      assert(c.until>c.from&&c.from>=previous,c.key);
      previous=c.until;
      if(c.a===null)assert(c.from>=c.b-600&&c.until===c.b);
      else if(c.b===null)assert(c.from===c.a&&c.until<=c.a+300);
      else assert(c.from===c.a&&c.until===c.b);
      assert(Plan.at(c,c.from)&&!Plan.at(c,c.until));
      if(c.level==="model")assert(!Plan.at(c,c.from,true));
      else {
        assert(c.ref.every(r=>r.platform===face&&r.source.startsWith("https://")));
        assert(Plan.at(c,c.time,true));
        if(c.a===null||c.b===null)assert.deepEqual(Plan.window(c,true),[c.time,c.time+1]);
      }
      diff[Math.max(0,c.from)]++;diff[Math.min(86400,c.until)]--;
    }
    let parked=0;
    for(const count of diff){parked+=count;assert(parked>=0&&parked<=1);}
    assert.equal(parked,0);
  }
}
assert.equal(faces,89);
assert.equal(assigned,1218);
console.log("Verified",faces*86400,"platform seconds,",assigned,"assigned visits");
if(!process.argv[2])process.exit(0);

const {withBrowser}=require("./browser.cjs");
const local=file=>pathToFileURL(path.resolve(__dirname,"..",file)).href;
(async()=>{
  await withBrowser({channel:process.argv[2],headless:true},async browser=>{
    const p=await browser.newPage({viewport:{width:1600,height:960}});
    p.setDefaultTimeout(4000);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.on("console",e=>{if(e.type()==="error")errors.push(e.text());});
    p.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const click=async s=>{await p.locator(s).first().click();await settle();};
    const seek=async t=>{
      await p.locator("#scrub").evaluate((el,t)=>{el.value=t;el.dispatchEvent(new Event("input"));},t);
      await settle();
    };
    const select=async n=>{await p.selectOption("#yardStation",n);await settle();};
    const theme=()=>p.getAttribute("html","data-theme");
    await p.goto(local("index.html"));
    assert.equal(await theme(),"light");
    await click("#theme");await p.reload();assert.equal(await theme(),"dark");
    await click("#diagram");
    assert.equal(await p.locator("rect.unserved").count(),8);
    await click("#platforms");
    assert(p.url().endsWith("#platforms"));
    await seek(56160);
    assert(await p.isVisible("#yardCanvas"));
    await click("#theme");assert.equal(await theme(),"light");
    for(const station of Object.values(plan.stations)){
      await select(station.name);
      const expected=station.calls.filter(c=>Plan.at(c,56160)).length;
      assert.equal(await p.textContent("#yardCount"),station.calls.length?expected+" / "+station.layout.faces.length+" 面占用":"无停站记录");
      await click("#yardList");
      assert.equal(await p.locator("#roster button").count(),station.calls.length);
      await click("#yardPending");
      assert.equal(await p.locator("#roster button").count(),station.pending);
      await click("#closeDialog");
    }
    await select("武汉");
    const box=await p.locator("#yardCanvas").boundingBox();
    await p.mouse.click(box.x+box.width*.2,box.y+38+(box.height-48)*1.5/20);
    await p.waitForSelector("#yardTrain");
    assert.match(await p.textContent("#dialog"),/G308/);
    await click("#closeDialog");
    await click("#sourcedOnly");
    assert.equal(await p.textContent("#yardCount"),plan.stations.武汉.calls.filter(c=>Plan.at(c,56160,true)).length+" / 20 面占用");
    await click("#sourcedOnly");
    await click('[data-hours="24"]');
    await click("#yardInfo");assert((await p.textContent("#dialog")).includes("887"));await click("#closeDialog");
    await click("#yardList");await p.fill("#yardFind","G1164");
    await click("#roster button");assert.match(await p.textContent("#dialog"),/G1004.*旧图同号/);
    await click("#closeDialog");
    await click("#yardList");await p.fill("#yardFind","G1190");
    await click("#roster button");assert((await p.textContent("#dialog")).includes("不一致"));
    await click("#yardJump");
    await select("武昌");await seek(0);
    assert((await p.textContent("#yardCount")).startsWith("1 /"));
    await select("汉口");
    await click("#yardList");await p.fill("#yardFind","Y719");
    await click("#roster button");
    assert.match(await p.textContent("#dialog"),/相近.*相差最多 3 分钟/);
    await click("#closeDialog");await click("#yardToMap");await click("#hankouList");
    assert.equal(await p.locator("[data-bypass]").count(),92);
    await click("#closeDialog");
    await p.fill("#search","N369");await p.keyboard.press("Enter");await click("#seeBypass");
    assert.match(await p.textContent("#where"),/北侧|站外/);
    await p.fill("#search","K5278");await p.keyboard.press("Enter");
    await click('[data-k="7"] .platformTag');
    assert.equal(await p.inputValue("#yardStation"),"汉口");
    assert.equal(await p.textContent("#clock time"),"11:04:00");
    await click("#yardList");await p.fill("#yardFind","18台");
    assert.equal(await p.locator("#roster button").count(),plan.stations.汉口.assigned.get("18").length);
    await click("#closeDialog");
    await click("#multi");await click("#boardYards");await seek(56160);
    for(const n of ["武汉","汉口","武昌","武汉东"]){
      const tile=p.locator('[data-board="'+n+'"] .bYardGrid');
      assert(await tile.isVisible());
      const numbers=await tile.locator("span").allTextContents();
      const st=plan.stations[n];
      assert.deepEqual(numbers,st.layout.faces.map(f=>f+(st.calls.find(c=>c.face===f&&Plan.at(c,56160))?.code||"")));
    }
    await click(".bYardGrid");assert(await p.isVisible("#yardCanvas"));
    await p.goto(local("站台占用.html"));await p.waitForURL(/index.html#platforms$/);
    await seek(56160);
    for(const width of [320,390,640,768,910,1280]){
      await p.setViewportSize({width,height:780});await settle();
      const dims=await p.evaluate(()=>[document.body.scrollWidth,document.querySelector("#yardChart").clientWidth,document.querySelector("#yardCanvas").clientWidth]);
      assert(dims[0]<=width&&dims[1]===dims[2],width+"px "+dims);
      if(width<=700){
        assert(!await p.isVisible("#yardLine"));await click("#yardView");
        assert(await p.isVisible("#yardLine"));await click("#yardView");
      }
    }
    assert.deepEqual(errors,[]);
    console.log(process.argv[2],"19 stations, both themes, lists, filters, bypass, synchronized boards, responsive views OK");
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
