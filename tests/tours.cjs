"use strict";
const {withBrowser}=require("./browser.cjs"),assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url"),path=require("node:path");
const target=n=>pathToFileURL(path.resolve(__dirname,"..",n)).href;
const channel=process.argv[2]||"chrome";
const external=require("../sources/tours-20270101.json");
// The northbound Jingguang track through Hanxi must continue to the west
// approach of Hankou on the same physical way. The other direction uses no. 9.
const ways=require("../sources/轨道来源.json").edges;
assert.equal(ways[129].osm_ways[0],470700980);
assert.equal(ways[129].osm_ways[0],ways[62].osm_ways.at(-1));
assert.equal(ways[12].osm_ways.at(-1),ways[9].osm_ways[0]);
const expected=[
  ["Y713","逆时针","09:09","10:57","武昌 武汉东 汉口 武昌",[35,60,56,54,58,12,9]],
  ["Y720","顺时针","15:39","17:23","武汉东 武昌 汉口 武汉东",[35,129,62,57,53,55,59]],
  ["Y718","逆时针","18:19","20:08","武汉东 汉口 武昌 武汉东",[60,56,54,58,12,9,35]],
  ["Y711","区间","11:37","12:03","武昌 武汉东",[35]],
  ["Y716","区间","21:05","21:29","武汉东 武昌",[35]]
];
(async()=>{
  await withBrowser({channel,headless:true},async browser=>{
    const p=await browser.newPage({viewport:{width:1440,height:900}});
    p.setDefaultTimeout(4000);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.on("console",e=>{if(e.type()==="error")errors.push(e.text());});
    p.on("request",r=>{if(r.url().startsWith("http"))errors.push(r.url());});
    await p.goto(target("多站看板.html"));
    await p.waitForURL(target("index.html")+"#boards");
    await p.locator("#boardGrid [data-board]").first().waitFor();
    const details=await p.evaluate(()=>{
      const rail=new Railway(window.RAIL),geometry=makeGeography(window.GEO,rail);
      const records=rail.trains.filter(t=>t.tour).map(tr=>{
        const legs=tr.sections.filter(s=>!s.at);
        const markers=legs.map(bridgeName).filter(Boolean);
        const pts=legs.flatMap(s=>s.edge.pts);
        const minDistance=target=>{
          const [x,y]=target;
          let d=Infinity;
          for(const s of legs){
            const v=s.edge.pts;
            for(let j=1;j<v.length;j++){
              const [a,b]=v[j-1],[c,d2]=v[j],dx=c-a,dy=d2-b;
              const f=clamp(((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1),0,1);
              d=Math.min(d,200*Math.hypot(a+dx*f-x,b+dy*f-y));
            }
          }
          return d;
        };
        return {code:tr.codes[0],dir:tr.tour,start:hhmm(tr.from),end:hhmm(tr.to),date:tr.day,
          timetable:tr.stops.map(([station,a,b],i)=>({station,arrive:hhmm(a??b),depart:hhmm(b??a),
            trainCode:rail.eventCode(tr,i,b==null?"arr":"dep")})),
          stops:tr.calls.map(c=>c.name).join(" "),ids:legs.map(s=>s.edge.i),
          bridges:markers,km:legs.reduce((d,s)=>d+s.edge.length/5,0),
          wuhan:minDistance(geometry.nodes.武汉),maxLat:Math.max(...pts.map(([x,y])=>30.565+(350-y)/555)),
          closed:tr.start===tr.end,lines:legs.flatMap(trackLines),
          away:legs.every(s=>!["武汉","肖马杨"].includes(s.n)),
          bridgeDistances:[[114.28228,30.55251],[114.39226,30.67213]].map(v=>minDistance(project(v)))};
      });
      return {records,terminal:rail.byStation.武汉东.arr.find(e=>e.t===62580&&e.tr.codes.includes("Y720"))?.code};
    });
    assert.equal(details.records.length,5);
    assert.equal(details.terminal,"Y717");
    for(const [code,dir,start,end,stops,ids] of expected){
      const r=details.records.find(r=>r.code===code);
      const source=external.find(x=>x.train===code);
      assert(source.confirmedInCalendar&&source.date===r.date);
      assert.deepEqual(r.timetable,source.stops.map(s=>({...s,station:s.station.replace(/\s/g,"")})));
      assert.deepEqual([r.dir,r.start,r.end,r.stops,r.ids],[dir,start,end,stops,ids]);
      assert(r.away&&r.wuhan>1500);
      const full=dir!=="区间";
      assert.equal(r.closed,full);
      if(full){
        assert(r.lines.includes("武汉站货车外绕线")&&r.lines.includes("南环东二联络线")&&r.lines.includes("滠武线"));
        assert(!r.lines.includes("京广高速线"));
        assert.deepEqual(r.bridges,dir==="顺时针"?["武汉长江大桥","天兴洲长江大桥"]:["天兴洲长江大桥","武汉长江大桥"]);
        assert(r.bridgeDistances.every(d=>d<12),JSON.stringify(r.bridgeDistances));
        if(dir==="顺时针"){assert(r.maxLat>30.71);assert(r.km>88.6&&r.km<88.9);}
        else {assert(r.maxLat<30.70);assert(r.km>84&&r.km<86);}
      }else{
        assert.deepEqual(r.bridges,[]);assert(r.km>21&&r.km<22);
      }
      await p.click("#tours");assert.equal(await p.locator("[data-tour]").count(),5);
      await p.locator("[data-tour]").filter({hasText:code}).click();
      await p.waitForURL(target("index.html"));
      await p.waitForFunction(start=>document.querySelector("#clock time").textContent===start+":00",start);
      assert.equal(await p.textContent("#detail .endpoints"),stops.split(" ").join(" → "));
      assert((await p.textContent("#detail .dtop")).includes(dir));
      await p.click("#diagram");
      assert.equal(await p.locator("#highlight path").count(),ids.length);
      await p.click("#showRoute");
      const list=await p.textContent("#routeList");
      assert.equal(await p.locator("#routeList button").count(),ids.length);
      if(full){
        for(const name of ["天兴洲长江大桥","武汉长江大桥","武汉站货车外绕线","楠姆庙线路所",dir==="顺时针"?"滠口线路所":"谌家矶线路所"])assert(list.includes(name),name);
        await p.locator("#routeList button").filter({hasText:"武汉站货车外绕线"}).click();
        await p.waitForFunction(()=>document.getElementById("where").textContent.includes("武汉站货车外绕线"));
      }else{
        assert(!list.includes("长江大桥"));await p.click("#routeList button");
      }
      await p.locator("#geographic").waitFor();
    }
    await p.fill("#search","旅游环线");
    assert.equal(await p.locator("#results [data-find]").count(),5);
    await p.fill("#search","Y717");await p.keyboard.press("Enter");
    await p.locator("#scrub").evaluate(el=>{el.value=62580;el.dispatchEvent(new Event("input"));});
    await p.waitForFunction(()=>document.getElementById("where").textContent.includes("终到"));
    assert.match(await p.textContent("#triplist .active"),/Y717/);
    await p.setViewportSize({width:320,height:720});await p.click("#tours");
    assert(await p.evaluate(()=>document.getElementById("dialog").scrollWidth<=document.getElementById("dialog").clientWidth+1));
    await p.locator("[data-tour]").first().click();
    assert(await p.isHidden("#side"));assert(await p.isVisible("#geographic"));
    assert.deepEqual(errors,[]);
    console.log(channel,"PASS 3 full tours · 2 short trips · 6 bridge crossings · distinct bypass approaches · Y717 terminal");
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
