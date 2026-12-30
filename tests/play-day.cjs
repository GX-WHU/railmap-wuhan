// Optional wall-clock test. At 600x a full day takes 144 seconds.
const {withBrowser}=require("./browser.cjs"),{pathToFileURL}=require("node:url"),path=require("node:path"),assert=require("node:assert/strict");
(async()=>{
  await withBrowser({channel:process.argv[2]||"chrome",headless:true},async browser=>{
    const page=await browser.newPage({viewport:{width:1920,height:1080}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(pathToFileURL(path.resolve(__dirname,"../index.html")).href);
    await page.locator("#scrub").evaluate(el=>{el.value=0;el.dispatchEvent(new Event("input"));});
    await page.click("#loop");await page.click("#speed");await page.click('[data-speed="600"]');
    const report=await page.evaluate(async()=>{
      const $=id=>document.getElementById(id);
      const ctx=$("traffic").getContext("2d"),real=ctx.clearRect.bind(ctx);
      const times=[],hours=new Set();let prev=-1,bad=0,peak=0,rows=0;
      ctx.clearRect=(...args)=>{times.push(performance.now());real(...args);};
      const t0=performance.now();
      $("play").click();
      do{
        await new Promise(requestAnimationFrame);
        const t=+$("scrub").value,n=+($("moving").textContent)+Number($("dwelling").textContent);
        if(t<prev||!Number.isFinite(n)||n<0)bad++;
        hours.add(Math.floor(t/3600));prev=t;
        rows=Math.max(rows,$("rows").children.length);peak=Math.max(peak,n);
        if(performance.now()-t0>160000)throw Error("Timeout");
      }while($("play").getAttribute("aria-label")==="暂停");
      const dt=times.at(-1)-times[0],d=times.slice(1).map((t,i)=>t-times[i]).sort((a,b)=>a-b);
      return {duration:dt/1000,draws:times.length,drawsPerSecond:Math.round((times.length-1)*10000/dt)/10,
        p95ms:d[Math.floor(d.length*.95)],maxRows:rows,peakTrains:peak,bad,hours:hours.size,end:prev};
    });
    console.log(report,errors);
    assert.deepEqual(errors,[]);assert.equal(report.end,86399);assert.equal(report.hours,24);assert.equal(report.bad,0);
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
