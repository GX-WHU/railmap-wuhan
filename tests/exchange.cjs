"use strict";
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const zlib=require("node:zlib");
const exchange=require("../web/exchange.js"),coords=require("../web/stop-coords.js");
const {Railway}=require("../web/engine.js"),Plan=require("../web/platform-model.js");

function parse(text){
  const records=[];
  let cell="",quoted=false,cells=[];
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){
      if(quoted&&text[i+1]==='"'){cell+='"';i++;}
      else quoted=!quoted;
    }else if(!quoted&&c===","){cells.push(cell);cell="";}
    else if(!quoted&&c==="\r"){
      assert.equal(text[++i],"\n");
      cells.push(cell);records.push(cells);cells=[];cell="";
    }else cell+=c;
  }
  assert(!quoted&&!cells.length&&!cell);
  const keys=records.shift();
  assert.equal(keys.length,new Set(keys).size);
  return records.map(values=>{
    assert.equal(values.length,keys.length);
    return Object.fromEntries(keys.map((k,i)=>[k,values[i]]));
  });
}

// 逐项校验中央目录、文件偏移、CRC 和实际表格内容，不依赖导出器内部函数。
function unzip(bytes){
  const input=Buffer.from(bytes),files={};
  const u16=i=>input.readUInt16LE(i),u32=i=>input.readUInt32LE(i);
  const end=input.lastIndexOf(Buffer.from("504b0506","hex"));
  assert.equal(end+22+u16(end+20),input.length);
  assert.equal(u16(end+10),6);
  let pos=u32(end+16);
  assert.equal(pos+u32(end+12),end);
  for(let i=0;i<6;i++){
    assert.equal(u32(pos),0x02014b50);
    const local=u32(pos+42),n=u16(pos+28),size=u32(pos+24);
    const name=input.toString("utf8",pos+46,pos+46+n);
    assert.equal(u32(local),0x04034b50);
    assert.equal(u16(local+8),0);
    assert.equal(u32(local+18),size);
    assert.equal(u32(local+22),size);
    assert.equal(input.toString("utf8",local+30,local+30+n),name);
    const start=local+30+n+u16(local+28);
    const data=input.subarray(start,start+size);
    assert.equal(u32(pos+16),u32(local+14));
    if(zlib.crc32)assert.equal(zlib.crc32(data),u32(local+14));
    assert(!files[name]);
    files[name]=parse(data.toString("utf8"));
    pos+=46+n+u16(pos+30)+u16(pos+32);
  }
  assert.equal(pos,end);
  return files;
}

function checkFeed(rail,bytes){
  const files=unzip(bytes);
  const keyed=(file,key)=>{
    const rows=files[file+".txt"];
    const index=new Map(rows.map(r=>[r[key],r]));
    assert.equal(index.size,rows.length);
    return index;
  };
  const stops=keyed("stops","stop_id"),trips=keyed("trips","trip_id"),routes=keyed("routes","route_id"),
    services=keyed("calendar_dates","service_id"),agencies=keyed("agency","agency_id");
  assert.equal(agencies.size,2);
  for(const r of agencies.values())assert.equal(r.agency_timezone,"Asia/Shanghai");
  for(const stop of stops.values())assert.deepEqual([+stop.stop_lon,+stop.stop_lat],coords[stop.stop_name]);
  assert.equal(trips.size,rail.trains.length);
  let index=0;
  for(const tr of rail.trains){
    const trip=trips.get(tr.id),service=services.get(trip.service_id),route=routes.get(trip.route_id);
    assert.equal(service.date,tr.day.replaceAll("-",""));
    assert.equal(service.exception_type,"1");
    assert.equal(trip.trip_short_name,tr.name);
    assert.equal(trip.trip_headsign,tr.end);
    assert.equal(route.route_type,"2");
    assert.equal(route.agency_id,tr.src==="newcity"?"HB":"CR");
    assert.equal(route.route_desc,tr.uncertain||"");
    const shift=(Date.parse(rail.data.date)-Date.parse(tr.day))/1000;
    const seconds=text=>text.split(":").reduce((v,n)=>60*v+Number(n),0);
    let last=-1;
    for(const [k,[name,a,b]] of tr.stops.entries()){
      const row=files["stop_times.txt"][index++];
      assert.equal(row.trip_id,tr.id);
      assert.equal(+row.stop_sequence,k+1);
      assert.equal(stops.get(row.stop_id).stop_name,name);
      assert.equal(seconds(row.arrival_time),(a??b)+shift);
      assert.equal(seconds(row.departure_time),(b??a)+shift);
      assert.equal(row.drop_off_type,k===0?"1":"0");
      assert.equal(row.pickup_type,k===tr.stops.length-1?"1":"0");
      assert(last<seconds(row.arrival_time));
      last=seconds(row.departure_time);
    }
  }
  assert.equal(index,files["stop_times.txt"].length);
  assert(files["stop_times.txt"].some(x=>+x.arrival_time.slice(0,2)>=48));
  return [trips.size,stops.size,index];
}

const sandbox=vm.createContext({TextEncoder,Scene:class {}});
sandbox.window=sandbox;
function script(name){
  const file=path.resolve(__dirname,"../web/"+name+".js");
  vm.runInContext(readFileSync(file,"utf8"),sandbox,{filename:file});
}
for(const file of ["rail","engine","layouts","platform-model","geography","yard-directions","yard","stop-coords","exchange"])script(file);
global.window=sandbox;

for(const [suffix,feedSize,nCalls,nPass,nOutside] of [
  ["-2026-11-22",[989,990,12699],1101,1187,90],
  ["-2026-12-25",[1047,983,13060],1200,1338,88],
  ["",[1077,1008,13411],1220,1362,92]
]){
  script("data"+suffix);script("platform-data"+suffix);
  const result=vm.runInContext('(()=>{const rail=new Railway(RAIL),plan=new PlatformPlan(rail,PLATFORM_LAYOUTS,PLATFORM_DATA),geo=makeGeography(GEO,rail,plan),outside=hankouPassages(rail,geo);return {rail,plan,outside,csv:RailExchange.csv(rail,plan,outside),feed:RailExchange.gtfs(rail),geojson:RailExchange.geojson(rail)};})()',sandbox);
  const {rail,plan,outside,feed,geojson}=result;
  const raw=new Railway(structuredClone({date:rail.data.date,notice:rail.data.notice,counts:rail.data.counts,trains:rail.trains.map(({id,day,codes,paths,stops,src,pass,uncertain})=>({id,day,codes,paths,stops,src,pass,uncertain}))}));
  const nodePlan=new Plan(raw,sandbox.PLATFORM_LAYOUTS,sandbox.PLATFORM_DATA);
  assert.deepEqual(Buffer.from(feed),Buffer.from(exchange.gtfs(raw)));
  assert.deepEqual(checkFeed(rail,feed),feedSize);
  const main=unzip(exchange.gtfs(rail,coords,{onlyCalls:true}));
  assert.equal(main["trips.txt"].length,rail.trains.filter(t=>!t.pass).length);
  for(const row of main["trips.txt"])assert(!rail.byId.get(row.trip_id).pass);
  assert.throws(()=>exchange.gtfs(rail,{...coords,武汉:null}),/武汉/);
  assert.equal(exchange.geojson(rail,sandbox.GEO),geojson);
  const featureSet=JSON.parse(geojson);
  assert.equal(featureSet.type,"FeatureCollection");
  const lines=featureSet.features.filter(f=>f.geometry.type==="LineString");
  assert.equal(lines.length,sandbox.GEO.edges.length);
  assert.equal(featureSet.features.length-lines.length,Object.keys(sandbox.GEO.nodes).length);
  assert.equal(lines.reduce((sum,f)=>sum+f.properties.forward+f.properties.reverse,0),
    rail.trains.reduce((sum,tr)=>sum+tr.sections.filter(s=>!s.at&&s.b>0&&s.a<86400).length,0));
  for(const [i,line] of lines.entries()){
    assert.equal(JSON.stringify(line.geometry.coordinates),JSON.stringify(sandbox.GEO.edges[i].pts));
  }
  assert.equal(exchange.csv(raw,nodePlan),result.csv);
  assert.equal(result.csv[0],"\ufeff");
  const rows=parse(result.csv.slice(1));
  assert.equal(rows.length,nCalls+nPass+nOutside);
  assert.equal(rows.filter(r=>r.类型==="站内通过").length,nPass);
  assert.equal(rows.filter(r=>r.类型==="站外绕行").length,nOutside);
  assert.equal(outside.length,nOutside);
  for(const r of rows){
    assert.equal(r.展示日期,rail.data.date);
    if(r.推算通过){
      assert.equal(r.站台面+r.计划到达+r.计划开车+r.占用开始+r.占用结束,"");
      assert(r.推算通过.startsWith(rail.data.date)&&r.推算通过进路);
      continue;
    }
    const c=plan.get(rail.byId.get(r.行程ID),Number(r.全程站序)-1);
    assert.equal(r.车站,c.name);
    assert.equal(r.站台面,c.face||"");
    assert.equal(r.到达车次,c.a===null?"":c.inbound);
    assert.equal(r.开车车次,c.b===null?"":c.code);
    if(!c.face)assert.equal(r.占用开始+r.占用结束,"");
    for(const [value,t] of [[r.计划到达,c.a],[r.计划开车,c.b]]){
      if(t===null)assert.equal(value,"");
      else assert.equal(Date.parse(value),Date.parse(rail.data.date+"T00:00:00+08:00")+t*1000);
    }
  }
  console.log(rail.data.date,"GTFS trips / stops / times",feedSize.join(" / "),"CSV",rows.length,"GeoJSON",lines.length);
}

