"use strict";
// Re-export the selected route order and GeoJSON for an audited browser backup.
const path=require("node:path"),fs=require("node:fs"),assert=require("node:assert/strict");
const {Railway}=require("../web/engine.js"),Plan=require("../web/platform-model.js");
global.window={};
global.Scene=class {};
require("../web/rail.js");
require("../web/layouts.js");
const {makeGeography}=require("../web/geography.js"),exchange=require("../web/exchange.js");
const root=path.resolve(__dirname,"..");
const folder=path.join(root,"open-data","2026-12-27");
const data=JSON.parse(fs.readFileSync(path.join(folder,"replay.json"),"utf8"));
assert.equal(data.rail.date,"2026-12-27");
const rail=new Railway(data.rail);
const plan=new Plan(rail,window.PLATFORM_LAYOUTS,data.platforms);
makeGeography(window.GEO,rail,plan);
const columns=["行程ID","始发日","车次","市内停站","图内节点","地理线段索引"];
const rows=rail.trains.map(t=>{
  assert.equal(t.paths.length,1,t.id);
  const calls=t.calls.map(s=>s.name),points=t.paths[0].map(p=>p[0]);
  const legs=t.sections.filter(s=>!s.at).map(s=>s.edge.i);
  assert.equal(legs.length,points.length-1,t.id);
  return [t.id,t.day,t.name,calls.join(" → "),points.join(" → "),legs.join(" ")];
});
function write(file,text){
  if(process.argv.includes("--check")){
    assert(fs.readFileSync(file,"utf8")===text,"Outdated "+file);
  }else fs.writeFileSync(file,text,"utf8");
}
write(path.join(root,"docs","更新线路复核-2026-12-27.csv"),"\ufeff"+[columns,...rows].map(row=>row.join(",")).join("\r\n")+"\r\n");
write(path.join(folder,"network.geojson"),exchange.geojson(rail,window.GEO));
console.log(rail.data.date,rows.length,"journeys");
