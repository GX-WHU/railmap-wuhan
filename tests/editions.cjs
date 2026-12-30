"use strict";
// node tests/editions.cjs chrome  或  node tests/editions.cjs msedge
const assert=require("node:assert/strict");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {withBrowser}=require("./browser.cjs");
const channel=process.argv[2]||"chrome";
const index=pathToFileURL(path.resolve(__dirname,"../index.html")).href;
const dates=["2026-11-22","2026-12-25","2027-01-01"];
const latest=dates.at(-1);
const stationNames=["武汉东","武昌","汉口"].sort();
const mmdd=d=>d.slice(5).replace("-","月")+"日";
const timetable=d=>require("../data/"+d+"/timetable.json").trains;
const calls=(date,name)=>timetable(date).flatMap(tr=>tr.stops.filter(s=>s.in_scope&&s.station===name));
const scriptNames=d=>["data","platform-data"].map(n=>n+(d===latest?"":"-"+d)+".js");

(async()=>{
  await withBrowser({channel,headless:true},async browser=>{
    const p=await browser.newPage({viewport:{width:1440,height:920}});
    p.setDefaultTimeout(6000);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.on("console",e=>{if(e.type()==="error")errors.push(e.text());});
    p.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const click=async s=>{await p.click(s);await settle();};
    const text=s=>p.textContent(s);
    const seek=async t=>{
      await p.locator("#scrub").evaluate((el,value)=>{
        el.value=value;el.dispatchEvent(new Event("input"));
      },t);
      await settle();
      assert.equal(await p.getAttribute("#play","aria-label"),"播放");
      assert.equal(await p.inputValue("#scrub"),String(t));
    };
    const ready=async(date,hash)=>{
      await p.waitForFunction(()=>document.querySelector("#failure")?.hidden);
      await settle();
      assert.equal(new URL(p.url()).hash,hash);
      assert(await p.isVisible(hash==="#boards"?"#boardsPage":hash==="#platforms"?"#yardPage":"#mapPage"));
      assert.equal(await p.inputValue("#scheduleDate"),date);
      assert(await p.isVisible(p.viewportSize().width<=765?"#shortDay":"#day"));
      assert.equal(await text("#day"),date.replaceAll("-","."));
      assert.equal(await text("#shortDay"),date.slice(5).replace("-","."));
      assert.equal(await text("#weekday"),date===dates[0]?"周日":"周五");
      assert.equal(await text("#total"),timetable(date).length.toLocaleString("en-US"));
      // 跨日记录按行程和站序校验。旧图参考的查询日期可以和回放日期不同。
      const bundle=await p.evaluate(()=>{
        const rail=window.RAIL,platforms=window.PLATFORM_DATA;
        const trips=new Map(rail.trains.map(t=>[t.id,t]));
        const invalid=platforms.records.find(r=>{
          const tr=trips.get(r.id),s=tr?.stops[r.k];
          return !s?.[3]||s[0]!==r.station||s[1]!==r.a||s[2]!==r.b||tr.name!==r.name;
        });
        return {
          dates:[rail.date,platforms.date],invalid:invalid?.id,
          files:Array.from(document.scripts,s=>s.src.split("/").pop()).filter(f=>/^(platform-)?data(-[\d-]+)?\.js$/.test(f)),
          ids:rail.trains.filter(t=>!t.pass).map(t=>t.id).sort()
        };
      });
      assert.deepEqual(bundle.dates,[date,date]);
      assert.deepEqual(bundle.files,scriptNames(date));
      assert.equal(bundle.invalid,undefined,"站台来源与所选日期行程不一致");
      assert.deepEqual(bundle.ids,timetable(date).map(t=>t.id).sort());
      assert.deepEqual(errors,[]);
    };
    const change=async(date,hash,t)=>{
      await seek(t);
      const clock=await text("#clock time");
      await Promise.all([
        p.waitForURL(u=>u.searchParams.get("date")===date&&u.hash===hash),
        p.selectOption("#scheduleDate",date)
      ]);
      await ready(date,hash);
      assert.equal(await text("#clock time"),clock);
      assert.equal(await p.inputValue("#scrub"),String(t));
      assert.equal(await p.getAttribute("#play","aria-label"),"播放");
    };
    const replay=async()=>{
      const t=+await p.inputValue("#scrub");
      await p.click("#play");
      await p.waitForFunction(s=>+document.querySelector("#scrub").value>s,t);
      await click("#play");
      assert.equal(await p.getAttribute("#play","aria-label"),"播放");
      assert(!/NaN|undefined|Infinity/.test(await p.locator("body").innerText()));
    };
    const search=async code=>{
      await p.fill("#search",code);
      await p.keyboard.press("Enter");
      await p.waitForSelector("#detail h2");
    };
    await p.goto(index);
    await ready(latest,"");
    assert.deepEqual(await p.locator("#scheduleDate option").evaluateAll(os=>os.map(o=>o.value)),dates);
    await click("#chooseStation");await click('[data-n="武昌"]');
    for(const date of dates){
      await change(date,"",33153);
      assert.equal(await text("#stationName"),"武昌站");
      assert.equal(await text("#stationTotal b"),String(calls(date,"武昌").length));
      const current=date===latest;
      await search(current?"K618":"D618");
      assert.equal(await text("#detail h2"),current?"K618/K619":"D618/D619");
      assert.equal(await text("#detail .dtop .tag"),current?"高速":"动车组");
      assert((await text("#detail .dheader")).includes(mmdd(date)+"始发"));
      assert.equal(await text("#triplist .local time:last-of-type"),current?"08:48":"08:52");
      assert.equal(await text("#triplist .local .platformTag"),"普速城际场 16台 "+(current?"相近":"参考"));
      await click("#return");
      // 首个 529 次在前一天始发，乘车日期仍由当前运行图决定。
      await seek(60);await search(date===dates[0]?"K529":"V529");
      assert.equal(await text("#detail .dtop .tag"),"普速");
      const previous=new Date(Date.parse(date)-86400000).toISOString().slice(0,10);
      assert((await text("#detail .dheader")).includes(mmdd(previous)+"始发"));
      assert.equal(await text("#day"),date.replaceAll("-","."));
      await click("#return");await click("#tours");
      assert((await text("#dialog")).includes(date));
      assert.equal(await p.locator("#tourList [data-tour]").count(),5);
      await click("#closeDialog");await replay();
    }
    await click("#platforms");
    await p.selectOption("#yardStation","汉口");
    await click('[data-hours="3"]');await click("#sourcedOnly");
    for(const date of dates){
      await change(date,"#platforms",33227);
      assert.equal(await p.inputValue("#yardStation"),"汉口");
      assert.equal(await p.getAttribute('[data-hours="3"]',"aria-pressed"),"true");
      assert(await p.isChecked("#sourcedOnly"));
      assert(await p.isVisible("#yardMotion")&&await p.isVisible("#yardLine"));
      await click("#yardInfo");
      assert((await text("#dialog")).includes(date));
      const prefix=date===latest?"docs/":"data/"+date+"/";
      assert.equal(await p.getAttribute("#dialog a[download]","href"),prefix+"逐站次站台核查.csv");
      await click("#closeDialog");await click("#yardList");
      assert.equal(await p.locator("#roster button").count(),calls(date,"汉口").length);
      const tr=timetable(date).find(t=>t.codes.includes(date===latest?"K618":"D618"));
      const key=tr.id+"|"+tr.stops.findIndex(s=>s.station==="汉口");
      assert.equal(await text('[data-call="'+key+'"] time'),date===latest?"09:10 – 09:14":"09:14 – 09:18");
      const source=await p.evaluate(()=>window.PLATFORM_DATA.records.find(r=>r.station==="汉口"&&r.source));
      assert(source,date+" 汉口站无站台来源");
      await click('[data-call="'+source.id+'|'+source.k+'"]');
      const links=await p.locator("#dialog a").evaluateAll(as=>as.map(a=>a.getAttribute("href")));
      assert(links.includes(source.source),date+" 站次明细来源不一致");
      await click("#closeDialog");await replay();
    }
    await click("#multi");await click("#editBoards");await click('[data-group="ring"]');
    await click("#saveBoards");await click("#boardYards");
    for(const date of dates){
      await change(date,"#boards",69127);
      const names=await p.locator("[data-board]").evaluateAll(els=>els.map(el=>el.dataset.board).sort());
      assert.deepEqual(names,stationNames);
      assert.equal(await p.locator(".bYardGrid canvas:visible").count(),3);
      for(const name of stationNames){
        const rows=calls(date,name);
        const count=k=>rows.filter(s=>s[k]?.startsWith(date)).length;
        const foot=await text('[data-board="'+name+'"] .bFoot span:first-child');
        assert.equal(foot.replace(/\s+/g," "),"到达 "+count("arrive")+" 出发 "+count("depart"));
      }
      await replay();
    }
    for(const [i,width] of [320,390,640].entries()){
      await p.setViewportSize({width,height:800});await settle();
      const hash=["#boards","#platforms",""][i];
      if(i)await click("#platforms");
      assert(await p.isVisible("#shortDay"));
      const reachable=await p.locator("#scheduleDate").evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.left>=0&&r.right<=innerWidth&&document.body.scrollWidth<=innerWidth&&
          document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===el;
      });
      assert(reachable,width+"px 下日期选项被遮挡或页面溢出");
      await change(dates[i],hash,43201+i);
    }
    assert.deepEqual(errors,[]);
    console.log(channel,"PASS 三日运行图、站台来源、跨日列车、车种、选站与窄屏切换");
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
