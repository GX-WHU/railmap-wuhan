"use strict";
// node tests/local-storage.cjs chrome  (or msedge)
const {withBrowser}=require("./browser.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,"..");
const index=pathToFileURL(path.join(root,"index.html")).href;
const pinned="2026-12-25",other="2026-12-27",latest="2027-01-01";
const fixture=fs.readFileSync(path.join(root,"open-data",other,"replay.json"));

withBrowser({channel:process.argv[2]||"chrome",headless:true},async browser=>{
  const context=await browser.newContext({acceptDownloads:true,offline:true});
  const errors=[];
  context.on("page",p=>p.on("pageerror",e=>errors.push(e.message)));
  const page=await context.newPage();
  page.setDefaultTimeout(9000);
  async function load(day,local=false){
    await page.goto(index+"?date="+day+"&time=36900&play=0"+(local?"&version=local":""));
    await page.waitForSelector("#scheduleDate option",{state:"attached"});
    assert.equal(await page.inputValue("#scheduleDate"),day+(local?"@local":""));
  }
  async function panel(){
    await page.click("#dataButton");
    await page.waitForFunction(()=>!document.querySelector("#localCount").textContent.includes("读取"));
  }
  async function importFile(buffer,day){
    await page.setInputFiles("#importFile",{name:day+".json",mimeType:"application/json",buffer});
    await page.waitForFunction(d=>document.querySelector("#localDay").value===d&&
      document.querySelector("#feedResult").classList.contains("success")&&
      !document.querySelector("#deleteLocal").disabled,day);
  }
  async function confirmRemove(day,accept){
    await page.selectOption("#localDay",day);
    let dialog;
    page.once("dialog",async box=>{
      dialog={type:box.type(),text:box.message()};
      if(accept)await box.accept();else await box.dismiss();
    });
    await page.click("#deleteLocal");
    assert.equal(dialog?.type,"confirm");
    assert.ok(dialog.text.includes(day)&&dialog.text.includes("JSON")&&dialog.text.includes("内置"));
  }
  async function returned(day){
    await page.waitForURL(u=>u.searchParams.get("date")===day&&!u.searchParams.has("version"));
    await page.waitForSelector("#scheduleDate option",{state:"attached"});
    assert.equal(await page.inputValue("#scheduleDate"),day);
    assert.equal(new URL(page.url()).searchParams.get("time"),"36900");
  }
  const list=()=>page.evaluate(()=>LocalReplays.list());
  const versions=()=>page.locator("#scheduleDate option").evaluateAll(items=>items.map(o=>o.value));

  await load(pinned);
  await panel();
  assert.deepEqual(await list(),[]);
  assert.equal(await page.isVisible("#deleteLocal"),false);
  assert.deepEqual(await page.evaluate(()=>indexedDB.databases()),[],"read-only visit created a database");
  const hint=await page.textContent(".localHint");
  for(const word of ["浏览器","启动运行图.cmd","JSON","导入"])assert.ok(hint.includes(word));
  const [download]=await Promise.all([page.waitForEvent("download"),page.click('[data-save="json"]')]);
  const backup=await download.path(),original=fs.readFileSync(backup);
  await importFile(original,pinned);
  await importFile(fixture,other);
  assert.deepEqual(await versions(),["2026-11-22",pinned,pinned+"@local",other+"@local",latest]);
  const before=await list();
  await page.setViewportSize({width:320,height:700});
  assert(await page.evaluate(()=>["dataPane","dialog"].every(id=>{
    const el=document.getElementById(id);
    return el.scrollWidth<=el.clientWidth+1;
  })));
  await confirmRemove(other,false);
  assert.deepEqual(await list(),before,"cancel changed storage");
  await page.setViewportSize({width:1200,height:850});

  // Another tab replaces the selected day, keeping its timestamp deliberately.
  const writer=await context.newPage();
  await writer.goto(index);
  await writer.waitForSelector("#scheduleDate option",{state:"attached"});
  await writer.evaluate(async day=>{
    const {packet,info}=await LocalReplays.current(day);
    packet.report.marker="replacement";
    await LocalReplays.save(packet,null,info);
  },other);
  await confirmRemove(other,true);
  await page.waitForFunction(()=>document.querySelector("#localNotice").textContent.includes("未删除"));
  assert.equal(await page.evaluate(async d=>(await LocalReplays.load(d)).report.marker,other),"replacement");
  const after=await list();
  assert.equal(after[1].updated,before[1].updated);
  assert.notEqual(after[1].revision,before[1].revision);
  assert.deepEqual(after[0],before[0]);
  await writer.close();
  await page.evaluate(async d=>{
    const {info}=await LocalReplays.current(d);
    const ctrl=new AbortController();
    ctrl.abort();
    try{await LocalReplays.remove(info,ctrl.signal);}
    catch(e){if(e.name==="AbortError")return;throw e;}
    throw Error("aborted deletion committed");
  },other);
  assert.deepEqual(await list(),after);

  // Remove one unselected day. Neither the built-in timetable nor the
  // unrelated date, mirror preference and exported file may be changed.
  await page.evaluate(()=>LocalReplays.setDirectory({name:"test-only"}));
  await confirmRemove(other,true);
  await page.waitForFunction(()=>document.querySelector("#localDay").options.length===1);
  assert.deepEqual(await list(),[before[0]]);
  assert.equal(await page.evaluate(d=>LocalReplays.load(d),other),undefined);
  assert.equal(await page.isVisible("#openFeed"),false);
  assert.equal(await page.inputValue("#scheduleDate"),pinned);
  assert.deepEqual(await versions(),["2026-11-22",pinned,pinned+"@local",latest]);

  // Reproduce an original v1 index (no revision key) in this isolated profile.
  await page.evaluate(d=>new Promise((resolve,reject)=>{
    const request=indexedDB.open("wuhan-rail-v1:"+new URL(".",location.href).pathname,1);
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction("index","readwrite"),store=tx.objectStore("index");
      const read=store.get(d);
      read.onsuccess=()=>{const old=read.result;delete old.revision;store.put(old,d);};
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onabort=()=>reject(tx.error);
    };
  }),pinned);
  await load(pinned,true);
  await panel();
  await confirmRemove(pinned,true);
  await returned(pinned);
  assert.deepEqual(await list(),[]);
  assert.deepEqual(await versions(),["2026-11-22",pinned,latest]);
  assert.equal(await page.evaluate(d=>LocalReplays.load(d),pinned),undefined);
  assert.deepEqual(fs.readFileSync(backup),original);

  // A local-only date has no built-in counterpart.
  await panel();
  await importFile(fixture,other);
  await load(other,true);
  await panel();
  await confirmRemove(other,true);
  await returned(latest);
  assert.deepEqual(await list(),[]);
  assert.deepEqual(await page.evaluate(()=>LocalReplays.directory()),{name:"test-only"});
  assert.deepEqual(errors,[]);
  await context.close();
  console.log("Offline deletion, stale and cancelled operations, v1 index and built-in fallback OK");
}).catch(e=>{console.error(e);process.exitCode=1;});
