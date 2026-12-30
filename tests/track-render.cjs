// Run with Playwright and an installed Chromium browser, e.g. node tests/track-render.cjs chrome
"use strict";
const assert=require("node:assert/strict"),path=require("node:path");
const {pathToFileURL}=require("node:url"),{withBrowser}=require("./browser.cjs");
const index=pathToFileURL(path.resolve(__dirname,"../index.html")).href;

function pixelCheck(scales){
  const railway=new Railway(window.RAIL);
  const plan=new PlatformPlan(railway,window.PLATFORM_LAYOUTS,window.PLATFORM_DATA);
  const geo=makeGeography(window.GEO,railway,plan),root=document.createElement("div");
  const canvas=document.createElement("canvas");
  root.append(canvas);
  const view=new GeoScene(root,railway,{},geo,window.LAND);
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  const live=new Map();
  for(const trip of railway.trains)for(const s of trip.sections)if(!s.at)live.set(s.edge.i,s);
  const sections=geo.edges.map(edge=>live.get(edge.i)||{edge,reverse:false});
  const checks=[];
  for(const k of scales){
    // One sample per screen pixel, including the ends of every alignment.
    // Tile the drawing to avoid allocating a city-sized canvas at maximum zoom.
    const tiles=new Map(),size=896;
    let samples=0;
    for(const s of sections){
      const steps=Math.ceil(s.edge.length*k);
      for(let j=0;j<=steps;j++){
        const [u,v]=view.pos({s,f:j/steps}),x=Math.floor(u*k),y=Math.floor(v*k);
        if(!Number.isFinite(x+y))throw Error("Non-finite train position on edge "+s.edge.i);
        const key=Math.floor(x/size)+","+Math.floor(y/size);
        if(!tiles.has(key))tiles.set(key,{x0:x,y0:y,x1:x,y1:y,pts:[]});
        const tile=tiles.get(key);
        tile.x0=Math.min(tile.x0,x);tile.x1=Math.max(tile.x1,x);
        tile.y0=Math.min(tile.y0,y);tile.y1=Math.max(tile.y1,y);
        tile.pts.push([x,y,s.edge.i]);samples++;
      }
    }
    for(const selected of [false,true]){
      view.selected=selected?{sections}:null;
      let misses=0;
      const errors=[];
      for(const {x0,y0,x1,y1,pts} of tiles.values()){
        const x=x0-7,y=y0-7,w=canvas.width=x1-x+8,h=canvas.height=y1-y+8;
        ctx.setTransform(k,0,0,k,-x,-y);
        view.drawTracks(ctx,k);
        const pixels=ctx.getImageData(0,0,w,h).data;
        for(const [u,v,id] of pts){
          const a=((v-y)*w+u-x)*4,r=pixels[a],g=pixels[a+1],b=pixels[a+2],alpha=pixels[a+3];
          // Allow antialiasing, but reject an empty centreline, white casing
          // or a selected route painted only in the ordinary line colour.
          if(alpha>=170&&(selected?r>220&&g>125&&b<115:r<177&&g<177&&b>70))continue;
          misses++;
          if(errors.length<4)errors.push({id,u,v,rgba:[r,g,b,alpha]});
        }
      }
      checks.push({k,selected,samples,misses,errors});
    }
  }
  return {edges:sections.length,active:live.size,checks};
}

// Read the foreground arrow and background rail independently in CSS pixels.
// This includes the translation of the cached map canvas and its overscan.
function probeZ(){
  const view=window.geoTest;
  const {p,box:[x0,y0,x1,y1]}=view.hits.find(h=>h.p?.tr.codes.includes("Z218"));
  const x=(x0+x1)/2,y=(y0+y1)/2;
  function read(canvas,u,v){
    const rect=canvas.getBoundingClientRect();
    return [...canvas.getContext("2d").getImageData(Math.floor((u-rect.left)*canvas.width/rect.width),Math.floor((v-rect.top)*canvas.height/rect.height),1,1).data];
  }
  const rect=view.canvas.getBoundingClientRect(),u=rect.left+x,v=rect.top+y;
  return {id:p.s.edge.i,color:p.s.edge.ink,train:read(view.canvas,u,v),line:read(view.background,u,v)};
}

function mapColors(){
  const canvas=document.querySelector("#geographic canvas");
  const panel=document.querySelector("#traffic").getBoundingClientRect(),bg=canvas.getBoundingClientRect();
  const sx=canvas.width/bg.width,sy=canvas.height/bg.height;
  const rgba=canvas.getContext("2d").getImageData((panel.x-bg.x)*sx,(panel.y-bg.y)*sy,panel.width*sx,panel.height*sy).data;
  let main=0,side=0,routes=0;
  const ink=new Set(window.GEO.edges.map(e=>parseInt(trackInk(e.line).slice(1),16)));
  for(let j=0;j<rgba.length;j+=4){
    const rgb=rgba[j]*65536+rgba[j+1]*256+rgba[j+2];
    if(rgb===0x919cae)main++;
    if(rgb===0xa2adba)side++;
    if(ink.has(rgb))routes++;
  }
  return {main,side,routes};
}

(async()=>{
  const channel=process.argv[2]||"chrome";
  await withBrowser({channel,headless:true},async browser=>{
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    const refresh=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const click=selector=>page.locator(selector).click();
    const search=async name=>{
      await page.fill("#search",name);await page.keyboard.press("Enter");await refresh();
    };
    await page.goto(index);
    await page.click("#dataButton");
    await page.setInputFiles("#importFile",path.resolve(__dirname,"../open-data/2026-12-27/replay.json"));
    await page.waitForSelector("#feedResult.success");
    for(const day of ["2026-11-22","2026-12-25","2026-12-27","2027-01-01"]){
      await page.goto(index+"?date="+day+"&time=10731"+(day==="2026-12-27"?"&version=local":""));
      await page.locator("#geographic canvas").waitFor({state:"visible"});
      assert.equal(await page.evaluate(()=>window.RAIL.date),day);
      const {edges,active,checks}=await page.evaluate(pixelCheck,[.5,1,3,12,35]);
      assert(edges===133&&active>=106,day+" missing paths");
      for(const check of checks)assert.equal(check.misses,0,day+" "+JSON.stringify(check));
      console.log(day,{edges,active,samples:checks.reduce((n,c)=>n+c.samples,0)});
    }

    // Capture the live map instance on its next redraw. All rendering and
    // hit testing stay in the application, including the actual CSS layout.
    await page.evaluate(()=>{
      const draw=GeoScene.prototype.drawMap;
      GeoScene.prototype.drawMap=function(...args){
        if(this.el.id==="geographic")window.geoTest=this;
        return draw.apply(this,args);
      };
    });
    // At 02:58:51 this train is on a through alignment several hundred
    // metres from the stopping route between Wuhan East and Wuchang.
    await search("Z218");
    const selected=await page.evaluate(probeZ);
    assert.equal(selected.id,85);
    assert(selected.train[3]>190&&selected.line[0]>220&&selected.line[2]<115,JSON.stringify(selected));
    await click("#return");await refresh();
    const ordinary=await page.evaluate(probeZ);
    assert.equal(ordinary.id,selected.id);
    const ink=ordinary.color.match(/[0-9a-f]{2}/gi).map(hex=>parseInt(hex,16));
    assert(ordinary.train[3]>190&&ink.every((n,i)=>Math.abs(ordinary.line[i]-n)<20),JSON.stringify(ordinary));
    await click("#layers");
    const tracks=page.locator("[data-opt=tracks]");
    assert(await tracks.isChecked());
    await tracks.uncheck();await refresh();
    assert.deepEqual((await page.evaluate(probeZ)).line,ordinary.line,"hiding the underlay hid a through track");
    await tracks.check();await click("#layers");
    await search("汉口");
    for(let i=0;i<11;i++)await click("#plus");
    await click("#layers");
    const initial=await page.evaluate(mapColors);
    await tracks.uncheck();await refresh();
    const hidden=await page.evaluate(mapColors);
    await tracks.check();await refresh();
    const restored=await page.evaluate(mapColors);
    for(const visible of [initial,restored]){
      assert(visible.main>10&&visible.side>100&&visible.routes>100,JSON.stringify(visible));
    }
    assert(hidden.main===0&&hidden.side===0&&hidden.routes>100,JSON.stringify(hidden));
    await click("#layers");
    for(const [width,height] of [[1440,900],[390,820],[320,568],[820,390],[560,280]]){
      await page.setViewportSize({width,height});await refresh();
      await click("#network");await refresh();
      const clipped=await page.evaluate(()=>{
        const {routes,k,left,top,w,h}=window.geoTest;
        return routes.filter(e=>e.pts.some(([x,y])=>
          x*k+left<0||x*k+left>w||y*k+top<0||y*k+top>h)).map(e=>e.i);
      });
      assert.deepEqual(clipped,[],width+"×"+height+" network clipping");
    }
    assert.deepEqual(errors,[]);
    console.log(channel,"PASS train alignment and layer toggle",{initial,hidden,restored});
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
