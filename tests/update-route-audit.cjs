"use strict";
// node tests/update-route-audit.cjs [path/to/replay.json ...]
// Offline checks. JSON arguments are read as data. The bundled editions are
// also reassembled from minute-based source rows to catch updater regressions.
const assert=require("node:assert/strict");
const path=require("node:path"),fs=require("node:fs"),vm=require("node:vm");
const web=file=>fs.readFileSync(path.join(__dirname,"../web",file+".js"),"utf8");
const {Railway}=require("../web/engine.js"),Plan=require("../web/platform-model.js");
const motion=require("../web/yard-motion.js"),routing=require("../web/replay-paths.js");
global.window={};
global.Scene=class {};
require("../web/layouts.js");
require("../web/rail.js");
const {makeGeography}=require("../web/geography.js");
const layouts=window.PLATFORM_LAYOUTS,stations=Object.keys(layouts);
const DAY=86400;
const load=file=>JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""));
const key=(id,k)=>id+"#"+k;
const plain=x=>JSON.parse(JSON.stringify(x));
const runner=vm.createContext({window,ReplayPaths:routing,structuredClone,console});
for(const file of ["daily-feed","supplement","daily-codes","assemble","engine","yard"])vm.runInContext(web(file),runner);
const bypass=vm.runInContext("hankouPassages",runner);
const build=vm.runInContext("ReplayUpdate.build",runner);

// Same-day builds can retain published trips. Shift the entire fixture by a
// day so that the updater must recreate the trips. In particular a shifted
// departure ID can already exist as a different run on the adjacent day.
function verifyNewDate(packet,feeds){
  const {rail}=packet;
  const advance=d=>new Date(Date.parse(d)+DAY*1000).toISOString().slice(0,10);
  const moved=id=>advance(id.slice(0,10))+id.slice(10);
  const lists=feeds.compass.lists.map(l=>({...l,day:advance(l.day)}));
  const date=advance(rail.date),input={compass:{...feeds.compass,lists}};
  const updated=plain(build(input,date,structuredClone(packet),rail.asof));
  const byId=new Map(updated.rail.trains.map(t=>[t.id,t]));
  assert.deepEqual(updated.rail.counts,rail.counts,rail.date+" shifted calls");
  for(const t of rail.trains){
    const next=byId.get(moved(t.id));
    const msg=t.id+" "+t.codes.join("/")+" shifted";
    assert(next,msg+" run lost");
    for(const field of ["codes","paths","pass","adjacent"])
      assert.deepEqual(next[field],t[field],msg+" "+field);
    assert.equal(next.stops.length,t.stops.length,msg+" stops");
    for(const [k,stop] of t.stops.entries()){
      // Additional verified section labels may exist on the shifted date.
      const s=next.stops[k];
      assert.deepEqual(s.slice(0,4),stop.slice(0,4),msg+" stop "+k);
      if(stop[4])assert.equal(s[4],stop[4],msg+" section "+k);
    }
  }
  assert.equal(updated.rail.trains.length,rail.trains.length,rail.date+" shifted run count");
  const refs=(p,shift)=>p.platforms.records.map(r=>JSON.stringify([
    shift?moved(r.id):r.id,r.k,r.station,r.a,r.b,r.platform
  ])).sort();
  const original=refs(packet,true),actual=refs(updated,false);
  assert.equal(actual.length,original.length,rail.date+" shifted platform count");
  for(const [i,row] of original.entries())assert.equal(actual[i],row,rail.date+" shifted platform");
  assert(updated.platforms.records.every(r=>r.quality==="reference"),rail.date+" shifted platform confidence");
}

function minuteFeeds(rail,withLabels){
  const blocks=new Map();
  for(const t of rail.trains){
    if(t.src==="newcity")continue;
    if(!blocks.has(t.day))blocks.set(t.day,{day:t.day,block:{trains:[],stations:[]},ids:new Set()});
    const {block,ids}=blocks.get(t.day),id=t.id.slice(11);
    const delta=(Date.parse(t.day)-Date.parse(rail.date))/1000;
    const minute=n=>n==null?null:(n-delta)/60;
    const seq=t.stops.map(([name,a,b])=>[block.stations.push([name])-1,minute(a),minute(b)]);
    block.trains.push({n:id,c:t.codes[0],a:t.codes.slice(1),s:seq,bc:withLabels?t.stops.map(s=>s[4]):[]});
    ids.add(id);
  }
  return {compass:{lists:[...blocks.values()],repo:"test",sha:"test",generated:rail.asof}};
}

function reassemble(packet){
  const {rail}=packet,feeds=minuteFeeds(rail,true);
  const rebuilt=plain(build(feeds,rail.date,structuredClone(packet),rail.asof));
  assert.deepEqual(rebuilt.rail.counts,rail.counts,rail.date+" rebuilt counts");
  const rows=new Map(rebuilt.rail.trains.map(t=>[t.id,t]));
  assert.equal(rows.size,rail.trains.length,rail.date+" lost or duplicate trips");
  for(const t of rail.trains){
    const next=rows.get(t.id);
    assert(next,t.id+" lost during update");
    for(const field of ["codes","stops","paths","pass"])
      assert.deepEqual(next[field],t[field],t.id+" changed "+field);
  }
  const refs=p=>p.platforms.records.map(r=>JSON.stringify([r.id,r.k,r.station,r.a,r.b,r.platform,r.quality])).sort();
  assert.deepEqual(refs(rebuilt),refs(packet),rail.date+" changed platform references");
  verifyNewDate(packet,feeds);
  return rebuilt;
}

function checkYard(c){
  if(!c.face)return;
  const {name,prev,next}=c;
  const n=Number(c.face),neighbors=[prev,next].filter(Boolean);
  const connects=(...keys)=>keys.some(k=>neighbors.includes(k));
  const msg=c.key+" "+name+" "+neighbors.join("/")+" face "+n;
  assert(Plan.routeFaces(c,layouts[name]).includes(c.face),msg);
  if(name==="武汉"){
    if(connects("横店东","咸宁北向"))assert(n<=15,msg);
    if(connects("肖马杨"))assert(n<=4||n>=13,msg);
  }
  if(name==="汉口"&&connects("后湖"))assert(n>=13,msg);
  if(name==="武汉东"){
    if(connects("武昌","武昌东","何刘"))assert(n>=7,msg);
    if(connects("南湖东","花山所","汤逊湖"))assert(n<=6,msg);
  }
}

// The map day and the originating service day differ around midnight.
// These arrivals come from the 27 Dec departure lists. The Wuhan through
// codes come from the preceding day's stops on either side of the hub.
function checkMidnightSample(data,strict){
  const late=new Map([["V181",3],["V354",4],["V107",17],["N182",19]]);
  const through=new Map([["D925","D928"],["D927","D927"],["D918","D915"],["D920","D920"],["G897","G897"],["G898","G898"]]);
  const seen=new Set();
  for(const t of data.trains){
    if(t.day===data.date&&t.adjacent){
      assert(late.has(t.pass),t.id+" unexpected overnight arrival");
      const arrival=DAY+late.get(t.pass)*60;
      assert(t.stops.some(([name,a])=>name==="武昌"&&a===arrival),t.id+" wrong arrival next day");
      assert(t.paths.some(p=>p[0][1]<DAY&&p.at(-1)[1]===arrival),t.id+" missing segment before midnight");
      late.delete(t.pass);
    }
    if(t.codes.includes("V758"))assert.equal(t.day,"2026-12-26",t.id+" not in the area until the next day");
    const code=t.codes[0];
    if(!through.has(code))continue;
    assert(!seen.has(code),t.id+" duplicated overnight passage");
    assert.equal(t.day,"2026-12-26",t.id+" wrong originating day");
    assert(t.pass&&!t.adjacent&&t.paths.flat().some(([s,a,b])=>s==="武汉"&&a===b),t.id+" missing Wuhan passage");
    if(strict||!t.pass.includes("/"))assert.equal(t.pass,through.get(code),t.id+" wrong Wuhan code");
    if(strict&&code==="D918")assert(t.uncertain,t.id+" service conflict must remain visible");
    seen.add(code);
  }
  assert.equal(late.size,0,"missing late arrivals "+[...late.keys()]);
  for(const code of through.keys())assert(seen.has(code),"missing overnight train "+code);
}

function audit(packet){
  const {rail:data,platforms}=packet;
  assert.equal(platforms.date,data.date,"different dates");
  const rail=new Railway(structuredClone(data)),plan=new Plan(rail,layouts,platforms);
  const geo=makeGeography(window.GEO,rail,plan),outside=bypass(rail,geo);
  const signatures=new Set(),identities=new Set(),expected=new Map(),crossings=new Set();
  const counts=Object.fromEntries(stations.map(n=>[n,0]));
  const stats={date:data.date,trips:rail.trains.length,calls:0,events:0,legs:0,passes:0,external:outside.length,
    through:0,adjacent:0,reference:0,estimated:0,pending:0};
  const limits={G:350,T:300,K:250,C:200,S:200,D:160,N:140,Z:160,Y:120,V:120};
  if(data.date<"2026-12-28")limits.D=250;
  if(data.date<"2026-11-25")Object.assign(limits,{K:120,T:140});
  const unresolved=[];
  for(const tr of rail.trains){
    const msg=data.date+" "+tr.id+" "+tr.name;
    const sig=JSON.stringify(tr.stops.map(s=>s.slice(0,3)));
    assert(!identities.has(tr.id)&&!signatures.has(sig),msg+" duplicate run");
    identities.add(tr.id);signatures.add(sig);
    assert(tr.id.startsWith(tr.day+"_")&&tr.paths.length>0,msg+" missing day/path");
    const timed=new Set();
    let last=-Infinity,local=0;
    for(const [k,[n,a,b,include]] of tr.stops.entries()){
      assert.equal(a===null,k===0,msg+" missing arrival");
      assert.equal(b===null,k===tr.stops.length-1,msg+" missing departure");
      assert(Number.isInteger(a??b)&&Number.isInteger(b??a)&&(a??b)>last&&(a??b)<=(b??a),msg+" time order");
      last=b??a;
      timed.add(JSON.stringify([n,a??b,b??a]));
      const shouldCount=Object.hasOwn(counts,n)&&(a??b)<DAY&&(b??a)>=0;
      assert.equal(Boolean(include),shouldCount,msg+" stop day "+n);
      if(!shouldCount)continue;
      assert.equal(tr.paths.flat().filter(([s,x,y])=>s===n&&x===(a??b)&&y===(b??a)).length,1,msg+" lost stop "+n);
      expected.set(key(tr.id,k),[n,a,b]);
      counts[n]++;stats.calls++;local++;
      stats.events+=[a,b].filter(t=>t!==null&&t>=0&&t<DAY).length;
    }
    assert.equal(!local,Boolean(tr.pass),msg+" wrong pass flag");
    if(tr.pass){
      assert(tr.paths.some(p=>p[0][1]<DAY&&p.at(-1)[2]>0),msg+" outside date");
      assert(tr.pass.split("/").every(c=>tr.codes.includes(c)),msg+" unrelated interval code");
      if(tr.pass.includes("/"))unresolved.push(tr.pass);
      if(tr.adjacent)stats.adjacent++;
      else stats.through++;
    }
    if(tr.adjacent){
      assert(tr.stops.some(s=>Object.hasOwn(counts,s[0])),msg+" missing adjacent station");
      for(const p of tr.paths){
        assert(!p.slice(1,-1).some(([,a,b])=>a!==b&&(b<0||a>=DAY)),msg+" extra cross-day leg");
      }
    }
    let end=-Infinity;
    for(const p of tr.paths){
      for(const [i,[n,a,b]] of p.entries()){
        assert(Object.hasOwn(geo.nodes,n)&&a>end&&b>=a&&Number.isInteger(a)&&Number.isInteger(b),msg+" node order "+n);
        end=b;
        const isStop=timed.has(JSON.stringify([n,a,b]));
        assert(a===b||isStop,msg+" invented dwell "+n);
        if(!isStop&&i&&i<p.length-1&&a>=0&&a<DAY&&Object.hasOwn(counts,n)){
          crossings.add([tr.id,n,a].join("|"));
        }
      }
    }
    const legs=tr.sections.filter(s=>!s.at);
    assert.equal(legs.length,tr.paths.reduce((s,p)=>s+p.length-1,0),msg+" leg count");
    for(const s of legs){
      const e=s.edge.data;
      assert.equal(s.reverse?e.b:e.a,s.n,msg+" wrong origin");
      assert.equal(s.reverse?e.a:e.b,s.dest,msg+" wrong destination");
      if(e.passFrom)assert.equal(e.passFrom,s.n,msg+" reversed passage");
      const speed=e.m*3.6/(s.b-s.a);
      assert(speed>0&&speed<=limits[tr.codes[0][0]],msg+" "+s.n+" → "+s.dest+" "+speed.toFixed(1)+" km/h");
      assert(rail.locate(tr,(s.a+s.b)/2)?.s===s,msg+" locator mismatch");
      stats.legs++;
    }
    if(tr.tour&&tr.tour!=="区间")assert(!tr.paths.flat().some(p=>p[0]==="武汉"),msg+" through Wuhan station");
    if(tr.hankou==="北侧绕行")assert(!tr.calls.some(c=>c.name==="汉口"),msg+" bypass call");
  }
  assert.equal(stats.through+stats.adjacent,data.through);
  assert.equal(stats.events,rail.events.length);
  assert.equal(stats.calls,plan.records.length);
  for(const n of stations)assert.equal(counts[n],Number(data.counts[n]),n+" count");
  for(const r of platforms.records){
    assert.deepEqual(expected.get(key(r.id,r.k)),[r.station,r.a,r.b],r.id+" stale platform record");
  }
  for(const st of Object.values(plan.stations)){
    const assigned=new Set();
    for(const [f,calls] of st.assigned){
      let end=-Infinity;
      for(const c of calls){
        assert(!assigned.has(c.key)&&c.face===f,c.key+" platform repeated");
        assigned.add(c.key);
        assert(c.from>=end&&c.until>c.from,c.key+" overlapping occupancy");
        end=c.until;
      }
    }
    for(const c of st.calls){
      assert(expected.delete(key(c.tr.id,c.k)),c.key+" unplanned call");
      assert.equal(assigned.has(c.key),!!c.face,c.key+" bad placement");
      checkYard(c);
      if(!c.face){stats.pending++;continue;}
      if(c.level==="model")stats.estimated++;
      else stats.reference++;
    }
    const schedule=motion.schedule(st,outside),endByLane=new Map();
    for(const move of schedule.moves){
      assert(move.start>= (endByLane.get(move.face)??-Infinity)&&move.end>move.start,st.name+" animation overlap "+move.face);
      endByLane.set(move.face,move.end);
      if(!move.b?.inside)continue;
      const b=move.b;
      assert(crossings.delete([b.tr.id,st.name,b.t].join("|")),b.code+" phantom passage");
      assert.equal(rail.locate(b.tr,b.t).s.n,st.name,b.code+" station at passage");
      stats.passes++;
    }
  }
  assert.equal(expected.size,0,"missing calls");
  assert.equal(crossings.size,0,"missing passages: "+[...crossings].slice(0,4).join(" "));
  console.log(stats);
  if(unresolved.length)console.warn(data.date+" 区间车次未拆分",unresolved.join(" "));
}
let decemberBase;
for(const suffix of ["-2026-11-22","-2026-12-25",""]){
  require("../web/data"+suffix+".js");
  require("../web/platform-data"+suffix+".js");
  audit(reassemble({rail:window.RAIL,platforms:window.PLATFORM_DATA}));
  if(suffix==="-2026-12-25")decemberBase={rail:window.RAIL,platforms:window.PLATFORM_DATA};
}
const files=process.argv.slice(2);
if(!files.length){
  const packet=load(path.join(__dirname,"../open-data/2026-12-27/replay.json"));
  assert.equal(packet.rail.date,"2026-12-27");
  // Rebuild from public numbers only. The assembler must resolve D925/D928,
  // D918/D915 and D927/D926 using the dated segment evidence.
  const rebuilt=plain(build(minuteFeeds(packet.rail,false),packet.rail.date,decemberBase,packet.rail.asof));
  checkMidnightSample(rebuilt.rail,true);
  checkMidnightSample(packet.rail);
  audit(packet);
}else for(const file of files)audit(load(file));

