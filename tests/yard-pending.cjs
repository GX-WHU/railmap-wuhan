"use strict";
// node tests/yard-pending.cjs chrome
const {withBrowser}=require("./browser.cjs"),{pathToFileURL}=require("node:url"),path=require("node:path"),fs=require('node:fs'),assert=require("node:assert/strict");
withBrowser({channel:process.argv[2]||"chrome",headless:true},async b=>{
const p=await b.newPage({viewport:{width:1250,height:820},offline:true});
p.setDefaultTimeout(3500);
const errors=[];p.on("pageerror",e=>errors.push(e.message));
const url=pathToFileURL(path.resolve(__dirname,"../index.html")).href;
const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))));
const click=async sel=>{await p.locator(sel).first().click();await settle()};
const tests=[["2026-11-22","武汉","G1190",320],["2026-12-25","武汉","G1190",1200],["2027-01-01","武汉","G1190",1440],["2027-01-01","武昌","D376",390]];
for(const [day,name,code,w] of tests){
 await p.setViewportSize({width:w,height:700});
 await p.goto(url+"?date="+day+"&station="+name+"&play=0#platforms");await p.waitForSelector("#yardMotion");
 assert.equal(await p.inputValue("#yardStation"),name);
 await click("#sourcedOnly");
 await click("#yardList");await p.fill("#yardFind",code);await click("#roster button");
 assert((await p.textContent("#dialog .stockPlacement")).includes("台号待核"));
 await click("#yardJump");await settle();assert.equal(await p.isChecked("#sourcedOnly"),false);
 const before=await p.locator("#yardMotion").evaluate(c=>c.toDataURL());
 const hit=await p.evaluate(({code})=>{
   const chart=document.getElementById("yardChart"),canvas=document.getElementById("yardCanvas"),motion=document.getElementById("yardMotion");
   const rect=motion.getBoundingClientRect(),viewport=chart.getBoundingClientRect();
   for(let y=Math.min(rect.bottom,viewport.bottom)-3;y>=Math.max(rect.top,viewport.top);y-=3){
   for(let pos of [.5,.6,.45,.35,.65,.3,.7]){
     const x=rect.left+rect.width*pos;
     canvas.dispatchEvent(new MouseEvent("mousemove",{clientX:x,clientY:y}));
     if(canvas.title.includes(code))return {x,y:y-2};
   }}
   return null;
 },{code});
 assert(hit,name+" "+day+" "+code+" "+JSON.stringify(errors));
 await p.mouse.click(hit.x,hit.y);
 await p.waitForSelector("#dialog .yardDetail");
 assert((await p.textContent("#dialog .yardDetail")).includes("待核"));
 await click("#closeDialog");await click("#sourcedOnly");
 assert(before!==await p.locator("#yardMotion").evaluate(c=>c.toDataURL()),"hidden pending motion");
 if(await p.isVisible("#stockYardList")){
   await click("#stockYardList");
   await p.fill("#stockFind",code);await click("#stockRows button");
 }else{
   await click("#yardList");await p.fill("#yardFind",code);await click("#roster button");
   await click("#yardTrain");await click("#stockDetails");
 }
 assert((await p.textContent("#stockCard .stockPlacement")).includes("台号待核"));
 await click("#stockYard");
 assert.equal(await p.isChecked("#sourcedOnly"),false);
 assert.equal(await p.inputValue("#yardStation"),name);
 assert.equal(before,await p.locator("#yardMotion").evaluate(c=>c.toDataURL()));
 console.log(day,name,code,w,"passed roster, autoscroll, station click and source filter");
}
const packet=JSON.parse(fs.readFileSync(path.join(__dirname,"../open-data/2026-12-27/replay.json"),"utf8"));
const result=await p.evaluate(({rail:data,platforms})=>{
 const rail=new Railway(data),plan=new PlatformPlan(rail,window.PLATFORM_LAYOUTS,platforms);
 Stock.attach(rail);
 const st=plan.stations.武汉;
 const c=document.createElement("canvas");c.style.cssText="width:1230px;height:655px";document.body.appendChild(c);
 const stage=new YardStage(c,st,[]);
 const call=st.calls.find(v=>v.code==="G1190");
 stage.draw(call.a);
 for(let t=call.a;t<call.b;t++){
   const all=YardMotion.frames(stage.schedule,t,false);
   const pending=all.find(item=>item.v.c===call);
   if(!pending||pending.offset!==0||pending.phase!=="停靠")return false;
   if(YardMotion.frames(stage.schedule,t,true).some(item=>item.v.c===call))return false;
   if(PlatformPlan.at(call,t)||st.assigned.has(pending.v.face))return false;
 }
 const hit=stage.hits.find(h=>h.c===call);
 const path=stage.pendingPaths.values().next().value;
 const first=stage.hit(...path.point(path.center));
 stage.draw(call.a+8,true);
 const hidden=!stage.hits.some(h=>h.c===call);c.remove();
 return !!hit&&!call.face&&first?.c===call&&hidden;
},packet);
assert(result,"2026-12-27 temporary row");
console.log("2026-12-27 passed G1190");
assert.deepEqual(errors,[]);
}).catch(e=>{console.error(e);process.exitCode=1});
