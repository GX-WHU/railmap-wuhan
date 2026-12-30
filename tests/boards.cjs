// Exercise the offline multi-station page against the same day's unfiltered event lists.
"use strict";
const {withBrowser}=require("./browser.cjs");
const path=require("node:path"),{pathToFileURL}=require("node:url"),assert=require("node:assert/strict");
const {Railway,hhmm,hms}=require("../web/engine.js");
global.window={};require("../web/data.js");
const rail=new Railway(window.RAIL);
const main=["武汉","汉口","武昌","武汉东"],custom=["汉口","武昌","武汉东","天河机场"];
const index=pathToFileURL(path.resolve(__dirname,"../index.html")).href;
const channel=process.argv[2]||"chrome";
(async()=>{
  await withBrowser({channel,headless:true},async browser=>{
    const page=await browser.newPage({viewport:{width:1600,height:960}});
    page.setDefaultTimeout(5000);
    const errors=[],urls=[];
    page.on("pageerror",e=>errors.push(e.stack||e.message));
    page.on("console",e=>{if(e.type()==="error")errors.push(e.text());});
    page.on("request",r=>{if(/^https?:/.test(r.url()))urls.push(r.url());});
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const click=async selector=>{await page.locator(selector).click();await settle();};
    const seek=async t=>{
      await page.locator("#scrub").evaluate((el,t)=>{el.value=t;el.dispatchEvent(new Event("input"));},t);
      await settle();
      assert.equal(await page.textContent("#clock time"),hms(t));
    };
    const card=n=>'#boardGrid [data-board="'+n+'"]';
    const pick=async names=>{
      await click("#editBoards");
      const options=page.locator("input[data-pick]");
      assert.equal(await options.count(),19);
      await options.evaluateAll((list,names)=>{
        for(const el of list)if(el.checked!==names.includes(el.dataset.pick))el.click();
      },names);
      await click("#saveBoards");
    };
    const namesAre=async names=>{
      const cards=await page.locator("#boardGrid [data-board]").evaluateAll(list=>list.map(el=>el.dataset.board));
      assert.deepEqual(cards.sort(),[...names].sort());
    };
    let checked=0,counts=0;
    const verify=async (names,t,filter="all")=>{
      await namesAre(names);
      const snapshot=await page.locator("#boardGrid [data-board]").evaluateAll(cards=>cards.map(card=>({
        n:card.dataset.board,dwell:card.querySelector(".dwells").textContent,
        rows:[...card.querySelectorAll("[data-event]")].map(el=>[
          Number(el.dataset.event),el.textContent,el.querySelector(".tag").textContent,el.classList.contains("upcoming")
        ])
      })));
      for(const {n,dwell,rows} of snapshot){
        const st=rail.byStation[n],events=st[filter];
        // Dwell is independent of list filters. A terminal appears at its exact arrival instant.
        const expectedCount=st.calls.filter(({a,b})=>a!=null&&a<=t&&(b==null?t===a:t<b)).length;
        assert.equal(dwell,"在站 "+expectedCount,n+" "+hms(t)+" station count");
        counts++;
        const next=events.findIndex(e=>e.t>=t);
        if(next>=0)assert(rows.some(([i])=>i===next),n+" next event missing "+filter+" "+hms(t));
        let prev=-1;
        for(const [i,label,tag,upcoming] of rows){
          assert(i>prev&&i<events.length,n+" invalid event index "+i);
          const expected=events[i];
          assert(label.includes(hhmm(expected.t))&&label.includes(expected.code),n+" "+filter+" row "+i+" "+label);
          assert.equal(tag,expected.kind==="arr"?"到":"发");
          assert.equal(upcoming,expected.t===events[next]?.t,n+" "+hms(t)+" next row "+i);
          prev=i;checked++;
        }
      }
    };
    await page.goto(index);
    await seek(40800);
    await click("#multi");
    await page.waitForURL(index+"#boards");
    assert(await page.isVisible("#boardsPage"));
    assert.equal(await page.textContent("#clock time"),"11:20:00");
    await verify(main,40800);
    const mini=page.locator(card("汉口")+" canvas").first();
    await mini.waitFor({state:"visible"});
    await click("#boardMaps");assert(await mini.isHidden());
    await click("#boardMaps");await mini.waitFor({state:"visible"});
    await page.locator(card("武汉")+" .bScroll").evaluate(el=>{
      el.dispatchEvent(new WheelEvent("wheel"));el.scrollTop=0;
    });
    await settle();
    assert(await page.isVisible(card("武汉")+" .bLocate.manual"));
    assert.equal(await page.locator("#boardGrid .bLocate.manual").count(),1);
    await click("#boardsNow");await verify(main,40800);

    // Event boundaries, duplicate station visits, and direction-specific train numbers.
    for(const t of [0,32940,34380,34740,37620,39420,69180,69540,72480,86399]){
      await seek(t);await verify(main,t);
    }
    await seek(86390);await click("#play");
    await page.waitForFunction(()=>document.querySelector("#clock time").textContent.startsWith("00:"));
    await click("#play");
    const afterMidnight=Number(await page.inputValue("#scrub"));
    assert(afterMidnight<3600);
    await verify(main,afterMidnight);
    await seek(40800);
    await pick(custom);await verify(custom,40800);
    for(const filter of ["arr","dep","all"]){
      await click('[data-filter="'+filter+'"]');
      for(const t of [41160,41280,40800]){await seek(t);await verify(custom,t,filter);}
    }
    const arrival=rail.byStation.天河机场.all.findIndex(e=>e.t===41160&&e.code==="K5279"&&e.kind==="arr");
    assert(arrival>=0);
    await click(card("天河机场")+' [data-event="'+arrival+'"]');
    await page.waitForURL(index);
    await page.locator("#detail h2").waitFor({state:"visible"});
    assert.equal(await page.textContent("#detail h2"),"K5278/K5279");
    assert.match(await page.textContent("#goto"),/11:26/);
    await click("#multi");await page.waitForURL(index+"#boards");
    await page.reload();
    await seek(41160);await click("#boardsNow");await verify(custom,41160);
    await pick(rail.stations);
    await verify(rail.stations,41160);
    assert.equal(await page.locator(card("后湖")+" [data-event]").count(),0);
    assert.match(await page.textContent(card("后湖")),/待核|未匹配|暂无|未核/);
    await click("#editBoards");
    await page.locator("input[data-pick]:checked").evaluateAll(nodes=>nodes.forEach(el=>el.click()));
    assert(await page.isDisabled("#saveBoards"),"empty selection must not be saved");
    await page.keyboard.press("Escape");await settle();
    await namesAre(rail.stations);
    await click("#editBoards");await click('[data-group="ring"]');await click("#saveBoards");
    await seek(69180);await verify(["汉口","武昌","武汉东"],69180);
    await seek(41160);
    await pick(["武昌"]);await verify(["武昌"],41160);
    await pick(main);
    for(const width of [320,390,768,1280,1440]){
      await page.setViewportSize({width,height:820});await settle();
      const dimensions=await page.evaluate(()=>["body","#boardsPage","#boardGrid"].map(selector=>{
        const el=document.querySelector(selector);
        return [selector,el.scrollWidth,el.clientWidth];
      }));
      for(const [sel,scroll,client] of dimensions)assert(scroll<=client+1,sel+" overflow at "+width+"px");
      await click("#boardsNow");
      await namesAre(main);
    }
    await click("#multi");await page.waitForURL(index);
    assert(await page.isVisible("#map"));
    assert.deepEqual(errors,[]);assert.deepEqual(urls,[]);
    console.log(channel,"PASS multi-station screen",checked,"event rows",counts,"station counts");
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
