// Run on an installed Chromium browser with Playwright available to Node.js.
"use strict";
const {withBrowser}=require("./browser.cjs"),path=require("node:path"),{pathToFileURL}=require("node:url"),assert=require("node:assert/strict");
const channel=process.argv[2]||"chrome";
(async()=>{
  await withBrowser({channel,headless:true},async browser=>{
    const errors=[],network=[];
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(3500);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("console",e=>{if(e.type()==="error")errors.push(e.text());});
    page.on("request",r=>{if(r.url().startsWith("http"))network.push(r.url());});
    const wait=ms=>page.waitForTimeout(ms);
    const click=selector=>page.locator(selector).first().click();
    const see=async selector=>{await page.locator(selector).first().waitFor({state:"visible"});};
    const val=selector=>page.locator(selector).first().textContent();
    const goto=async t=>{
      await page.locator("#scrub").evaluate((el,t)=>{el.value=t;el.dispatchEvent(new Event("input"));},t);
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    };
    const search=async q=>{await page.fill("#search",q);await page.keyboard.press("Enter");await wait(60);};
    const index=pathToFileURL(path.resolve(__dirname,"../index.html")).href;
    await page.goto(index);
    await see("#rows .next");
    assert.equal(await val("#total"),"1,054");
    await goto(40800);
    assert.equal(await val("#moving"),"35");assert.equal(await val("#dwelling"),"7");
    assert.equal(await val("#clock time"),"11:20:00");
    await click("#movingList");assert.equal(await page.locator("#catalog [data-tr]").count(),35);await click("#closeDialog");
    await click("#dwellingList");assert.equal(await page.locator("#catalog [data-tr]").count(),7);await click("#closeDialog");
    await click("#allList");assert.equal(await page.locator("#catalog [data-tr]").count(),75);await click("#closeDialog");
    await click("#chooseStation");await click('[data-n="天河机场"]');
    assert.equal(await val("#stationTotal b"),"26");
    await click('[data-tab="arr"]');assert.equal(await val("#tabs .active"),"到达");
    await click('[data-tab="dep"]');assert.equal(await val("#tabs .active"),"出发");
    await click("#rows .next");await see("#detail h2");await click("#return");
    await search("后湖站");await see("#rows .empty");
    await search("K5279");assert.equal(await val("#detail h2"),"K5278/K5279");
    assert.match(await val("#where"),/金银潭.*盘龙城/);
    await goto(40080);assert.match(await val("#where"),/汉口.*停站中/);
    await goto(41160);assert.match(await val("#where"),/天河机场.*停站中/);
    await goto(41280);assert.match(await val("#where"),/K5279.*天河街/);
    await click("#goto");await wait(80);assert.equal(await val("#clock time"),"10:13:00");
    await click("#follow");await see("#stopFollow");await click("#stopFollow");await click("#return");
    await search("Y718");await goto(69180);assert.match(await val("#where"),/汉口.*停站中/);
    await goto(69540);assert.match(await val("#where"),/Y719/);
    await search("G38");await click("#goto");await wait(60);assert.equal(await val("#clock time"),"13:40:00");
    await search("G348");await click("#goto");await wait(60);assert.equal(await val("#clock time"),"11:18:00");
    await click("#return");
    await search("K4902");await click("#goto");await wait(80);assert.equal(await val("#clock time"),"02:03:00");
    await search("G1631");assert.match(await val("#detail"),/开行待核/);await click("#return");
    await search("武昌");await goto(0);
    assert.equal(await val("#rows .next time"),"00:02");
    await goto(86399);assert.equal(await page.locator("#rows .next").count(),0);
    await click("#loop");await goto(86390);await click("#play");await wait(570);
    assert.equal(await val("#clock time"),"23:59:59");
    await click("#loop");await goto(86390);await click("#play");await wait(540);
    assert.match(await val("#clock time"),/^00:00:/);
    await goto(2520);const n=Number(await val("#moving"));
    await click("#layers");await click("[data-opt=through]");await wait(60);
    assert.equal(await val("#total"),"1,077");assert(Number(await val("#moving"))>n);
    await click("[data-opt=minor]");await click("[data-opt=names]");await click("[data-opt=labels]");
    await click("[data-type=GTK]");await wait(70);assert.equal(await val("#total"),"310");
    await click("[data-type=GTK]");await click("[data-opt=minor]");await click("[data-opt=names]");await click("[data-opt=labels]");
    await click("[data-opt=through]");await click("#layers");
    await click("#clock");await page.fill("#timeinput","11:20:00");await click("#jump .filled");await wait(60);
    assert.equal(await val("#clock time"),"11:20:00");
    await click("#back");await wait(60);assert.equal(await val("#clock time"),"11:15:00");
    await click("#forward");await wait(60);assert.equal(await val("#clock time"),"11:20:00");
    await click("#speed");await click("[data-speed='144']");assert.equal(await val("#speedLabel"),"144×");
    await click("#plus");await click("#minus");await click("#reset");
    await click("#diagram");await wait(100);
    let point=await page.locator('.node[data-name="汉口"] text').boundingBox();
    await page.mouse.click(point.x+point.width/2,point.y+point.height/2);await wait(60);
    assert.equal(await val("#stationName"),"汉口站");
    await click("#real");await click("#network");await click("#reset");
    await click("#stats");assert.match(await val("#modal"),/1,220/);await click("[data-hour='7']");await wait(80);
    assert.equal(await val("#clock time"),"07:00:00");
    await click("#help");await see("#modal a");await page.keyboard.press("Escape");
    await click("#panel");assert(await page.isHidden("#side"));await click("#panel");
    for(const width of [320,390,768,1280,1440]){
      await page.setViewportSize({width,height:820});await wait(65);
      assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
      if(width===390){await click("#panel");await see("#mobileClose");await click("#mobileClose");}
    }
    await goto(40800);await click("#play");
    const m=await page.evaluate(async()=>{
      const frames=[];
      const t=performance.now();let last=t;
      while(last-t<1600){const a=await new Promise(requestAnimationFrame);frames.push(a-last);last=a;}
      return {load:Math.round(performance.getEntriesByType("navigation")[0].loadEventEnd),
        fps:Math.round(frames.length*1000/(last-t)),p95:frames.sort((a,b)=>a-b)[Math.floor(frames.length*.95)].toFixed(1),
        rows:document.querySelectorAll("#rows button").length};
    });
    assert.equal(await page.locator("body").innerText().then(t=>/NaN|undefined|Infinity/.test(t)),false);
    assert.deepEqual(network,[]);assert.deepEqual(errors,[]);
    console.log(channel,"PASS",JSON.stringify(m));
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
