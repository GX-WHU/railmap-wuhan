"use strict";
const assert=require("node:assert/strict");
const path=require("node:path"),{pathToFileURL}=require("node:url");
const {withBrowser}=require("./browser.cjs");

(async()=>{
  const channel=process.argv[2]||"chrome";
  await withBrowser({channel,headless:true},async browser=>{
    const p=await browser.newPage({viewport:{width:1600,height:960}});
    p.setDefaultTimeout(4000);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.on("console",e=>{if(e.type()==="error")errors.push(e.text());});
    p.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    const settle=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const click=async selector=>{await p.locator(selector).first().click();await settle();};
    const seek=async t=>{
      await p.locator("#scrub").evaluate((el,value)=>{
        el.value=value;el.dispatchEvent(new Event("input"));
      },t);
      await settle();
    };
    const wuhan=p.locator('[data-board="武汉"] .bYardGrid');
    const picture=()=>wuhan.locator("canvas").evaluate(canvas=>canvas.toDataURL());
    await p.goto(pathToFileURL(path.resolve(__dirname,"../index.html")).href+"#boards");
    await seek(56090);
    await click("#boardYards");
    assert.equal(await p.locator(".bYardGrid canvas:visible").count(),4);
    const first=await picture();
    await seek(56124);
    assert(first!==await picture(),"A train approaching its platform should move before its scheduled arrival");
    await seek(56090);
    assert(first===await picture(),"A seek must exactly restore the frame");
    await click("#theme");
    assert(first!==await picture(),"Station drawings should follow the theme while paused");
    await click("#theme");
    await click("#play");
    await p.waitForFunction(()=>Number(document.getElementById("scrub").value)>56103);
    await click("#play");
    const frozen=await picture();
    assert(first!==frozen,"Playback should advance the drawing");
    await settle();
    assert(frozen===await picture(),"A paused clock must freeze the drawing");
    await seek(56160);
    await click("#boardCells");
    assert(await wuhan.locator("canvas").isHidden());
    assert.equal(await wuhan.locator("span:visible").count(),20);
    assert.match(await wuhan.innerText(),/G308/);
    await p.reload();
    await seek(56160);
    assert.equal(await p.getAttribute("#boardCells","aria-pressed"),"true");
    await click("#boardYards");
    await p.reload();
    await seek(56090);
    assert.equal(await p.getAttribute("#boardYards","aria-pressed"),"true");
    assert(first===await picture(),"Reopening the board must preserve station animation");
    await click("#editBoards");await click('[data-group="all"]');await click("#saveBoards");
    for(const width of [320,390,768,960,1280,1600]){
      await p.setViewportSize({width,height:840});await settle();
      for(const selector of ["#boardsPage",".multiBar","#boardGrid"]){
        const overflow=await p.locator(selector).evaluate(el=>el.scrollWidth-el.clientWidth);
        assert(overflow<=1,selector+" overflows at width "+width);
      }
    }
    const grid=p.locator("#boardGrid");
    await grid.evaluate(el=>el.scrollTop=el.scrollHeight);
    await settle();
    const last=p.locator(".bYardGrid canvas").last();
    await last.evaluate(canvas=>{
      if(canvas.height<=150||canvas.width<250)throw Error("Scrolled station did not render");
    });
    await last.click();
    await p.waitForSelector("#yardPage");
    assert.deepEqual(errors,[]);
    console.log(channel,"PASS multi-station animation, seek, pause, theme, grid toggle, scrolling and narrow viewports");
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
