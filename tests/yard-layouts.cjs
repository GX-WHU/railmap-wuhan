"use strict";
// node tests/yard-layouts.cjs [chrome|msedge]
const assert=require("node:assert/strict");
const {Railway}=require("../web/engine.js");
const Plan=require("../web/platform-model.js");
const motion=require("../web/yard-motion.js");
const {yardDirections}=require("../web/yard-directions.js");
global.window={};
global.Scene=class {};
const {makeGeography}=require("../web/geography.js");
const source=require("../sources/轨道来源.json").edges;
require("../web/layouts.js");
require("../web/rail.js");
const layouts=window.PLATFORM_LAYOUTS;
const dates=["2026-11-22","2026-12-25","2027-01-01"];

// Cross-section order runs from the top of the drawing to the bottom.
// See docs/十九站站场核验.md for the platform and track observations.
const yardOrder={
  武汉:"1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20",
  汉口:"1 2 3 Ⅳ 5 6 7 8 9 10 11 12 ⅩⅢ 14 15 16 17 18 19 20",
  武昌:"10 8 6 4 Ⅱ Ⅰ 3 5 7 9 11 13",
  武汉东:"1 2 3 4 5 6 7 yard-west yard-east south-east south-west 8",
  纸坊东:"4 Ⅱ Ⅰ 3"
};
const platforms={
  武汉:"1 2/3 4/5 6/7 8/9 10/11 12/13 14/15 16/17 18/19 20",
  汉口:"1 2/3 4/5 6/7 8/9 10/11 12/13 14/15 16/17 18",
  武昌:"1 2/3 4/5 6/7 8/9",武汉东:"1 2/3 4/5 6/7 8",
  天河机场:"1/2 3/4",纸坊东:"1/2 3/4",南湖东:"1/2"
};
const numbered=["武汉","汉口","武昌","武汉东","南湖东","山坡东"];
let platformsSeen=0,faces=0,tracks=0;
for(const [name,layout] of Object.entries(layouts)){
  Plan.checkLayout(name,layout);
  const rows=motion.rows({name,layout}),decks=motion.decks(layout,rows);
  const inside=rows.filter(t=>!t.outside);
  assert.equal(inside.length,layout.tracks,name);
  assert.equal(layout.numbered,numbered.includes(name),name);
  assert.equal(decks.map(d=>d.faces.join("/")).join(" "),platforms[name]||"1 2",name);
  if(yardOrder[name])assert.equal(inside.map(t=>t.track||t.face||t.lane).join(" "),yardOrder[name],name);
  assert.deepEqual(rows.filter(t=>t.outside).map(t=>t.lane),name==="汉口"?["out+","out-"]:[],name);
  for(const deck of decks){
    const adjacent=deck.edges.map(side=>rows[Math.round(deck.at+side*.5)].face);
    assert.deepEqual(adjacent,deck.faces,name+" boarding edge");
    platformsSeen++;faces+=adjacent.length;
  }
  tracks+=inside.length;
}
assert.deepEqual([Object.keys(layouts).length,platformsSeen,faces,tracks],[19,60,89,98]);
const wrong=structuredClone(layouts.武汉东);
wrong.through.pop();
assert.throws(()=>motion.rows({name:"武汉东",layout:wrong}),/股道总数/);
const gap=structuredClone(layouts.汉口);
gap.through[0].after="2";
assert.throws(()=>motion.decks(gap,motion.rows({name:"汉口",layout:gap})),/相邻股道/);

// Track pins from the rail snapshot, by physical row rather than by train code.
// A single OSM way may run through several successive two-track stations.
const pins={
  武汉:[1003990679,470026106],武昌:[230467044,1581345616],
  武汉东:[1042109632,1594531352,862900620,470549238],
  天河机场:[876584665,401250385],后湖:[1433151951,1433151952],
  金银潭:[863217130,364905369],盘龙城:[863217132,776089798],天河街:[863455613,364905368],
  花山南:[691796171,641518514],左岭:[691807142,837986789],南湖东:[170695480,630329142],
  汤逊湖:[630329191,170695483],庙山:[630329191,170695483],普安:[1337262768,1337262769],
  纸坊东:[753453188,753453189],乌龙泉南:[1173382589,1173382587],
  土地堂东:[815774442,815774443],山坡东:[174746656,630329149]
};
const coverage=new Map();
for(const date of dates){
  const suffix=date===dates.at(-1)?"":"-"+date;
  require("../web/data"+suffix+".js");
  require("../web/platform-data"+suffix+".js");
  const rail=new Railway(window.RAIL),plan=new Plan(rail,layouts,window.PLATFORM_DATA);
  makeGeography(window.GEO,rail,plan);
  let total=0;
  for(const st of Object.values(plan.stations)){
    const {name,layout}=st,rows=motion.rows(st),schedule=motion.schedule(st);
    for(const side of [-1,1]){
      const ys=motion.leads(st,schedule,rows,side);
      for(const [i,y] of ys.entries()){
        assert(Number.isFinite(y)&&(!i||ys[i-1]<=y),name+" crossed approach");
        if(rows[i].main)assert.equal(y,i,name+" through track bent at turnout");
      }
    }
    const mains=rows.filter(r=>r.main);
    if(name==="武汉")mains.splice(2); // The two 滠武 mains do not carry these non-stop services.
    for(const b of schedule.passes){
      const k=mains.findIndex(r=>(r.face||r.lane)===b.lane);
      const msg=[date,name,b.code,b.lane].join(" ");
      assert(k>=0,msg);
      assert.equal(b.dir,k%2?-1:1,msg);
      assert.equal(yardDirections({name,prev:b.from,next:b.to}).arrive,b.dir,msg);
      const out=b.tr.sections.findIndex(s=>!s.at&&s.n===name&&s.a===b.t);
      const [a,z]=b.tr.sections.slice(out-1,out+1);
      const entry=source[a.edge.i].osm_ways.at(a.reverse?0:-1);
      const exit=source[z.edge.i].osm_ways.at(z.reverse?-1:0);
      const expected=name==="汉口"?(k%2?[1576452459,1576452460]:[1576452461,1576452462]):
        [pins[name][k],pins[name][k]];
      assert.deepEqual([entry,exit],expected,msg);
      if(!coverage.has(name))coverage.set(name,new Set());
      coverage.get(name).add(b.dir);total++;
    }
  }
  console.log(date,total,"站内通过与轨道断面吻合");
}
for(const name of Object.keys(layouts))assert.equal(coverage.get(name)?.size,2,name);
console.log("PASS",platformsSeen,"座站台",faces,"个面",tracks,"股道");

if(!process.argv[2])process.exit(0);
const {withBrowser}=require("./browser.cjs");
const {pathToFileURL}=require("node:url");
const path=require("node:path");
(async()=>{
  await withBrowser({channel:process.argv[2],headless:true},async browser=>{
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    const index=pathToFileURL(path.resolve(__dirname,"../index.html")).href;
    for(const [i,date] of dates.entries()){
      await page.goto(index+"?date="+date+"&station=汉口#platforms");
      await page.waitForSelector("#yardPasses",{timeout:5000});
      const counts=await page.evaluate(()=>{
        const rail=new Railway(window.RAIL),plan=new PlatformPlan(rail,window.PLATFORM_LAYOUTS,window.PLATFORM_DATA);
        const geo=makeGeography(window.GEO,rail,plan),bypass=hankouPassages(rail,geo);
        const c=document.createElement("canvas");
        c.style.cssText="position:fixed;left:-1800px;top:0";
        document.body.appendChild(c);
        for(const st of Object.values(plan.stations)){
          for(const [w,h,mini] of [[640,630,false],[310,550,false],[268,270,true]]){
            c.style.width=w+"px";c.style.height=h+"px";
            const stage=new YardStage(c,st,bypass,mini);
            stage.draw(0);
            if(stage.paths.size!==st.layout.tracks+(st.name==="汉口"?2:0))throw Error(st.name+" wrong path count");
            for(const [lane,visits] of stage.schedule.lanes){
              const visit=visits[0],line=stage.paths.get(lane);
              stage.draw(visit.t);
              if(!mini&&stage.hit(...line.point(line.center))?.b!==visit)throw Error(st.name+" missed "+lane);
            }
          }
        }
        c.remove();
        return ["丹水池","汉西"].map(n=>bypass.filter(b=>b.from===n).length);
      });
      assert.deepEqual(counts,[[45,45],[43,45],[46,46]][i]);
    }
    assert.deepEqual(errors,[]);
    console.log("PASS",process.argv[2],"三版站场全图、窄屏、多站图及汉口站外双线");
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
