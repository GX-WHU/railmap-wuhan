"use strict";

const fs=require("node:fs");
const path=require("node:path");
const {Railway}=require("../web/engine.js");
const PlatformPlan=require("../web/platform-model.js");
const exchange=require("../web/exchange.js");

const root=path.join(__dirname,"..");
const args=process.argv.slice(2);
if(args.some(arg=>arg!=="--check"))throw Error("用法: node tools/export_open.cjs [--check]");
const check=args.includes("--check");
global.window={};
global.Scene=class {};
require("../web/rail.js");
require("../web/layouts.js");
const {makeGeography}=require("../web/geography.js");

function prepare(day,suffix){
  require("../web/data"+suffix+".js");
  require("../web/platform-data"+suffix+".js");
  if(window.RAIL.date!==day||window.PLATFORM_DATA.date!==day)throw Error(day+" 时刻表与站台版本不一致");
  const rail=new Railway(window.RAIL);
  const plan=new PlatformPlan(rail,window.PLATFORM_LAYOUTS,window.PLATFORM_DATA);
  makeGeography(window.GEO,rail,plan);
  return {
    "gtfs.zip":Buffer.from(exchange.gtfs(rail)),
    "platforms.csv":Buffer.from(exchange.csv(rail,plan)),
    "network.geojson":Buffer.from(exchange.geojson(rail,window.GEO))
  };
}

// 先完成所有日期的计算，避免某版缺坐标时仅更新一部分结果。
const editions=[["2026-11-22","-2026-11-22"],["2026-12-25","-2026-12-25"],["2027-01-01",""]];
const bundles=editions.map(([day,suffix])=>[day,prepare(day,suffix)]);
for(const [day,files] of bundles){
  const dir=path.join(root,"open-data",day);
  if(!check)fs.mkdirSync(dir,{recursive:true});
  for(const [name,content] of Object.entries(files)){
    const file=path.join(dir,name);
    const same=fs.existsSync(file)&&content.equals(fs.readFileSync(file));
    if(check&&!same){
      console.error("文件缺失或版本不符",path.relative(root,file));
      process.exitCode=1;
      continue;
    }
    if(!same){
      const tmp=file+"."+process.pid+".tmp";
      fs.writeFileSync(tmp,content,{flag:"wx"});
      fs.renameSync(tmp,file);
    }
    console.log(same?"一致":"生成",path.relative(root,file),content.length,"bytes");
  }
}
