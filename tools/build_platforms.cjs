"use strict";
// Reconcile station-specific observations with the app's exact timetable snapshot.
const fs=require("node:fs"),path=require("node:path");
const {Railway,hhmm,hms}=require("../web/engine.js");
const PlatformPlan=require("../web/platform-model.js");
global.window={};
const selected=process.argv.find(a=>a.startsWith("--date="))?.slice(7)||"2027-01-01";
if(!["2026-11-22","2026-12-25","2027-01-01"].includes(selected))throw Error("Unknown timetable");
const history=selected!=="2027-01-01",suffix=history?"-"+selected:"";
require("../web/data"+suffix+".js");
require("../web/layouts.js");
const rail=new Railway(window.RAIL),day=rail.data.date;
const root=path.resolve(__dirname,"..");
const read=name=>JSON.parse(fs.readFileSync(path.join(root,"sources",name),"utf8").replace(/^\uFEFF/,""));
const supplement=history?read("platform-supplement"+suffix+".json"):read("platform-supplement.json");
const {createHash}=require("node:crypto");
for(const [file,expected] of Object.entries(supplement.inputs)){
  const actual=createHash("sha256").update(fs.readFileSync(path.join(root,file))).digest("hex");
  if(actual!==expected)throw Error(file+" changed. Rebuild with tools/extend_platforms.py first.");
}
if(supplement.date!==day)throw Error("Mismatched platform supplement");
const key=row=>row.id+"|"+row.k;
const updates=new Map(supplement.updates.map(row=>[key(row),row]));
const resolved=new Set(supplement.resolved.map(([id,k])=>id+"|"+k));
const entries=[];
function add(tr,k,platform,quality,source,detail={}){
  const [station,a,b,local]=tr.stops[k];
  if(!local||!/^\d{1,2}$/.test(platform)||!/^https?:\/\//.test(source))throw Error("Invalid platform record "+tr.id+" "+k);
  const {previousCode,previousId,queryDate,reason,similar,rechecked,blocked}=detail;
  entries.push({id:tr.id,name:tr.name,k,station,a,b,platform:String(platform),quality,source,previousCode,previousId,queryDate,reason,similar,rechecked,blocked});
}
const original=history?[]:read("platform-records.json").map(r=>updates.get(key(r))||r);
const conflicts=history?[]:read("platform-conflicts.json").filter(r=>!resolved.has(key(r)));
for(const item of [...original,...conflicts,...supplement.additions,...supplement.holds]){
  const tr=rail.byId.get(item.id);
  const stop=tr?.stops[item.k];
  if(!stop||item.date!==day||stop[0]!==item.station||stop[1]!==item.a||stop[2]!==item.b||
    tr.name!==item.train||tr.start!==item.start||tr.end!==item.end||
    (tr.stops[item.k-1]?.[0]??null)!==item.before||(tr.stops[item.k+1]?.[0]??null)!==item.after)
    throw Error("Outdated observation "+item.id);
  add(tr,item.k,item.platform,"reference",item.source,item);
}
// Keep date-specific evidence separate from historical API responses.
for(const item of read("platform-verified.json")){
  if(item.validOn!==day)continue;
  const tr=rail.byId.get(item.id),k=item.sequence-1,stop=tr?.stops[k];
  const time=t=>t===null?null:hms(t);
  if(item.validOn!==day||!stop||stop[0]!==item.station||tr.name!==item.train||
    time(stop[1])!==item.arrive||time(stop[2])!==item.depart||!window.PLATFORM_LAYOUTS[item.station]?.faces.includes(String(item.platform))){
    throw Error("Verified observation does not match this timetable: "+item.id+" "+item.station);
  }
  add(tr,k,item.platform,"dated",item.source,{reason:"当日站台计划"});
}
let matches=0;
const seen=new Set();
function boardMatch(tr,k,platform,url){
  const signature=[tr.id,k,platform,url].join("|");
  if(seen.has(signature))return;
  seen.add(signature);
  const prior=entries.find(r=>r.id===tr.id&&r.k===k&&r.quality==="reference");
  add(tr,k,platform,"reference",url,{similar:prior?.similar,previousCode:prior?.previousCode});
  matches++;
}
for(const r of supplement.boards)boardMatch(rail.byId.get(r.id),r.k,r.platform,r.source);
if(!history)for(const [station,board] of Object.entries(read("platform-reference-boards.json"))){
  const st=rail.byStation[station];
  if(!st)continue;
  for(const [number,from,to,arr,dep,platform] of board.rows){
    const codes=number.split("/");
    const options=st.calls.filter(({tr,a,b})=>tr.start===from&&tr.end===to&&
      codes.some(c=>tr.codes.includes(c))&&(a===null?"始发":hhmm(a))===arr&&(b===null?"终到":hhmm(b))===dep);
    if(options.length===1){
      const {tr,k}=options[0];
      boardMatch(tr,k,platform,board.url);
    }
  }
}
const data={date:day,records:entries,skipped:supplement.skipped};
const plan=new PlatformPlan(rail,window.PLATFORM_LAYOUTS,data);
function output(file,text){
  const target=path.join(root,file);
  if(process.argv.includes("--check")){
    if(fs.readFileSync(target,"utf8")!==text)throw Error("Stale "+file);
  }else fs.writeFileSync(target,text,"utf8");
}
const reports=history?"data/"+day+"/":"docs/";
data.wuhanFaces=Object.fromEntries(plan.stations.武汉.calls.filter(c=>c.face).map(c=>[c.tr.id,c.face]));
output("web/platform-data"+suffix+".js","window.PLATFORM_DATA="+JSON.stringify(data)+";\n");
const gaps=[["日期","行程ID","全程站序","车站","车次","始发","终到","计划到","计划开","到达车次","出发车次","待补原因","待核站台","待核来源"]];
const rows=[["日期","行程ID","全程站序","车站","车次","始发","终到","计划到","计划开","图示站台面","站台依据","说明","原始候选","来源","图示起","图示止","站台面编号","站内股道","旧图车次","旧图行程ID","查询日期参数","复核时间（UTC）","未采用原因","到达车次","出发车次","站场"]];
for(const c of plan.records){
  const time=t=>t==null?"":(t<0?"前日 ":t>=86400?"次日 ":"")+hhmm(t);
  const second=t=>c.face?(t<0?"前日 ":t>=86400?"次日 ":"")+hms(t):"";
  const layout=plan.stations[c.name].layout;
  const call=[day,c.tr.id,c.k+1,c.name,c.tr.name,c.tr.start,c.tr.end,time(c.a),time(c.b)];
  const codes=[c.a===null?"":c.inbound,c.b===null?"":c.code];
  const sources=[...new Set(c.ref.map(r=>r.source))].join(" ");
  const numbers=[...new Set(c.ref.map(r=>r.platform))].join(" / ");
  if(!c.face||c.level==="model")gaps.push([...call,...codes,c.excluded||c.reason,numbers,sources]);
  rows.push([...call,
    c.face||"",PlatformPlan.label(c),[...new Set([c.reason,...c.ref.map(r=>r.reason)].filter(Boolean))].join(" / "),numbers,sources,
    second(c.from),second(c.until),layout.numbered?"有据":"暂编",layout.trackByFace?.[c.face]||"",
    c.ref[0]?.previousCode||"",c.ref[0]?.previousId||"",c.ref[0]?.queryDate||"",c.ref[0]?.rechecked||"",c.excluded||"",...codes,layout.groups.find(g=>g.faces.includes(c.face))?.name||""]);
}
const csv=table=>"\uFEFF"+table.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(",")).join("\r\n")+"\r\n";
output(reports+"逐站次站台核查.csv",csv(rows));
output(reports+"站台待补.csv",csv(gaps));
// Station crossings only. Hankou's bypass does not enter the station.
const motion=require("../web/yard-motion.js");
const passes=[["运行日","车站","推算通过时刻","区间车次","全程车次","始发日","始发站","终到站","上一节点","下一节点","推定进路","备注","行程ID"]];
for(const station of Object.values(plan.stations)){
  for(const b of motion.schedule(station).passes){
    const note=b.conflict?"图示进路冲突":b.near?"与 "+b.near+" 推算时刻接近，间隔待核":"";
    passes.push([day,b.name,hms(b.t),b.code,b.tr.name,b.tr.day,b.tr.start,b.tr.end,b.from,b.to,b.route,note,b.tr.id]);
  }
}
output(reports+"逐站通过推算.csv",csv(passes));
console.log("Board matches",matches,"Total calls",plan.records.length);
for(const st of Object.values(plan.stations))if(st.calls.length)console.log(st.name,st.calls.length,"references",st.referenced,"similar",st.similar,"pending",st.pending);
