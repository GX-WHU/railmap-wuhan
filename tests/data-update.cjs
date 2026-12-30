"use strict";
const {withBrowser}=require("./browser.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const mirror=process.argv.includes("--mirror");
const url=mirror?"https://wuhan.test/index.html":pathToFileURL(path.resolve(__dirname,"../index.html")).href;
const channel=process.argv[2]||"chrome",live=process.argv.includes("--live");
const bundle=process.argv.includes("--sample");
const failure="#feedResult.error",success="#feedResult.success";

(async()=>{
  await withBrowser({channel},async browser=>{
    const context=await browser.newContext({acceptDownloads:true});
    if(mirror)await context.route("https://wuhan.test/**",route=>{
      const pathname=new URL(route.request().url()).pathname;
      if(!/^\/(index\.html|web\/[\w.-]+)$/.test(pathname))return route.fulfill({status:404});
      return route.fulfill({path:path.resolve(__dirname,"..","."+pathname)});
    });
    const errors=[];
    context.on("page",page=>page.on("pageerror",e=>errors.push(e.message)));
    const load=async(suffix="")=>{
      const p=await context.newPage();
      p.setDefaultTimeout(9000);
      await p.goto(url+suffix);
      await p.waitForSelector("#failure",{state:"hidden"});
      await p.waitForSelector("#scheduleDate option",{state:"attached"});
      return p;
    };
    const download=async(p,kind)=>{
      const [r]=await Promise.all([p.waitForEvent("download"),p.click('[data-save="'+kind+'"]')]);
      return fs.readFileSync(await r.path());
    };
    let page=await load();
    const today=await page.evaluate(()=>LocalReplays.day());
    await page.click("#dataButton");
    assert.equal(await page.inputValue("#feedDay"),today);
    await page.click("#useReplay");
    assert.equal(await page.inputValue("#feedDay"),"2027-01-01");
    const saved=await download(page,"json");
    assert.equal(JSON.parse(saved).rail.trains.length,1077);
    await page.setInputFiles("#importFile",{name:"bad.json",mimeType:"application/json",buffer:Buffer.from("{}")});
    await page.waitForSelector(failure);
    assert.deepEqual(await page.evaluate(()=>LocalReplays.list()),[]);
    await page.setInputFiles("#importFile",{name:"backup.json",mimeType:"application/json",buffer:saved});
    await page.waitForSelector(success);
    await page.click("#openFeed");
    await page.waitForURL(/version=local/);
    await page.waitForSelector("#failure",{state:"hidden"});
    assert.equal(await page.inputValue("#scheduleDate"),"2027-01-01@local");
    assert.equal(await page.textContent("#total"),"1,054");
    await page.selectOption("#scheduleDate","2027-01-01");
    await page.waitForURL(u=>!u.searchParams.has("version"));
    await page.waitForSelector("#failure",{state:"hidden"});
    assert.equal(await page.inputValue("#scheduleDate"),"2027-01-01");
    const before=await page.evaluate(()=>LocalReplays.list());
    await page.click("#dataButton");
    await page.route("https://**/*",r=>r.abort());
    await page.click("#fetchSchedule");await page.waitForSelector(failure);
    assert.deepEqual(await page.evaluate(()=>LocalReplays.list()),before);
    await page.unrouteAll();
    await page.evaluate(()=>{
      window.pendingFetch=0;
      window.fetch=(url,{signal})=>new Promise((res,rej)=>{
        pendingFetch++;
        signal.addEventListener("abort",()=>{pendingFetch--;rej(signal.reason);},{once:true});
      });
    });
    await page.click("#fetchSchedule");
    await page.waitForFunction(()=>pendingFetch>0);
    await page.click("#fetchSchedule");
    await page.waitForFunction(()=>pendingFetch===0);
    await page.waitForFunction(()=>!document.querySelector("#feedDay").disabled);
    await page.click("#fetchSchedule");
    await page.waitForFunction(()=>pendingFetch>0);
    await page.close();
    page=await load();
    assert.deepEqual(await page.evaluate(()=>LocalReplays.list()),before);
    assert.equal(await page.evaluate(()=>navigator.serviceWorker?.controller??null),null);
    await page.close();
    if(live){
      page=await load();
      // Exercise native file handles in a disposable browser profile. No OS picker in headless mode.
      const folder=await page.evaluate(async()=>{
        try{
          const d=await navigator.storage.getDirectory();
          window.showDirectoryPicker=async()=>d;
          return true;
        }catch{return false;}
      });
      if(mirror)assert(folder,"Temporary directory handle unavailable");
      await page.click("#dataButton");
      if(folder){await page.click("#folderPick");await page.waitForSelector("#folderForget");}
      await page.click("#fetchSchedule");
      await page.waitForSelector(success+","+failure,{timeout:95000});
      const result=await page.textContent("#feedState");
      console.log(result);
      assert(await page.isVisible(success),result);
      const info=(await page.evaluate(()=>LocalReplays.list())).find(t=>t.date===today);
      assert(info.trips>700&&info.calls>900);
      if(folder){
        const mirrors=await page.evaluate(async()=>{
          const d=await navigator.storage.getDirectory(),counts=[];
          for await(const h of d.values())counts.push(JSON.parse(await (await h.getFile()).text()).rail.trains.length);
          return counts;
        });
        assert.deepEqual(mirrors,[info.trips+info.through]);
        console.log("File handle mirror OK");
      }
      await page.click("#openFeed");
      await page.waitForURL(/version=local/);
      await page.waitForSelector("#failure",{state:"hidden"});
      const uri=page.url().slice(url.length);
      assert.equal(await page.inputValue("#scheduleDate"),today+"@local");
      await page.close();
      await context.setOffline(true);
      page=await load(uri);
      assert.equal(await page.inputValue("#scheduleDate"),today+"@local");
      await page.click("#platforms");
      await page.selectOption("#yardStation","汉口");await page.click("#yardInfo");
      await page.waitForSelector("#localCSV");
      await page.click("#closeDialog");
      await page.click("#dataButton");
      for(const [kind,file] of [["json","replay.json"],["gtfs","gtfs.zip"],["geo","network.geojson"],["csv","platforms.csv"]]){
        const buf=await download(page,kind);
        if(kind==="json")assert.equal(JSON.parse(buf).rail.date,today);
        if(kind==="geo")assert.equal(JSON.parse(buf).type,"FeatureCollection");
        if(kind==="gtfs")assert.equal(buf.readUInt16LE(),0x4b50);
        if(kind==="csv")assert(buf.toString().includes(today));
        if(bundle){
          assert(!["2026-11-22","2026-12-25","2027-01-01"].includes(today),"不能改写内置日导出目录");
          const dest=path.resolve(__dirname,"../open-data",today);
          fs.mkdirSync(dest,{recursive:true});
          fs.writeFileSync(path.join(dest,file),buf);
        }
      }
      await page.close();
    }
    assert.deepEqual(errors,[]);
    console.log(channel,"PASS backup, local and pinned coexistence, failure rollback, cancellation, tab close",live?"and live update + offline reload":"");
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
