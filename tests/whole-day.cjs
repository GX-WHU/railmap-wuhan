"use strict";
// Replay every whole second with the packaged timetable, board and map models.
const {withBrowser}=require("./browser.cjs");
const {pathToFileURL}=require("node:url");
const path=require("node:path");
const assert=require("node:assert/strict");

(async()=>{
  await withBrowser({channel:process.argv[2]||"chrome"},async browser=>{
    const p=await browser.newPage();
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    for(const [date,north,inside] of [["2026-11-22",90,0],["2026-12-25",88,4],["2027-01-01",92,0]]){
      await p.goto(pathToFileURL(path.resolve(__dirname,"../index.html")).href+"?date="+date+"&station=汉口");
      await p.waitForSelector("#hankouList");
      await p.click("#hankouList");
      assert.equal(await p.locator("[data-bypass]").count(),north);
      assert((await p.textContent("#dialog")).includes("另有 "+inside+" 组站内通过"));
      const report=await p.evaluate(()=>{
        const rail=new Railway(window.RAIL);
        const plan=new PlatformPlan(rail,window.PLATFORM_LAYOUTS,window.PLATFORM_DATA);
        const bypass=hankouPassages(rail,makeGeography(window.GEO,rail,plan));
        const fail=(where,t)=>{throw Error(rail.data.date+" "+where+" @ "+t);};
        const n=86400,totals=new Int32Array(n+1),sums=new Int32Array(n+1);
        for(const tr of rail.trains){
          for(const path of tr.paths){
            const atTerm=path.at(-1)[0]===tr.end&&tr.stops.at(-1)[3];
            const a=Math.max(0,path[0][1]),b=Math.min(n,path.at(-1)[2]+Number(atTerm));
            totals[a]++;totals[b]--;sums[a]+=tr.key;sums[b]-=tr.key;
          }
        }
        let count=0,keys=0,visits=0,animations=0;
        const options={through:true,types:new Set(TYPES.map(r=>r.key))};
        for(let t=0;t<n;t++){
          count+=totals[t];keys+=sums[t];
          const active=rail.active(t,options);
          if(active.length!==count||active.reduce((k,x)=>k+x.tr.key,0)!==keys)fail("地图列车",t);
        }
        for(const station of Object.values(plan.stations)){
          const tt=YardMotion.schedule(station,bypass);
          for(const b of tt.passes){
            const pos=rail.locate(b.tr,b.t);
            if(!pos||pos.s.code!==b.code||pos.s.at||pos.s.n!==(b.inside?b.name:b.from))fail("通过 "+b.code,b.t);
            if(!YardMotion.frames(tt,b.t,false).some(f=>f.v.b===b&&f.offset===0))fail("动画 "+b.code,b.t);
          }
          const occupied=new Set();
          for(let t=0;t<n;t++){
            occupied.clear();
            const visible=YardMotion.frames(tt,t,false);
            for(const p of visible){
              if(!Number.isFinite(p.offset)||occupied.has(p.v.face))fail(station.name+" "+p.v.face,t);
              occupied.add(p.v.face);
            }
            visits++;animations+=visible.length;
          }
        }
        return {day:rail.data.date,visits,animations};
      });
      assert.equal(report.day,date);
      assert.equal(report.visits,19*86400);
      console.log(report);
    }
    assert.deepEqual(errors,[]);
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
