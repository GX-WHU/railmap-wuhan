"use strict";
// node tests/stock-ui.cjs chrome
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),{pathToFileURL}=require("node:url");
const {withBrowser}=require(fs.existsSync(path.join(__dirname,"with-browser.cjs"))?"./with-browser.cjs":"./browser.cjs");
const date="2026-11-22";
const url=pathToFileURL(path.resolve(__dirname,"../index.html")).href+"?date="+date+"&play=0";

withBrowser({channel:process.argv[2]||"chrome",headless:true},async browser=>{
  const p=await browser.newPage({viewport:{width:1366,height:884},offline:true});
  p.setDefaultTimeout(7500);
  const errors=[];
  await p.addInitScript(()=>{
    const draw=CanvasRenderingContext2D.prototype.fillText;
    window.yardLabels=new Set();
    CanvasRenderingContext2D.prototype.fillText=function(label,...args){
      if(this.canvas.id==="yardMotion")window.yardLabels.add(String(label));
      return draw.call(this,label,...args);
    };
  });
  p.on("pageerror",e=>errors.push(e.stack));
  p.on("console",m=>{if(m.type()==="error")errors.push(m.text());});
  p.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
  const click=sel=>p.locator(sel).click();
  const text=sel=>p.locator(sel).textContent();
  const value=sel=>p.locator(sel).inputValue();
  const paint=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))));
  async function open(){
    await p.goto(url);
    await p.locator("#failure").waitFor({state:"hidden"});
    assert.equal(await value("#scheduleDate"),date);
    if(!await p.locator("#side").isVisible())await click("#panel");
    await click("#stockList");
    assert((await text("#dialog .stockRoute")).includes(date));
  }
  await open();
  const region=await p.evaluate(()=>STOCK_DATA.region);
  assert(["wuhan","fujian"].includes(region));
  const wh=region==="wuhan";
  // Both examples have 16 cars. Only the first has two intermediate driving cabs.
  const coupled=wh?
    {code:"G3345",units:["CRH380A2860","CRH380A2877"],station:"武汉",face:"15",time:33660}:
    {code:"G1630",units:["CRH380A2788","CRH380A2890"],station:"福州南",face:"2",time:23880};
  const single=wh?
    {code:"G1020",units:["CRH380AL2586"],station:"武汉",face:"4",time:31500}:
    {code:"D6275",units:["CRH380AL2544"],station:"福州南",face:"6",time:26100};
  const index=await p.evaluate(()=>{
    const rail=RAIL;
    return rail.trains.map(tr=>{
      const m=Stock.get(tr);
      return {name:tr.name,range:!m.length&&tr.stops.some(s=>s[3]),dated:m.dated,known:m.known,coupled:m.coupled,
        long:!m.conventional&&!m.coupled&&m.cars.length>=16};
    });
  });
  for(const f of ["all","actual","ref","unknown","coupled","long","range"]){
    await p.selectOption("#stockFilter",f);
    const expected=index.map((v,i)=>[v,i]).filter(([v])=>({
      all:true,range:v.range,actual:v.dated,ref:v.known&&!v.dated,unknown:!v.known,coupled:v.coupled,long:v.long
    })[f]).map(([,i])=>i);
    const rows=await p.locator("#stockRows [data-stock]").evaluateAll(nodes=>nodes.map(n=>+n.dataset.stock));
    assert.deepEqual(rows,expected,f+" filter");
    assert((await text("#stockCount")).includes(" "+rows.length+" 趟"));
  }

  async function selectTrain(test){
    const twin=test.units.length===2;
    await p.selectOption("#stockFilter",twin?"long":"coupled");
    await p.fill("#stockFind",test.units[0]);
    assert.equal(await p.locator("#stockRows [data-stock]").count(),0);
    await p.selectOption("#stockFilter",twin?"coupled":"long");
    const row=p.locator("#stockRows [data-stock]").filter({hasText:test.code});
    assert.equal(await row.count(),1,test.code);
    assert.equal(await row.locator("small").textContent(),"当日记录");
    assert.match(await row.locator("strong").textContent(),twin?/8\+8.*重联/:/16辆/);
    const id=Number(await row.getAttribute("data-stock"));
    const m=await p.evaluate(i=>{
      const rail=RAIL;
      const tr=rail.trains[i],m=Stock.get(tr);
      return {
        raw:STOCK_DATA.dates[RAIL.date][tr.id].units,units:m.units,model:m.model,length:m.length,
        groups:m.groups,cars:m.cars.map(c=>[c.start,c.len]),cabs:m.cars.filter(c=>c.cab).length,
        inner:m.cars.filter(c=>c.inner).length,dated:m.dated,coupled:m.coupled
      };
    },id);
    assert.deepEqual(m.raw,test.units);
    assert.deepEqual(m.units,m.raw);
    assert(m.dated);
    assert.equal(m.coupled,twin);
    assert.equal(m.model,twin?"CRH380A":"CRH380AL");
    assert.equal(m.length,twin?406:403);
    assert.deepEqual(m.groups,twin?[8,8]:[16]);
    assert.equal(m.cars.length,16);
    assert.equal(m.cabs,twin?4:2);
    assert.equal(m.inner,twin?2:0);
    let metres=0;
    for(const [start,len] of m.cars){assert.equal(start,metres);assert(len>20&&len<30);metres+=len;}
    assert(Math.abs(metres-m.length)<.01);
    await row.click();
    await card(test);
  }

  async function card(test){
    const twin=test.units.length===2;
    const m=twin?"CRH380A":"CRH380AL",length=twin?406:403;
    assert((await text("#dialog h2")).includes(test.code));
    assert.equal(await text("#dialog .stockInfo header strong"),m);
    assert.equal(await text("#dialog .stockInfo header small"),"当日记录");
    assert.equal(await p.locator("#dialog .stockInfo").getAttribute("data-coupled"),String(twin));
    assert((await text("#dialog .stockInfo")).includes(length+" 米"));
    if(twin)assert.match(await text("#dialog .stockInfo"),/8\+8\s*辆重联/);
    for(const unit of test.units)assert((await text("#dialog .stockUnits")).includes(unit));
    assert.equal(await p.locator("#dialog .stockLinks a[href^='https://']").count(),2);
    const art=await p.locator("#dialog canvas.consist").evaluate(canvas=>{
      const g=canvas.getContext("2d");
      // The coupler mark extends below the train, between the two inner cabs.
      const pixels=g.getImageData(0,120,canvas.width,4).data;
      return {title:canvas.getAttribute("aria-label"),height:canvas.height,width:canvas.width,
        coupled:pixels.some((v,i)=>i%4===0&&v>145&&v>pixels[i+2]*1.8&&pixels[i+3]>100)};
    });
    assert(art.title.includes(m)&&art.width>600&&art.height>120);
    assert.equal(art.coupled,twin,"drawn join");
  }

  async function locate(test){
    const valueAt=await p.locator("#stockStation").evaluate((el,n)=>
      Array.from(el.options).find(o=>o.textContent.startsWith(n+" ·"))?.value,test.station);
    assert.notEqual(valueAt,undefined,test.station);
    await p.selectOption("#stockStation",valueAt);
    const place=await p.evaluate(({station,face,units,code})=>{
      const length=units.length===2?406:403;
      const stock=Stock.get(RAIL.trains.find(t=>t.name.split("/").includes(code)));
      const forward=StockStop.place(station,face,1,length,null,stock),reverse=StockStop.place(station,face,-1,length,null,stock);
      const display=document.querySelector(".stockPlacement");
      const shown=display.dataset.direction==="1"?forward:reverse;
      return {metres:forward.platformM,head:forward.headM,tail:forward.tailM,align:shown.method,
        left:shown.leftM,right:shown.rightM,method:display.dataset.method,
        reverseHead:reverse.headM,reverseTail:reverse.tailM};
    },test);
    assert(Math.abs(place.head+place.reverseHead-place.metres)<1e-7);
    assert(Math.abs(place.tail+place.reverseTail-place.metres)<1e-7);
    assert.equal(place.align,place.method);
    assert(Math.abs(place.head-place.tail-(test.units.length===2?406:403))<1e-7);
    const detail=await text(".stockPlacement");
    assert(detail.includes(test.station+" · "+test.face+" 台"));
    assert(detail.includes(place.metres+" 米"));
    assert(detail.includes("图左余约 "+Number(place.left.toFixed(1))+" 米"),detail);
    assert(detail.includes("图右余约 "+Number(place.right.toFixed(1))+" 米"),detail);
    if(place.method==="shared")assert(detail.includes("共标估算")&&detail.includes("15 米"));
    await p.evaluate(()=>window.yardLabels.clear());
    await click("#stockYard");
    await p.locator("#yardMotion").waitFor();await paint();
    const labels=await p.evaluate(code=>[...window.yardLabels].filter(s=>s.includes(code)),test.code);
    assert(labels.length,"Missing label for "+test.code);
    for(const label of labels)assert.doesNotMatch(label,/\d+\s*\+\s*\d+|×2|重联/);
    assert.equal(await value("#yardStation"),test.station);
    assert.equal(+await value("#scrub"),test.time);
  }

  async function inspectPlatform(test){
    const hit=await p.evaluate(({code})=>{
      const chart=document.querySelector("#yardChart"),motion=document.querySelector("#yardMotion");
      const canvas=document.querySelector("#yardCanvas");
      const bounds=motion.getBoundingClientRect(),viewport=chart.getBoundingClientRect();
      const x=Math.round(bounds.left+bounds.width*.53);
      const top=Math.ceil(Math.max(viewport.top,bounds.top)),bottom=viewport.bottom;
      for(let y=top;y<bottom;y+=3){
        canvas.dispatchEvent(new MouseEvent("mousemove",{clientX:x,clientY:y}));
        if(canvas.title.includes(code))return {x,y:Math.min(y+4,bottom-1)};
      }
      return null;
    },test);
    assert(hit,test.station+" "+test.face+" 台应可见 "+test.code);
    await p.mouse.move(hit.x,hit.y);
    const title=await p.locator("#yardCanvas").getAttribute("title");
    assert(title?.includes(test.code),test.code+" hover: "+title);
    assert(title.includes(test.units.length===2?"8+8":"16 辆"));
    await p.mouse.click(hit.x,hit.y);
    await card(test);
    assert((await text("#dialog .yardDetail")).includes(test.face+" 台"));
  }

  const code=wh?"G3306":"G1644";
  await p.fill("#stockFind",code);
  await p.locator("#stockRows [data-stock]").filter({hasText:code}).first().click();
  const summary=await text("#stockCard");
  assert(summary.includes("预计停靠")&&summary.includes("仅表示估计范围"));
  assert.equal(await p.locator(".stockPlacement").getAttribute("data-method"),"range");
  assert(!summary.includes("图左余")&&!summary.includes("车组号"));
  assert(await p.locator("canvas.consist").isVisible());
  await click("#stockYard");
  const hit=await p.evaluate(code=>{
    const canvas=document.querySelector("#yardCanvas"),r=canvas.getBoundingClientRect();
    for(const fraction of [.55,.45,.65,.35]){
      const x=r.left+r.width*fraction;
      for(let y=r.top+10;y<r.bottom;y+=3){
        canvas.dispatchEvent(new MouseEvent("mousemove",{clientX:x,clientY:y}));
        if(canvas.title.includes(code)&&canvas.title.includes("预计位置"))return {x,y:y+3};
      }
    }
  },code);
  assert(hit,"estimated stop must be visible and clickable");
  await p.mouse.click(hit.x,hit.y);
  assert((await text("#dialog .stockPlacement")).includes("预计停靠"));
  await click("#closeDialog");
  await open();
  await selectTrain(coupled);
  await click("#stockBack");
  assert.equal(await value("#stockFind"),coupled.units[0]);
  assert.equal(await value("#stockFilter"),"coupled");
  await p.fill("#stockFind",coupled.code.toLowerCase());
  await p.locator("#stockRows [data-stock]").filter({hasText:coupled.code}).first().click();
  await locate(coupled);
  await inspectPlatform(coupled);
  await click("#yardTrain");
  await p.locator("#stockDetails").waitFor();
  assert.match(await text("#stockDetails"),/8\+8.*重联/);
  await click("#stockDetails");await card(coupled);
  await click("#stockMap");
  await click("#return");
  await click("#stockList");
  await selectTrain(single);await locate(single);
  await inspectPlatform(single);
  await click("#closeDialog");await click("#yardList");
  await p.fill("#yardFind",single.code);
  await p.locator("#roster [data-call]").filter({hasText:single.code}).first().click();
  await card(single);
  await click("#yardTrain");
  assert.match(await text("#stockDetails"),/16辆/);
  await click("#stockDetails");await card(single);await click("#closeDialog");

  await p.setViewportSize({width:320,height:620});
  await open();
  await selectTrain(coupled);
  assert(await p.locator("#dialog").evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  await locate(coupled);await inspectPlatform(coupled);
  await click("#yardTrain");await click("#stockDetails");await card(coupled);
  assert(await p.locator("#dialog").evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  assert.deepEqual(errors,[]);
  console.log(region,"PASS:",date,index.length,"trains,",coupled.code,"8+8,",single.code,"single 16, details and platform hit tests, desktop and mobile");
}).catch(e=>{console.error(e);process.exitCode=1;});
