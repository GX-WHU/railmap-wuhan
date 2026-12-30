"use strict";
// node tests/scene-continuity.cjs chrome  (or msedge)
const {withBrowser}=require("./browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname,"..");
const web = file => path.join(root,"web",file);
const {edges} = require("../sources/corridors.json");
const expected = edges.flatMap(([line]) => {
  const names = line.split(" ");
  return names.slice(1).map((n,i) => [names[i],n]);
});
const editions = ["data-2026-11-22.js","data-2026-12-25.js","data.js"].map(file => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(web(file),"utf8"),{window});
  return window.RAIL;
});
const daily = path.join(root,"open-data","2026-12-27","replay.json");
if (fs.existsSync(daily)) editions.push(JSON.parse(fs.readFileSync(daily,"utf8")).rail);

function checkDiagram({data,expected}) {
  const check = (ok,why) => { if (!ok) throw Error(data.date+" "+why); };
  const dist = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  const xy = p => [p.x,p.y];
  const key = (a,b) => [a,b].sort().join("|");
  const db = new Railway(data);
  const scene = new Scene(document.querySelector("#scene"),db,{names:true,minor:true,labels:false});
  const nodes = new Set(expected.flat());
  const pending = new Set(expected.map(([a,b]) => key(a,b)));
  const lines = [...scene.el.querySelectorAll("path[data-a]")];
  check(nodes.size===Object.keys(NODES).length && scene.markers.length===nodes.size,"node count");
  for (const {name,point,g} of scene.markers) {
    const m = g.transform.baseVal.consolidate().matrix;
    check(nodes.delete(name) && dist(point,[m.e,m.f])<1e-6,"marker "+name);
  }
  for (const station of db.stations) check(NODES[station],"unknown station "+station);
  const arrows = [...scene.el.querySelectorAll(".tracks > path[transform]")];
  const angles = (a,b) => Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b))) * 180/Math.PI;
  const point = (n,dest,f) => scene.pos({s:{n,dest},f});
  let maxError=0, gates=0;
  for (const line of lines) {
    const {a,b} = line.dataset, length = line.getTotalLength();
    check(pending.delete(key(a,b)) && length>0,"unexpected or duplicate edge "+a+" "+b);
    const base = line.previousElementSibling, core = line.nextElementSibling;
    check(base.classList.contains("railBase") && core.classList.contains("railCore") &&
      [base,core].every(p=>p.getAttribute("d")===line.getAttribute("d")),"rail layers "+a+" "+b);
    for (const [from,to] of [[a,b],[b,a]]) {
      const here = point(from,to,0), there = point(from,to,1);
      check(dist(here,NODES[from])===0 && dist(there,NODES[to])===0,"endpoint "+from+" "+to);
      if (to.endsWith("向")) {
        gates++;
        const arrow = arrows.find(p=>{
          const m=p.transform.baseVal.consolidate().matrix;
          return dist([m.e,m.f],there)<1e-6 && angles(there[2],Math.atan2(m.b,m.a))<1;
        });
        check(arrow,"inverted or missing exit "+to);
      }
    }
    const count = Math.ceil(length)*2;
    for (let i=0;i<=count;i++) {
      const f=i/count, ref=xy(line.getPointAtLength(length*f));
      const p=point(a,b,f), q=point(b,a,1-f);
      maxError=Math.max(maxError,dist(ref,p),dist(ref,q));
      check(dist(p,q)<1e-6 && angles(p[2],q[2])>160,"reverse traversal "+a+" "+b);
      if (i%4===0) for (const [name,coord] of Object.entries(NODES)) {
        if (a!==name && b!==name) check(dist(p,coord)>6,"unconnected marker on "+a+" "+b+" at "+name);
      }
    }
  }
  check(!pending.size && gates===arrows.length,"missing track or exit "+[...pending]);
  check(maxError<.08,"train off its SVG path "+maxError);

  // Test the actual painted arrow and click target at several zoom levels.
  const checked = new Set(), context = scene.ctx;
  const translate = context.translate.bind(context);
  let painted;
  context.translate = (x,y) => { painted=[x,y]; translate(x,y); };
  Object.assign(scene,{w:100,h:100,block:[],stationBoxes:[],mini:true});
  let joins=0, turns=0, legs=0, maxTurn=0;
  for (const tr of db.trains) {
    const running=tr.sections.filter(s=>!s.at);
    let index=0;
    for (const path of tr.paths) {
      for (let i=1;i<path.length;i++) {
        const [a,,start]=path[i-1], [b,finish,depart]=path[i];
        const segment=running[index++], time=(start+finish)/2;
        const position=db.locate(tr,time);
        check(segment.n===a && segment.dest===b && position?.s===segment,tr.id+" segment "+a+" "+b);
        const p=scene.pos(position);
        check(dist(p,point(a,b,position.f))===0,tr.id+" train position");
        legs++;
        if (!checked.has(a+b)) {
          checked.add(a+b);
          for (const k of [.42,1,4.6]) {
            Object.assign(scene,{k,left:50-p[0]*k,top:50-p[1]*k});
            painted=null;
            scene.draw([position],null,false);
            const hit=scene.hit(50,50);
            check(painted && dist(painted,[50,50])<1e-5 && hit?.p===position,tr.id+" off-centre marker");
          }
        }
        if (i===path.length-1) continue;
        const c=path[i+1][0], incoming=point(a,b,1), outgoing=point(b,c,0);
        const change=angles(incoming[2],outgoing[2]);
        check(dist(incoming,outgoing)===0,tr.id+" disconnected at "+b);
        if (finish===depart) {
          check(change<70,tr.id+" sharp turn "+[a,b,c].join(" → ")+" "+change);
          maxTurn=Math.max(maxTurn,change);
        } else if (change>150) {
          check(tr.stops.some(s=>s[0]===b&&s[1]===finish&&s[2]===depart),tr.id+" unscheduled reversal "+b);
          turns++;
        }
        joins++;
      }
    }
    check(index===running.length,tr.id+" unaccounted moving section");
  }
  context.translate=translate;
  return {date:data.date,tracks:lines.length,gates,legs,joins,turns,maxTurn,maxError};
}

(async()=>{
  await withBrowser({channel:process.argv[2]||"chrome",headless:true},async browser=>{
    const page=await browser.newPage();
    await page.setContent('<div id="scene"></div><canvas width="100" height="100" id="traffic"></canvas>');
    await page.evaluate(()=>{window.LAND={water:[]};});
    for (const file of ["engine.js","scene.js"]) await page.addScriptTag({path:web(file)});
    for (const data of editions) {
      const result=await page.evaluate(checkDiagram,{data,expected});
      assert.equal(result.tracks,expected.length);
      console.log(result);
    }
  });
})().catch(error=>{console.error(error);process.exitCode=1;});
