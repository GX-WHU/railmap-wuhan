"use strict";
// node tests/update-isolation.cjs chrome [--live]
const {withBrowser}=require("./browser.cjs");
const {createHash}=require("node:crypto");
const {readFileSync}=require("node:fs");
const path=require("node:path"),assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url");
const baseline=require("./pinned-files.json");
const root=path.resolve(__dirname,"..");
const url=pathToFileURL(path.join(root,"index.html")).href;
const pinned=["2026-11-22","2026-12-25","2027-01-01"];
const live=process.argv.includes("--live");
function hashes(){
  for(const [name,sum] of Object.entries(baseline)){
    assert.equal(createHash("sha256").update(readFileSync(path.join(root,name))).digest("hex"),sum,name);
  }
  console.log("SHA-256 unchanged",Object.keys(baseline).length);
}
(async()=>{
  hashes();
  await withBrowser({channel:process.argv[2]||"chrome"},async b=>{
    const c=await b.newContext(),p=await c.newPage();
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    const load=async(d,local=false)=>{
      await p.goto(url+"?date="+d+(local?"&version=local":""));
      await p.waitForSelector("#scheduleDate option",{state:"attached"});
      assert.equal(await p.inputValue("#scheduleDate"),d+(local?"@local":""));
    };
    // Ignore rendering state. Compare every ordered stop, code and path and each platform reference.
    const digest=()=>p.evaluate(async()=>{
      const norm=x=>JSON.stringify(x.map(t=>JSON.stringify(t)).sort());
      const data=[norm(RAIL.trains.map(t=>[t.id,t.codes,t.day,t.stops,t.paths,t.pass,t.uncertain])),
                  norm(PLATFORM_DATA.records.map(r=>[r.id,r.name,r.k,r.station,r.a,r.b,r.quality,r.platform,r.source])),
                  JSON.stringify(RAIL.counts)];
      return Promise.all(data.map(async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(x)))).join(".")));
    });
    const old={};
    for(const d of pinned){
      await load(d);old[d]=await digest();
      await p.click("#dataButton");
      if(live){
        await p.click("#useReplay");
        await p.click("#fetchSchedule");
      }else{
        const [dl]=await Promise.all([p.waitForEvent("download"),p.click('[data-save="json"]')]);
        await p.setInputFiles("#importFile",{name:"snapshot.json",mimeType:"application/json",buffer:readFileSync(await dl.path())});
      }
      await p.waitForSelector("#feedResult.error,#feedResult.success",{timeout:100000});
      console.log(d,await p.textContent("#feedState"));
      assert(await p.isVisible("#feedResult.success"));
      assert.deepEqual(await digest(),old[d],d+" active page changed");
      await load(d,true);
      assert.deepEqual(await digest(),old[d],d+" rebuilt data differ");
    }
    await c.setOffline(true);
    for(const d of pinned){
      await load(d);
      assert.deepEqual(await digest(),old[d]);
      await load(d,true);
      assert.deepEqual(await digest(),old[d]);
    }
    await p.goto(url);
    await p.waitForSelector("#scheduleDate option",{state:"attached"});
    assert.equal(await p.inputValue("#scheduleDate"),"2027-01-01");
    assert.equal(await p.locator("#scheduleDate option").count(),6);
    const results=await p.evaluate(async()=>{
      const d="2027-01-01",old=await LocalReplays.load(d);
      const before=JSON.stringify(old),ok=[];
      const fail=async(fn,label)=>{
        try{await fn();}catch(e){ok.push(label+": "+e.message);return;}
        throw Error(label+" unexpectedly accepted");
      };
      const sample=structuredClone(old),base=old.rail;
      sample.report={invalid:[],issues:[],newcity:63,missingDays:[]};
      const changed=fn=>{const a=structuredClone(sample);fn(a);return a;};
      const bad=(fn,label)=>fail(()=>Snapshot.verify(changed(fn)),label);
      await bad(a=>a.rail.trains.push(a.rail.trains[0]),"duplicate");
      await bad(a=>a.rail.trains[0].paths[0][0][1]+=90000,"bad route");
      await bad(a=>a.platforms.records[0].station="不存在","stale reference");
      await bad(a=>a.rail.trains[0].stops[0][2]+=86400,"bad date");
      const smaller=changed(a=>a.rail.trains.splice(a.rail.trains.findIndex(t=>!t.pass),1));
      await fail(()=>Snapshot.checkUpdate(smaller,base,old),"missing single trip");
      const fewer=changed(a=>a.rail.trains.find(t=>!t.pass).stops.find(s=>s[3])[3]=0);
      await fail(()=>Snapshot.checkUpdate(fewer,base,old),"missing single call");
      const noEarlier=changed(a=>a.report.missingDays=["2026-12-31"]);
      await fail(()=>Snapshot.checkUpdate(noEarlier,{...base,date:"2026-12-25"}),"lost previous day");
      await fail(()=>LocalReplays.save(smaller,null,"superseded"),"stale write");
      const stopper=new AbortController();stopper.abort();
      await fail(()=>LocalReplays.save(smaller,stopper.signal),"aborted write");
      if(before!==JSON.stringify(await LocalReplays.load(d)))throw Error("saved edition changed");
      return ok;
    });
    console.log(results);
    assert.equal(results.length,9);
    const sample=JSON.parse(readFileSync(path.join(root,"open-data","2026-12-27","replay.json")));
    const failures=await p.evaluate(async sample=>{
      const baseline=await Snapshot.baseline(sample.rail.date,new AbortController().signal);
      Snapshot.verify(sample);
      Snapshot.checkUpdate(sample,baseline.rail);
      const damaged=[];
      function reject(f){
        const target=structuredClone(sample);
        f(target);
        try{Snapshot.checkUpdate(target,baseline.rail);}catch(e){damaged.push(e.message);return;}
        throw Error("Check failed to reject bad first update");
      }
      reject(x=>x.rail.trains.splice(0,1));
      reject(x=>x.rail.trains.find(t=>t.codes.includes("Y713")).stops.at(-1)[3]=0);
      reject(x=>x.rail.trains.find(t=>t.codes.includes("D5208")).stops.find(s=>s[0]==="汉口")[1]+=60);
      reject(x=>x.report.issues.push("unknown path"));
      reject(x=>x.report.invalid.push("malformed source"));
      reject(x=>x.report.newcity=62);
      return damaged;
    },sample);
    assert.equal(failures.length,6);
    console.log(failures);
    assert.deepEqual(errors,[]);
    console.log("PASS: 3 dates, original + same-day local, offline re-entry and failed writes");
  }).finally(hashes);
})().catch(e=>{console.error(e);process.exitCode=1;});
