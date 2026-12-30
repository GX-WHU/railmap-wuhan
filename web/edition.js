"use strict";
// Load just one matched pair of local scripts, including on file:// URLs.
const editions=[
  ["2026-11-22","第一次调整前"],
  ["2026-12-25","第一次调整后"],
  ["2027-01-01","第二次调整后"]
];
const replayParams=new URLSearchParams(location.search);
const pinnedDays=editions.map(([date])=>date);
const requestedDate=replayParams.get("date");
let selectedEdition=editions.find(([day])=>day===requestedDate)||editions.at(-1);
let localVersion=false,localPacket=null,localWarning="";
const keyOfEdition=([date,,local])=>date+(local?"@local":"");
function loadBundled(day,doc=document){
  const suffix=day==="2027-01-01"?"":"-"+day;
  return Promise.all(["data","platform-data"].map(name=>new Promise((resolve,reject)=>{
    const script=doc.createElement("script");
    script.src=new URL("web/"+name+suffix+".js",location.href).href;
    script.onload=resolve;
    script.onerror=()=>reject(new Error("缺少 "+script.getAttribute("src")));
    doc.head.append(script);
  })));
}
const replayReady=(async()=>{
  const localIndex=await LocalReplays.list().catch(()=>[]);
  for(const item of localIndex){
    if(/^\d{4}-\d{2}-\d{2}$/.test(item.date))editions.push([item.date,"本地更新",true]);
  }
  editions.sort((a,b)=>a[0].localeCompare(b[0]));
  const wanted=editions.find(([day,,local])=>local&&day===requestedDate);
  if(wanted&&(replayParams.get("version")==="local"||!pinnedDays.includes(requestedDate))){
    localPacket=await LocalReplays.load(requestedDate).catch(()=>null);
    if(localPacket?.schema===1&&localPacket.rail?.date===requestedDate&&localPacket.platforms?.date===requestedDate){
      localVersion=true;selectedEdition=wanted;
      window.RAIL=localPacket.rail;
      window.PLATFORM_DATA=localPacket.platforms;
    }
  }
  if(!localVersion){
    if(replayParams.get("version")==="local")localWarning="当前浏览器未找到该本地版，已打开内置运行图。";
    await loadBundled(selectedEdition[0]);
  }
  if(window.RAIL?.date!==selectedEdition[0]||window.PLATFORM_DATA?.date!==selectedEdition[0])
    throw new Error("时刻表与站台资料的日期不一致");
})().catch(error=>error);
