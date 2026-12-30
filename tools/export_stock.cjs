"use strict";
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),assert=require("node:assert/strict");
const root=path.resolve(__dirname,"..");
const read=n=>fs.readFileSync(path.join(root,n),"utf8");
const ctx=vm.createContext({window:{}});
for(const n of ["engine","stock-stop","stock-data","stock-refs","stock-classic","stock-intercity","stock","stock-lookup"]){
  if(fs.existsSync(path.join(root,"web",n+".js")))vm.runInContext(read("web/"+n+".js"),ctx,{filename:n+".js"});
}
const api=vm.runInContext("Stock",ctx),stop=ctx.window.StockStop;

const fields=["回放日期","始发日期","记录编号","车次","始发站","始发时刻","终到站","终到时刻","依据","车型","编组","绘图辆数","绘图长度米","当日车组号","参考车组号","参考日期","参考车次","资料地址","参数资料","备注"];
const encode=value=>{
  let s=String(value??"");
  if(/^[=+@-]/.test(s))s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
};
const lines=[fields.map(encode).join(",")];
function timetable(day){
  const file="web/data-"+day+".js";
  const web=fs.existsSync(path.join(root,file))?file:"web/data.js";
  if(fs.existsSync(path.join(root,web))){
    const rail=JSON.parse(read(web).split("window.RAIL=")[1].trim().replace(/;$/,""));
    if(rail.date===day)return rail;
  }
  return JSON.parse(read("open-data/"+day+"/replay.json")).rail;
}
for(const day of Object.keys(ctx.window.STOCK_REFS.dates).sort()){
  const data=timetable(day);
  assert.equal(data.date,day);
  api.attach({data,trains:data.trains});
  const n={day,trains:data.trains.length,observed:0,references:0,missing:0,drawn:0,pairs:0,observedPairs:0};
  for(const t of data.trains){
    const m=api.get(t),r=m.rec||{};
    const [,a,dep,z,arr]=api.signature(t).split("|");
    const source=r.source||(r.kind==="station"?"https://crh.lihugang.top/":
        r.kind==="coach"?"https://train.qunar.com/train/timetable/"+r.code:
        m.dated?"https://rail.re/":"");
    const remarks=[r.note,r.station&&r.station+"站参考车型",r.kind==="revised"&&"调图前车次，时差不超过 "+r.delta+" 分钟",
      r.times&&"参考时刻 "+r.times,m.conventional&&"不含机车，每辆按 26.6 米估算",m.uncertain&&"仅有单组规格，重联待核"].filter(Boolean);
    const row=[day,t.day,t.id,t.codes.join("/"),a,dep,z,arr,m.level,m.known?m.model:"",m.mode,
      m.length?m.cars.length:"",m.length||"",m.dated?m.units.join(" + "):"",m.dated?"":m.units.join(" + "),
      m.dated?"":r.date,m.dated?"":r.code,source,m.specs[0]?.url,remarks.join("。")];
    assert.equal(row.length,fields.length);
    lines.push(row.map(encode).join(","));
    n[m.dated?"observed":m.known?"references":"missing"]++;
    if(m.length)n.drawn++;
    if(m.coupled){n.pairs++;if(m.dated)n.observedPairs++;}
  }
  console.log(JSON.stringify(n));
}
fs.writeFileSync(path.join(root,"docs/车型核对.csv"),"\ufeff"+lines.join("\r\n")+"\r\n");
