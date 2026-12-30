"use strict";
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),assert=require("node:assert/strict");
const root=path.resolve(__dirname,"..");
const read=n=>fs.readFileSync(path.join(root,n),"utf8");
const ctx=vm.createContext({window:{}});
for(const n of ["engine","stock-stop","stock-data","stock-refs","stock-classic","stock-intercity","stock","stock-lookup"]){
  if(fs.existsSync(path.join(root,"web",n+".js")))vm.runInContext(read("web/"+n+".js"),ctx,{filename:n+".js"});
}
const api=vm.runInContext("Stock",ctx),stop=ctx.window.StockStop;
const make=(model,units)=>api.make({},{models:[model],units},true);
const twin=make("CRH2A",["CRH2A2111","CRH2A2001"]);
const single=make("CRH380AL",["CRH380AL2541"]);
assert.equal(twin.length,402.8);
assert.equal(twin.cars.length,16);
assert.equal(single.cars.length,16);
assert.equal(single.length,403);
assert.deepEqual(Array.from(twin.groups),[8,8]);
assert.deepEqual(Array.from(twin.cars,c=>c.cab),[-1,0,0,0,0,0,0,1,-1,0,0,0,0,0,0,1]);
assert(twin.cars[7].inner&&twin.cars[8].inner);
assert.equal(single.cars.filter(c=>c.cab).length,2);
assert.equal(make("CR400AFB",["CR400AFB2102"]).cars.length,17);
assert.equal(make("CR200J2C",["CR200J2C7002"]).cars.length,18);
assert.equal(make("CR200J3C",["CR200J3C5049"]).cars.length,19);
assert.equal(make("CR200J3B",["CR200J3B1099"]).cars.length,9);
assert.equal(make("CRH2B",["CRH2B4100","CRH2B2469"]).cars.length,0);
assert.equal(api.make({}).length,0);
assert.equal(make("CR200JC",["CR200JC0504"]).cars.length,18);
assert.equal(make("CRH2A",["CRH2A2111","CRH2A2111"]).length,0);
assert.equal(make("CRH2A",["CRH2A2111","CR400AF2211"]).length,0);
const {stops,boards}=ctx.window.STOCK_REFS;
const short=make("CRH2A",["CRH2A2111"]);
const longest=make("CR400AFB",["CR400AFB2102"]);
const pos=(stock,d=1)=>stop.place("测试",3,d,stock.length,"test",stock);
const close=(a,b)=>assert(Math.abs(a-b)<1e-6,a+" differs from "+b);
for(const m of [short,single,twin]){
  const a=pos(m),b=pos(m,-1);
  assert.equal(a.method,"shared");
  close(a.boardM,435);close(b.boardM,15);
  close(a.headM-a.cabM,435);close(b.headM+b.cabM,15);
  close(a.leftM,b.rightM);close(b.leftM,a.rightM);
  assert(a.leftM>a.rightM&&a.rightM>0);
}
assert.equal(pos(longest).method,"balanced");
assert(pos(make("CR200J3C",["CR200J3C5049"])).powerOnly);
close(pos(longest).leftM,pos(longest).rightM);
const powered=api.make({},{model:"CR200J重联",cars:16});
assert.deepEqual(Array.from(powered.cars.keys()).filter(i=>powered.cars[i].drive),[0,17]);
const entry=(counts,insetM,cabM={})=>({counts,insetM,cabM,source:"https://example.org/stops",platformM:450});
boards["测试|3|1|8"]=entry([8],107,{CRH2A:7});
boards["测试|3|1|16"]=entry([16],19,{CRH2A:7});
boards["测试|3|-1|17"]=entry([17],12,{[longest.model]:7});
assert.equal(pos(api.make({},{model:"25T",cars:16})).method,"center");
close(pos(short).rightM,100);close(pos(twin).rightM,12);
close(pos(longest,-1).leftM,5);
assert.equal(pos(short,-1).method,"shared");
assert.equal(pos(longest,1).method,"balanced");
stops["test|测试|3"]={platformM:450,lengthM:short.length,leftM:40,source:"https://example.org/train"};
assert.equal(pos(short).method,"measured");
close(pos(short).leftM,40);close(pos(short,-1).leftM,40);
assert.equal(pos(twin).method,"board");
delete stops["test|测试|3"];
ctx.window.yardDirections=()=>({arrive:-1,depart:1});
const reversal={name:"测试",a:100,b:200,face:3,tr:{id:"test"}};
assert.equal(stop.forCall(reversal,short).direction,-1);
assert.equal(stop.forCall({...reversal,a:null},short).direction,1);
assert.equal(stop.forCall(reversal,twin).lengthM,twin.length);
boards["测试|3|1|16"]=entry([16],155);
assert(pos(twin).overhang>0);
assert.equal(pos(twin).lengthM,twin.length);
for(const key of Object.keys(boards))if(key.startsWith("测试|"))delete boards[key];
stops["sample|汉口|7"]={platformM:500,lengthM:250,leftM:32,source:"https://example.com/"};
const mark=stop.place("汉口","7",1,250,"sample");
assert(!mark.estimated);
assert.equal(mark.tailM,32);assert.equal(mark.headM,282);
assert.equal(stop.place("汉口","7",-1,250,"sample").headM,32);
assert(stop.place("汉口","7",1,249,"sample").estimated);
assert(stop.place("汉口","6",1,250,"sample").estimated);
delete stops["sample|汉口|7"];
const lookup=vm.runInContext("StockLookup",ctx);
const service={day:"2026-11-22",codes:["G1001"],stops:[["汉口",null,83520],["武昌",90240,null]]};
const data={rundays:[20261122],car:"CRH2A",timetable:[
  {station:"汉口",depart:"23:12",trainCode:"G1001"},{station:"武昌",arrive:"01:04",day:1}
]};
const obs={trainNum:"G1001",runDate:"2026-11-22 23:12",coupling:true,trainCode:["CRH2A-2111","CRH2A-2001"]};
const actual=lookup.parse(service,data,[obs]);
assert(actual.observed&&api.apply(service,actual));
assert(api.get(service).coupled);
assert(!api.apply(service,{model:"CRH1A"}));
assert(!lookup.parse(service,data,[{...obs,coupling:false}]).observed);
assert(!lookup.parse(service,data,[{...obs,trainCode:["CRH2B-4100","CRH2B-2469"]}]).observed);
assert(!lookup.parse(service,data,[{...obs,runDate:"2026-11-21"}]).observed);
assert.throws(()=>lookup.parse(service,{...data,rundays:[20261123]},[obs]));
assert.throws(()=>lookup.parse(service,{...data,timetable:[data.timetable[0],{...data.timetable[1],day:0}]},[obs]));
let matched=0;
for(const day of Object.keys(ctx.window.STOCK_REFS.dates).sort()){
  const webFile=fs.existsSync(path.join(root,"web/data-"+day+".js"))?"web/data-"+day+".js":"web/data.js";
  const journey=day==="2026-12-27"?JSON.parse(read("open-data/"+day+"/replay.json")).rail:
    JSON.parse(read(webFile).split("window.RAIL=")[1].trim().replace(/;$/,""));
  const rail={data:journey,trains:journey.trains};
  api.attach(rail);
  const counts={date:day,total:rail.trains.length,day:0,ref:0,unknown:0,drawn:0,twin:0,measuredTwin:0};
  const missing=new Set();
  for(const t of rail.trains){
    const m=api.get(t);
    counts[m.dated?"day":m.known?"ref":"unknown"]++;
    if(m.dated)matched++;
    if(!m.length){
      if(m.dated)missing.add(m.model+" "+m.units.join("/"));
      continue;
    }
    counts.drawn++;
    let length=0;
    if(m.coupled){counts.twin++;if(m.dated)counts.measuredTwin++;}
    for(const car of m.cars){
      assert(car.len>15&&car.len<35,m.model+" / "+car.len);
      assert(Math.abs(length-car.start)<1e-5);
      length+=car.len;
    }
    assert(Math.abs(m.length-length)<.006,m.model);
    assert.equal(m.cars.length,m.groups.reduce((a,b)=>a+b,0));
    if(!m.conventional)assert.equal(m.cars.filter(c=>c.cab).length,m.groups.length*2);
    for(const [station,,,local] of t.stops){
      if(!local)continue;
      const a=stop.place(station,null,-1,m.length),b=stop.place(station,null,1,m.length);
      assert(a.head<b.head&&Math.abs(b.head-a.tail)<1e-9);
      assert(Math.abs((b.head-b.tail)*b.platformM-length)<.01);
    }
  }
  assert.equal(counts.day,Object.keys(ctx.window.STOCK_DATA.dates[day]||{}).length);
  const copy={...rail.trains.find(t=>api.get(t).known)};
  copy.stops=copy.stops.map(s=>s.slice());
  copy.stops[0][0]+="站名改动";
  api.attach({trains:[copy],data:journey});
  assert(!api.get(copy).known);
  console.log(JSON.stringify(counts),missing.size?"unresolved "+Array.from(missing).slice(0,4).join(" "):"");
}
assert(matched);
