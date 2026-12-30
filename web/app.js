"use strict";
(async()=>{
const $=id=>document.getElementById(id);
const html=(id,v)=>$(id).innerHTML=v;
const txt=(id,v)=>{if($(id).textContent!==String(v))$(id).textContent=v;};
const ico=(name)=>'<i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">'+(icons[name]||"")+'</svg></i>';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const link=(url,name)=>'<a href="'+esc(url)+'" target="_blank" rel="noreferrer">'+esc(name)+'</a>';
const fmt=v=>v.toLocaleString("en-US");
let toastTimer;
function toast(s){txt("toast",s);$("toast").hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").hidden=true,2350);}
const on=(id,fn)=>$(id).addEventListener("click",fn);
const use=(id,name)=>html(id,ico(name));
const err=x=>{console.error(x);$("failure").hidden=false;txt("failure","运行图加载失败。请检查 web 目录与数据版本。 "+(x?.message||x));};
try{
const failed=await replayReady;
if(failed)throw failed;
const rail=new Railway(window.RAIL);
Stock.attach(rail);
const opts={labels:true,names:true,minor:true,cycle:false,through:false,roads:true,places:true,tracks:true,types:new Set(TYPES.map(t=>t.key))};
const schematic=new Scene($("scene"),rail,opts);
const plan=new PlatformPlan(rail,window.PLATFORM_LAYOUTS,window.PLATFORM_DATA);
const geometry=makeGeography(window.GEO,rail,plan);
const geographic=new GeoScene($("geographic"),rail,opts,geometry,window.LAND);
let scene=geographic,freight;
const small=matchMedia("(max-width:760px)");
const state={t:11*3600+20*60,speed:30,playing:false,loop:true,station:"武汉",tab:"all",tr:null,follow:false};
const data=rail.data;
const restoring=replayParams.has("time")&&/^\d{1,5}$/.test(replayParams.get("time"));
if(restoring)state.t=clamp(+replayParams.get("time"),0,86399);
if(rail.byStation[replayParams.get("station")]?.calls)state.station=replayParams.get("station");
const shortDate=data.date.slice(5).replace("-","月")+"日";
const shortN=n=>n==="楠姆庙"?"楠姆庙线路所":n.endsWith("向")?n.slice(0,-1)+"方向":n;
const stName=n=>n+"站";
const ep=tr=>esc(tr.start)+" → "+esc(tr.end);
const tours=rail.trains.filter(tr=>tr.tour).sort((a,b)=>a.from-b.from);
const tourLabel=tr=>tr.tour==="区间"?"区间车":tr.tour+"环线";
const tourStops=tr=>tr.stops.map(s=>esc(s[0])).join(" → ");
const routeLabels=(tr,s)=>{
  if(isHankouBypass(s))return ["京广正线 · 汉口站北侧绕行"];
  if(s.edge.data.afterStop)return ["武孝京广外绕线 · 汉口站开出"];
  if(!tr.tour)return trackLines(s);
  const bridge=bridgeName(s);
  if(bridge==="天兴洲长江大桥"){
    return s.n==="丹水池"?["丹水池联络线","滠口线路所","滠武线 · "+bridge]:
      ["滠武线 · "+bridge,"谌家矶线路所","丹水池联络线"];
  }
  if(bridge)return ["京广线 · "+bridge];
  if([s.n,s.dest].includes("楠姆庙"))return ["武汉站货车外绕线"];
  return trackLines(s);
};
const ntime=t=>hhmm(t)+(dayTag(t)?"<sup>"+dayTag(t)+"</sup>":"");
const activeTime=()=>Math.floor(state.t);
const menuNames=["layerMenu","picker","speedMenu","results","overlap","jump"];
const groups={layerMenu:"layers",picker:"chooseStation",speedMenu:"speed",results:"searchbox",overlap:"traffic",jump:"clock"};
function closeMenus(except){
  for(const m of menuNames)if(m!==except)$(m).hidden=true;
}
function toggle(id){
  const show=$(id).hidden;closeMenus();$(id).hidden=!show;
  $("tip").hidden=true;
  return show;
}
document.addEventListener("pointerdown",e=>{
  for(let m of menuNames)if(!$(m).hidden&&!$(m).contains(e.target)&&!$(groups[m]).contains(e.target))$(m).hidden=true;
  if(!$("overlap").contains(e.target))$("overlap").hidden=true;
});
document.querySelectorAll("[data-i]").forEach(el=>el.outerHTML=ico(el.dataset.i));
txt("day",data.date.replaceAll("-","."));
txt("weekday","周"+"日一二三四五六"[new Date(data.date+"T00:00:00Z").getUTCDay()]);
txt("shortDay",data.date.slice(5).replace("-","."));
const datePicker=$("scheduleDate");
function showDates(){
  datePicker.replaceChildren();
  for(const version of editions){
    const [day,phase]=version;
    const weekday="日一二三四五六"[new Date(day+"T00:00:00Z").getUTCDay()];
    datePicker.add(new Option(day.replaceAll("-",".")+" 周"+weekday+" · "+phase,keyOfEdition(version)));
  }
  datePicker.value=keyOfEdition(selectedEdition);
  datePicker.parentElement.title=selectedEdition[1]+" · 切换运行图日期";
  datePicker.parentElement.classList.toggle("localDate",localVersion);
}
async function refreshDates(){
  const list=(await LocalReplays.list()).filter(item=>/^\d{4}-\d{2}-\d{2}$/.test(item.date));
  const bundled=editions.filter(([, ,local])=>!local);
  editions.splice(0,editions.length,...bundled);
  for(const {date} of list)editions.push([date,"本地更新",true]);
  editions.sort((a,b)=>a[0].localeCompare(b[0]));
  if(localVersion&&!list.some(item=>item.date===data.date))changeDay(bundledDay(),false,true);
  else showDates();
  return list;
}
const bundledDay=()=>pinnedDays.includes(data.date)?data.date:pinnedDays.at(-1);
showDates();
datePicker.onchange=()=>{
  const [date,version]=datePicker.value.split("@");
  changeDay(date,version==="local");
};
function changeDay(date,local,replace=false){
  const url=new URL(location.href);
  url.searchParams.set("date",date);
  if(freight?.visible)url.searchParams.set("freight",freight.only?"only":"mixed");
  else url.searchParams.delete("freight");
  if(local)url.searchParams.set("version","local");else url.searchParams.delete("version");
  url.searchParams.set("time",activeTime());
  url.searchParams.set("speed",state.speed);
  url.searchParams.set("station",yardOpen?$("yardStation").value:state.station);
  url.searchParams.set("play",Number(state.playing));
  if(yardOpen){
    url.searchParams.set("span",document.querySelector('[data-hours][aria-pressed="true"]')?.dataset.hours||"1");
    url.searchParams.set("sources",Number($("sourcedOnly").checked));
    url.searchParams.set("expand",Number($("yardFull").getAttribute("aria-pressed")==="true"));
    url.searchParams.set("times",Number(!$("yardLine").hidden));
  }
  if(url.href===location.href)location.reload();
  else if(replace)location.replace(url.href);
  else location.assign(url.href);
}
window.addEventListener("pageshow",e=>{
  datePicker.value=keyOfEdition(selectedEdition);
  if(e.persisted)refreshDates().catch(()=>{});
});
txt("throughCount",data.through+" 趟");
$("throughCount").closest("label").hidden=!data.through;
html("legend",rail.types.map(t=>'<span><b style="--color:'+t.color+';--ink-day:'+t.ink+'"></b>'+t.name+'</span>').join("")+
  '<span class="stationLegend"><i class="hasCall"></i>有停站</span><span><i class="noCall"></i>停站待核</span>');
html("types",rail.types.map(t=>'<label><em style="--color:'+t.color+';--ink-day:'+t.ink+'"></em>'+t.name+'<input type="checkbox" checked data-type="'+t.key+'"></label>').join(""));
function themeIcon(){
  const light=isLight(),label=light?"切换深色界面":"切换浅色界面";
  $("theme").title=label;$("theme").setAttribute("aria-label",label);
  html("theme",light?'<i><svg viewBox="0 0 24 24" stroke="currentColor" fill="none"><path d="M20.7 13.3A9 9 0 0 1 10.6 3a9.1 9.1 0 1 0 10.1 10.3Z"/></svg></i>':
    '<i><svg viewBox="0 0 24 24" stroke="currentColor" fill="none"><circle cx="12" cy="12" r="4"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4M4 4l3 3m10 10 3 3M4 20l3-3M17 7l3-3"/></svg></i>');
  document.querySelector('meta[name="theme-color"]').content=light?"#ffffff":"#101b2a";
}
themeIcon();
on("theme",()=>{
  const theme=isLight()?"dark":"light";
  document.documentElement.dataset.theme=theme;
  try{localStorage.setItem("wuhan-theme",theme);}catch{}
  themeIcon();drawBins(true);paint(true);
});
const typesInput=k=>$("types").querySelector('[data-type="'+k+'"]');
function showTrainType(tr){
  opts.types.add(tr.type.key);typesInput(tr.type.key).checked=true;
  if(tr.pass&&!opts.through){opts.through=true;$("layerMenu").querySelector("[data-opt=through]").checked=true;toast("已显示过境推算列车");}
}
function refreshFilters(){
  if(state.tr&&(!opts.types.has(state.tr.type.key)||(state.tr.pass&&!opts.through)))backToBoard();
  txt("total",fmt(rail.trains.filter(tr=>(!tr.pass||opts.through)&&opts.types.has(tr.type.key)).length));
  $("total").previousElementSibling.textContent=opts.types.size===TYPES.length?"全日行程":"筛选行程";
  scene.transform();paint(true);
}
on("layers",()=>toggle("layerMenu"));
$("layerMenu").onchange=e=>{
  const a=e.target;
  if(a.dataset.type){if(a.checked)opts.types.add(a.dataset.type);else opts.types.delete(a.dataset.type);}
  else opts[a.dataset.opt]=a.checked;
  refreshFilters();
};
let dirty=true,prevSecond=-1,raf=0,active=[],lastTick=0,prevPaint=0;
let followBoard=true,boardRows=[],nextIndex=-1,rowH=46,first=-1,last=-1;
let multiOpen=false,yardOpen=false;
const stockPanel=makeStockPanel({rail,plan,$,modal,play,toTrain:(tr,n)=>{if(n)state.station=n;select(tr);},
  updated(tr){
    if(state.tr===tr&&$("stockDetails")){
      $("stockDetails").outerHTML=stockPanel.button(tr);
      $("stockDetails").onclick=()=>stockPanel.details(tr,state.station);
    }
    first=-1;yard.invalidateStock();paint(true);
  },
  toYard:visit=>{state.station=visit.name;pageMode("yard",true,visit.name);yard.focus(visit);}
});
on("stockList",()=>stockPanel.list(state.station));
on("stockYardList",()=>stockPanel.list($("yardStation").value));
const yard=makeYard({rail,plan,stockPanel,geometry,exportCsv:()=>dataPanel.csv(),$,ico,esc,modal,seek,play,paint,clock:()=>state.t,
  openTrain:(tr,t,n)=>{if(n)state.station=n;seek(t);select(tr,t);},openStation:choose});
const multi=makeBoards({rail,plan,bypass:yard.bypass,geo:geographic,$,ico,esc,modal,paint,clock:()=>state.t,
  showYard:n=>pageMode("yard",true,n),
  showEvent:rec=>{state.station=rec.name;seek(rec.t);select(rec.tr,rec.t);},
  showStation:n=>{choose(n);scene.center(...scene.nodes[n],Math.max(4,scene.scale));paint(true);},
  showTrain:tr=>select(tr)
});
function pageMode(mode,push=true,station){
  const show=mode===true,platform=mode==="yard";
  if(show||platform)freight?.close();
  if(show===multiOpen&&platform===yardOpen&&!station)return;
  closeMenus();stopFollow();$("tip").hidden=true;
  multiOpen=show;yardOpen=platform;$("mapPage").hidden=show||platform;$("boardsPage").hidden=!show;
  $("yardPage").hidden=!platform;
  const switchName=platform?"枢纽地图":"站台占用";
  html("platforms",ico(platform?"Map":"TrainTrack")+"<span>"+switchName+"</span>");
  $("platforms").title=switchName;$("platforms").setAttribute("aria-label",switchName);
  $("platforms").setAttribute("aria-controls",platform?"mapPage":"yardPage");
  const name=show?"枢纽地图":"多站看板";
  html("multi",ico(show?"Map":"PanelBottomClose")+"<span>"+name+"</span>");
  $("multi").title=name;$("multi").setAttribute("aria-label",name);
  $("multi").setAttribute("aria-controls",show?"mapPage":"boardsPage");
  if(push){
    const hash=show?"#boards":platform?"#platforms":"";
    const target=location.href.split("#")[0]+hash;
    try{history.pushState(null,"",target);}catch{location.hash=hash;}
  }
  multi.display(show);
  yard.display(platform,station);
  if(!show&&!platform)resize();
  lastTick=0;paint(true);
}
on("multi",()=>pageMode(!multiOpen));
on("platforms",()=>pageMode(yardOpen?false:"yard"));
on("stationYard",()=>pageMode("yard",true,state.station));
const readPage=()=>pageMode(location.hash==="#platforms"?"yard":location.hash==="#boards",false);
window.addEventListener("popstate",readPage);
function schedule(){if(!raf&&!document.hidden)raf=requestAnimationFrame(frame);}
function paint(all=false){dirty=true;if(all)prevSecond=-1;schedule();}
function tick(now){
  if(state.playing&&lastTick){
    state.t+=Math.max(0,now-lastTick)*.001*state.speed;
    if(state.t>=86400){
      if(state.loop){state.t%=86400;followBoard=true;if(multiOpen)multi.sync();}
      else {state.t=86399;state.playing=false;updateTransport();}
    }
  }
  lastTick=now;
}
function frame(now){
  raf=0;tick(now);
  if(dirty||now-prevPaint>=1000/(multiOpen?30:60)-.75){
    render();dirty=false;prevPaint=now;
  }
  if(state.playing)schedule();
}
function render(){
  const t=activeTime();
  if(yardOpen)yard.draw();
  else if(multiOpen)multi.draw();
  else {
    active=freight?.only?[]:rail.active(state.t,opts);
    scene.draw(active,state.tr,state.follow);
    freight?.render();
  }
  if(t===prevSecond)return;
  prevSecond=t;
  $("clock").querySelector("time").textContent=hms(t);
  $("scrub").value=t;$("scrub").setAttribute("aria-valuetext",hms(t));
  $("scrub").parentNode.style.setProperty("--frac",100*t/86399+"%");
  drawBins();
  if(multiOpen||yardOpen)return;
  const focus=state.tr&&active.find(x=>x.tr===state.tr);
  const d=active.reduce((a,p)=>a+(p.s.at?1:0),0);
  txt("moving",active.length-d);txt("dwelling",d);
  $("map").classList.toggle("day",opts.cycle&&t>=21600&&t<64800);
  $("map").classList.toggle("night",opts.cycle&&(t<21600||t>=64800));
  if(state.tr){
    detailClock(focus);
    if(state.follow&&!focus){stopFollow();toast("列车已驶出示意范围");}
  }else if(!freight?.visible)updateBoard();
  if(hover&&!$("tip").hidden)showTip(...hover);
}
function updateTransport(){
  const playing=state.playing;
  use("play",playing?"Pause":"Play");$("play").title=(playing?"暂停":"播放")+" (空格)";
  $("play").setAttribute("aria-label",playing?"暂停":"播放");
  txt("speedLabel",state.speed+"×");$("loop").setAttribute("aria-pressed",String(state.loop));
}
function play(value){
  if(state.playing===value)return;
  if(value&&state.t>=86399)state.t=0;
  state.playing=value;lastTick=performance.now();
  updateTransport();paint();
}
function seek(t,pause=true){
  if(pause)play(false);
  state.t=clamp(t,0,86399);lastTick=performance.now();followBoard=true;
  if(multiOpen)multi.sync();
  nextIndex=-1;prevSecond=-1;paint();
}
function step(n){seek(state.t+n);}
document.addEventListener("visibilitychange",()=>{lastTick=0;if(!document.hidden)paint(true);});
let histBin=-1;
function drawBins(force=false){
  const b=Math.floor(state.t/600);
  if(!force&&b===histBin)return;
  const can=$("activity"),w=can.clientWidth,h=can.clientHeight,ratio=Math.min(devicePixelRatio,2);
  if(!w||!h)return;
  histBin=b;can.width=Math.round(w*ratio);can.height=Math.round(h*ratio);
  const ctx=can.getContext("2d");ctx.scale(ratio,ratio);
  const bins=freight?.only?freight.bins:rail.bins;
  let peak=Math.max(1,...bins),unit=w/bins.length;
  bins.forEach((v,i)=>{
    let height=v?Math.max(1,v/peak*(h-3)):0;
    ctx.fillStyle=isLight()?(i<=b?"#5ba29f":"#c1cfd8"):(i<=b?"#318477":"#314b61");ctx.fillRect(i*unit,h-height,Math.max(1,unit*.73),height);
  });
}
$("speed").querySelector("span").id="speedLabel";
html("ticks",Array.from({length:13},(_,i)=>"<span>"+pad(i*2)+(innerWidth>1250?":00":"")+"</span>").join(""));
const speeds=[1,5,10,30,60,120,144,300,600];
if(speeds.includes(+replayParams.get("speed")))state.speed=+replayParams.get("speed");
html("speedMenu",speeds.map(v=>'<button data-speed="'+v+'">'+v+'×</button>').join(""));
on("speed",()=>{toggle("speedMenu");for(let b of $("speedMenu").children)b.classList.toggle("chosen",+b.dataset.speed===state.speed);});
on("speedMenu",e=>{if(e.target.dataset.speed){tick(performance.now());state.speed=+e.target.dataset.speed;updateTransport();closeMenus();paint();}});
on("loop",()=>{state.loop=!state.loop;updateTransport();toast(state.loop?"已开启全天循环":"播放到当日结束后暂停");});
on("play",()=>play(!state.playing));on("back",()=>step(-300));on("forward",()=>step(300));
let resume=false;
$("scrub").onpointerdown=()=>{resume=state.playing;play(false);};
$("scrub").oninput=e=>seek(+e.target.value);
const release=()=>{if(resume&&state.t<86399)play(true);resume=false;};
window.addEventListener("pointerup",release);window.addEventListener("pointercancel",release);
$("scrub").onpointermove=e=>{
  const r=e.target.getBoundingClientRect(),x=clamp(e.clientX-r.left,0,r.width);
  const t=Math.floor(x*86399/r.width),n=Math.floor(t/600);
  let p=$("preview");p.hidden=false;p.style.left=clamp(x,53,r.width-53)+"px";
  p.textContent=hms(t)+" · "+(freight?.only?freight.bins[n]+" 条货运记录 / 10 分":rail.bins[n]+" 次 / 10 分");
};
$("scrub").onpointerleave=()=>$("preview").hidden=true;
on("clock",()=>{if(toggle("jump")){$("timeinput").value=hms(state.t);$("timeinput").focus();}});
$("jump").onsubmit=e=>{e.preventDefault();const a=$("timeinput").value.split(":").map(Number);seek(a[0]*3600+a[1]*60+(a[2]||0));closeMenus();};
html("presets",[0,7,12,18].map(t=>'<button type="button" data-h="'+t+'">'+pad(t)+':00</button>').join(""));
on("presets",e=>{if(e.target.dataset.h){seek(3600*e.target.dataset.h);closeMenus();}});
function panel(open){
  $("side").hidden=!open;
  use("panel",open?"PanelRightClose":"PanelRightOpen");
  $("panel").title=open?"收起侧栏":"展开侧栏";$("panel").setAttribute("aria-label",$("panel").title);
  if(open&&small.matches){
    if(!$("mobileClose")){
      let b=document.createElement("button");b.id="mobileClose";b.innerHTML=ico("X");b.setAttribute("aria-label","关闭侧栏");
      b.onclick=()=>panel(false);$("side").appendChild(b);
    }
  }
  first=-1;nextIndex=-1;paint(true);
}
on("panel",()=>panel($("side").hidden));
function initialView(){
  if(scene.geo)scene.reset();
  else if(small.matches&&scene.w<600)scene.center(562,340,1120/690);
  else scene.reset();
}
function setMode(real,initial=false){
  if(!initial&&scene.geo===real)return;
  closeMenus();$("tip").hidden=true;
  scene=real?geographic:schematic;
  $("map").classList.toggle("geoview",real);
  $("real").setAttribute("aria-pressed",String(real));
  $("diagram").setAttribute("aria-pressed",String(!real));
  $("geographic").hidden=!real;$("scene").hidden=real;
  scene.select(state.tr?null:state.station,state.tr);
  scene.resize();initialView();
  if(!initial){
    try{localStorage.setItem("wuhan-base",real?"geo":"diagram");}catch{}
    if(state.follow)scene.scale=real?5:1.75;
    else if(real&&state.tr)scene.fitJourney(state.tr);
    paint(true);
  }
}
on("real",()=>setMode(true));on("diagram",()=>setMode(false));
on("network",()=>{stopFollow();geographic.all();paint();});
small.addEventListener("change",()=>{
  panel(!small.matches);scene.resize();
  if(freight?.visible)freight.fit();else if(!state.follow)initialView();
});
function choose(n){
  freight?.close();
  pageMode(false);
  closeMenus();stopFollow();state.station=n;state.tr=null;state.tab="all";
  $("board").hidden=false;$("detail").hidden=true;
  panel(true);scene.select(n,null);
  const [x,y]=scene.nodes[n];
  scene.transform();
  if(scene.geo||scene.scale!==1||scene.w<500)scene.center(x,y,Math.max(scene.scale,scene.w<500?2.2:1));
  loadBoard();paint(true);
}
function backToBoard(){
  state.tr=null;stopFollow();$("board").hidden=false;$("detail").hidden=true;
  scene.select(state.station,null);scene.transform();loadBoard();paint(true);
}
function loadBoard(){
  const n=state.station,st=rail.byStation[n];
  txt("stationName",stName(n));
  html("stationTotal",st.calls.length?'全日 <b>'+st.calls.length+'</b> 站次':"待核实");
  $("stationPassages").hidden=!st.passes.length;
  txt("stationPassages","站内通过 · 推算 "+st.passes.length+" 次　›");
  $("hankouList").hidden=n!=="汉口";
  if(n==="汉口")txt("hankouList","京广正线 · 站外通过约 "+yard.bypass.length+" 次　›");
  for(const b of $("tabs").children)b.classList.toggle("active",b.dataset.tab===state.tab);
  txt("direction",({arr:"来自",dep:"开往",all:"来自 / 开往"})[state.tab]);
  followBoard=true;
  boardRows=st[state.tab];first=-1;last=-1;nextIndex=-1;
  rowH=parseFloat(getComputedStyle(document.body).getPropertyValue("--row"));
  $("rows").style.height=boardRows.length?rowH*boardRows.length+"px":"100%";
  html("rows",boardRows.length?"":'<div class="empty">暂未匹配到当天的客运停站<br>该站保留在路网中，开行情况待核实</div>');
  $("now").disabled=!boardRows.length;
  updateBoard(true);
}
function updateBoard(force=false){
  if(state.tr||$("side").hidden)return;
  let n=firstAt(boardRows,activeTime());
  if(n!==nextIndex||force){
    nextIndex=n;
    const st=rail.byStation[state.station];
    txt("boardfoot","");
    html("boardfoot",'<span>到达 '+st.arr.length+' · 出发 '+st.dep.length+'</span><span>'+(boardRows.length?(n===boardRows.length?"今日已结束":"剩余 "+(boardRows.length-n)+" 次"):"当日计划待核")+'</span>');
    if(followBoard)$("scroll").scrollTop=Math.max(0,n-1)*rowH;
    first=-1;visibleRows();
  }
}
function visibleRows(){
  if(!boardRows.length||state.tr||$("side").hidden)return;
  const scroll=$("scroll"),a=Math.max(0,Math.floor(scroll.scrollTop/rowH)-3),b=Math.min(boardRows.length,Math.ceil((scroll.scrollTop+scroll.clientHeight)/rowH)+4);
  if(a===first&&b===last)return;
  first=a;last=b;
  let str="";
  for(let i=a;i<b;i++){
    const {t,tr,kind,code}=boardRows[i],arr=kind==="arr";
    const stock=Stock.get(tr),label=stock.known?(stock.dated?"":"≈")+stock.model:"";
    str+='<button class="boardrow '+(i===nextIndex?"next":i<nextIndex?"past":"")+'" data-row="'+i+'" style="top:'+i*rowH+'px" title="'+esc(tr.name+" · "+ep(tr)+" · "+Stock.get(tr).text)+'"><time>'+hhmm(t)+'</time><b class="'+(code.length>7?"long":"")+'"'+(label?' data-model="'+esc(label)+'"':'')+'>'+esc(code)+'</b><span class="tag '+kind+'">'+(arr?"到":"发")+'</span><span class="dest">'+(tr.uncertain?"开行待核 · ":"")+esc(arr?tr.start:tr.end)+'</span></button>';
  }
  html("rows",str);
}
$("scroll").addEventListener("scroll",visibleRows,{passive:true});
for(const ev of ["wheel","touchstart","keydown","pointerdown"])$("scroll").addEventListener(ev,()=>followBoard=false,{passive:true});
on("now",()=>{followBoard=true;updateBoard(true);});
on("rows",e=>{let btn=e.target.closest("[data-row]");if(btn){let rec=boardRows[btn.dataset.row];select(rec.tr,rec.t);}});
on("tabs",e=>{if(e.target.dataset.tab){state.tab=e.target.dataset.tab;loadBoard();}});
function pick(){
  let str="";
  for(const available of [true,false]){
    str+="<h3>"+(available?"当日站次":"未匹配停站 · 待核实")+"</h3>";
    for(let n of rail.stations){
      const count=rail.byStation[n].calls.length;
      if(!!count!==available)continue;
      str+='<button data-n="'+esc(n)+'" class="'+(state.station===n?"chosen":"")+'">'+esc(n)+'<small>'+(count||"—")+'</small></button>';
    }
  }
  html("picker",str);toggle("picker");
}
function zoomBypass(v){
  select(v.tr,v.t);seek(v.t);
  if(!scene.geo)setMode(true);
  if(small.matches)panel(false);
  scene.center(...geometry.nodes.汉口,Math.max(16,Math.min(36,scene.w/38)/scene.fit));paint(true);
}
on("stationPassages",()=>{
  pageMode("yard",true,state.station);
  yard.passRoster();
});
on("hankouList",()=>{
  play(false);
  const inside=rail.byStation.汉口.passes.length;
  const rows=yard.bypass.slice().sort((a,b)=>a.t-b.t);
  modal("汉口站北侧 · 京广正线",'<p>按当日距站心最近点的推算时刻排列，站外列车不占用客站站台。本版另有 '+inside+' 组站内通过。武孝京广外绕线连接城际场，走该线的停站列车另计。</p>'+
    '<div id="roster">'+rows.map((v,i)=>'<button data-bypass="'+i+'"><b>'+esc(v.code)+'</b><time>约 '+hhmm(v.t)+'</time><span>'+v.from+' → '+v.to+'</span><small>地图</small></button>').join("")+'</div>');
  $("roster").scrollTop=Math.max(0,firstAt(rows,state.t)-1)*40;
  $("roster").onclick=e=>{const b=e.target.closest("button");if(b){$("dialog").close();zoomBypass(rows[b.dataset.bypass]);}};
});
on("chooseStation",pick);
on("picker",e=>{let btn=e.target.closest("[data-n]");if(btn)choose(btn.dataset.n);});
let selectedTime=null,detailStep=-2;
const inDay=t=>t!=null&&t>=0&&t<86400;
function jumpTime(tr){
  if(inDay(selectedTime))return selectedTime;
  const a=tr.calls.flatMap(c=>[c.a,c.b]).find(inDay);
  return a??clamp(tr.from,0,86399);
}
function select(tr,when=null){
  freight?.close();
  if(!tr)return;
  pageMode(false);
  closeMenus();stopFollow();showTrainType(tr);state.tr=tr;selectedTime=when;detailStep=-2;
  $("board").hidden=true;$("detail").hidden=false;panel(true);scene.select(null,tr);
  if(scene.geo)scene.fitJourney(tr);
  const go=jumpTime(tr);
  const bypass=tr.hankou==="北侧绕行"&&yard.bypass.find(v=>v.tr===tr);
  const passage=rail.byStation[state.station].passes.find(b=>b.tr===tr)||
    (tr.pass&&rail.stations.map(n=>rail.byStation[n].passes.find(b=>b.tr===tr)).find(Boolean));
  let str='<div class="dheader"><button id="return">'+ico("ArrowLeft")+'车站到发</button><small>'+esc(tr.day.slice(5).replace("-","月"))+'日始发</small></div>'+
    '<div class="dtop"><h2>'+esc(tr.name)+'</h2><span class="tag" style="color:'+tr.color+';background:'+tr.color+'17">'+(tr.uncertain?"开行待核":tr.tour?tourLabel(tr):tr.pass?"过境推算":tr.type.name)+'</span></div>'+
    (tr.uncertain?'<div class="tripnote">'+esc(tr.uncertain)+'</div>':"")+
    stockPanel.button(tr)+
    '<div class="endpoints">'+(tr.tour?tourStops(tr):esc(tr.start)+ico("ArrowRight")+esc(tr.end))+'</div><div class="status" id="where"></div>'+
    '<div class="dbtns"><button id="goto">'+ico("Clock3")+'跳至 '+hhmm(go)+'</button><button id="follow" class="primary"></button></div>'+
    '<button id="showRoute">'+ico("Route")+'查看图内走线'+ico("ChevronRight")+'</button>'+
    (passage?'<button id="seePass">'+esc(passage.name)+'站通过 · 约 '+hms(passage.t)+ico("ArrowUpRight")+'</button>':"")+
    (bypass?'<button id="seeBypass">汉口站北侧绕行 · 约 '+hhmm(bypass.t)+ico("ArrowUpRight")+'</button>':"")+
    '<div class="triprow cols"><span>全程 '+tr.stops.length+' 站</span><span>到达</span><span>开车</span></div><div class="triplist" id="triplist">';
  tr.stops.forEach(([name,a,b,local,code,terminal],k)=>{
    const t=[a,b].find(inDay),enabled=t!=null;
    const c=plan.get(tr,k);
    let label="";
    if(c){
      const layout=plan.stations[name].layout;
      const field=PlatformPlan.field(layout,c.face);
      const face=c.face?(layout.numbered?"":"暂编 ")+c.face+"台":"";
      const text=[field,face,PlatformPlan.label(c)].filter(Boolean).join(" ");
      label='<small class="platformTag" title="查看本站站台占用">'+esc(text)+'</small>';
    }
    str+='<button class="triprow '+(local?"local":"")+'" data-k="'+k+'" '+(enabled?'title="跳转至 '+hhmm(t)+'"':'disabled')+'><span class="name">'+esc(name)+((code||terminal)&&tr.codes.length>1&&local?'<small>'+esc(code||terminal)+'</small>':"")+label+'</span><time>'+ntime(a)+'</time><time>'+ntime(b)+'</time></button>';
  });
  const src={compass:"车次罗盘",gtfs:"铁路 GTFS",newcity:"新城快线公告",panorama:"中国铁路全景",railgo:"RailGo"}[tr.src]||tr.src;
  str+='</div><div class="tripnote">'+esc(src)+(data.corrections&&tr.codes.includes("Z138")?" · 已补正市外时刻":"")+' · '+(tr.corridor?"按反向动卧区间用时估算，未取得市内通过时刻":tr.adjacent?"市内停站在相邻日期，当天仅显示推算经过区间":tr.pass?"武汉境内仅推算通过，不计作停站":"亮点为市内停站，点击可跳转时刻")+'</div>';
  html("detail",str);
  $("stockDetails").onclick=()=>stockPanel.details(tr,state.station);
  on("return",backToBoard);
  if(bypass)on("seeBypass",()=>zoomBypass(bypass));
  if(passage)on("seePass",()=>{
    pageMode("yard",true,passage.name);
    yard.showPass(passage);
  });
  on("showRoute",()=>routeDialog(tr));
  on("goto",()=>{seek(go);if(small.matches)panel(false);});
  on("follow",()=>{
    if(state.follow){stopFollow();paint();return;}
    if(!rail.locate(tr,state.t)||state.t>=tr.to)seek(Math.max(0,tr.from));
    state.follow=true;$("scene").style.willChange="transform";scene.scale=Math.max(scene.geo?5:1.75,scene.scale);
    if(small.matches)panel(false);
    $("stopFollow").hidden=false;$("stopFollow").querySelector("span").textContent="跟随 "+tr.name;
    setFollowText();play(true);paint(true);
  });
  on("triplist",e=>{
    const row=e.target.closest("button[data-k]");if(!row||row.disabled)return;
    const [,a,b]=tr.stops[+row.dataset.k];let t=[a,b].find(inDay);
    if(e.target.classList.contains("platformTag")){
      const visit=plan.get(tr,+row.dataset.k);
      pageMode("yard",true,visit.name);
      yard.focus(visit);return;
    }
    if(inDay(b)&&e.target===row.lastElementChild)t=b;
    if(inDay(t))seek(t);
  });
  setFollowText();refreshFilters();
  detailClock(rail.locate(tr,state.t));
  const firstLocal=tr.stops.findIndex(s=>s[3]);
  if(firstLocal>0)$("triplist").scrollTop=(firstLocal-1)*40;
}
function setFollowText(){if($("follow"))html("follow",ico(state.follow?"X":"LocateFixed")+(state.follow?"取消跟随":"跟随列车"));}
function stopFollow(){
  if(!state.follow)return;
  state.follow=false;$("scene").style.willChange="";$("stopFollow").hidden=true;setFollowText();
}
on("stopFollow",()=>{stopFollow();if(freight?.visible)freight.fit();else scene.reset();paint();});
function detailClock(p){
  const tr=state.tr,t=state.t;
  let headline="",sub="",idx=-1;
  if(!p){
    headline=t<tr.from?"尚未进入示意范围":t>tr.to?"已离开示意范围":"当前在示意范围外";
    sub="图内时段 "+ntime(tr.from)+" – "+ntime(tr.to)+(tr.pass?" · 推算":"");
  }else{
    const {s}=p;
    let a=tr.stops.findIndex(x=>x[1]!=null&&x[1]>=t);
    idx=s.at&&s.stop?s.stop.k:a;
    if(s.at){
      headline=esc(s.n)+(s.stop?.b==null?" · 终到":" · 停站中");
      const code=s.stop&&rail.eventCode(tr,s.stop.k,"dep");
      sub=s.stop?.b!=null?"计划 "+hhmm(s.b)+" 开"+(code&&code!==s.code?" · 开出车次 "+esc(code):""):"计划 "+hhmm(s.a)+" 到达";
    }else{
      headline=esc(s.code)+" · "+shortN(s.n)+" → "+shortN(s.dest);
      sub="位置推算"+(a>=0?" · 下一停站 "+esc(tr.stops[a][0])+" "+ntime(tr.stops[a][1]):"");
    }
  }
  const line=p&&!p.s.at?routeLabels(tr,p.s).join(" / "):"";
  const label="<strong>"+headline+"</strong><small>"+sub+"</small>"+(line?'<small>推定线路 · '+esc(line)+'</small>':"");
  if($("where").dataset.label!==label){$("where").dataset.label=label;html("where",label);}
  if(idx!==detailStep){
    const list=$("triplist");list.querySelector(".active")?.classList.remove("active");
    if(idx>=0){
      list.children[idx].classList.add("active");
      if(state.follow||detailStep===-2)list.scrollTop=Math.max(0,40*idx-list.clientHeight/2+22);
    }
    detailStep=idx;
  }
}
let matches=[],resultKey=0;
function search(){
  const input=$("search"),q=input.value.trim().toUpperCase().replace(/\s+/g,"").replace(/站$/,"");
  closeMenus();let str="";matches=[];resultKey=0;
  if(!q)return;
  const cargoResults=()=>{
    for(const f of freight.search(q)){
      str+='<button data-find="'+matches.length+'"><b class="fc-search">'+esc(f.title)+'</b><small>货运 · '+esc(f.desc)+'</small></button>';
      matches.push({freight:f});
    }
  };
  if(freight.only){
    cargoResults();
    html("results",str||'<div class="empty">未找到货运车次或站点</div>');
    $("results").hidden=false;$("results").firstElementChild?.classList.add("on");$("results").scrollTop=0;return;
  }
  const stations=rail.stations.filter(n=>n.includes(q)).sort((a,b)=>Number(b===q)-Number(a===q));
  for(let name of stations){
    const n=rail.byStation[name].calls.length;
    str+='<button data-find="'+matches.length+'"><strong>'+esc(stName(name))+'</strong><small>'+(n?n+" 站次":"停站待核")+'</small></button>';matches.push({name});
  }
  let list=rail.trains.filter(tr=>tr.name.includes(q)||(tr.tour&&("武汉旅游环线"+tourLabel(tr)).includes(q))).sort((a,b)=>
    Number(b.codes.includes(q))-Number(a.codes.includes(q))||Number(b.codes.some(c=>c.startsWith(q)))-Number(a.codes.some(c=>c.startsWith(q)))||a.from-b.from);
  for(let tr of list.slice(0,60)){
    const extra=tr.uncertain?"开行待核":tr.tour?tourLabel(tr)+" · "+hhmm(tr.from)+" 开":(tr.pass?"过境推算 · ":"")+tr.day.slice(5)+" 始发";
    str+='<button data-find="'+matches.length+'"><b class="traincode" style="color:'+tr.color+'">'+esc(tr.name)+'</b><small>'+ep(tr)+' · '+extra+'</small></button>';
    matches.push({tr});
  }
  cargoResults();
  for(let pending of data.pending)if(pending.code.includes(q))str+='<div class="empty">'+esc(pending.code+" "+pending.from+" → "+pending.to)+'<br>已公告加开，时刻待核，暂未纳入回放</div>';
  if(list.length>60)str+='<h3>仅显示前 60 条，可继续输入车次</h3>';
  html("results",str||'<div class="empty">未找到匹配的车次或市内车站</div>');
  $("results").hidden=false;$("results").firstElementChild?.classList.add("on");$("results").scrollTop=0;
}
function openResult(i){
  let m=matches[i];if(!m)return;
  $("search").value="";$("search").blur();closeMenus();if(m.freight){freight.activate(m.freight);return;}m.tr?select(m.tr):choose(m.name);
}
$("search").oninput=search;$("search").onfocus=search;
$("search").onkeydown=e=>{
  if(e.isComposing)return;
  if(e.key==="Enter"){openResult(resultKey);e.preventDefault();}
  if(e.key==="Escape"){$("search").blur();closeMenus();}
  if(["ArrowDown","ArrowUp"].includes(e.key)&&matches.length){
    e.preventDefault();
    let a=$("results").children;a[resultKey]?.classList.remove("on");
    resultKey=(resultKey+(e.key==="ArrowDown"?1:-1)+matches.length)%matches.length;
    a[resultKey]?.classList.add("on");a[resultKey]?.scrollIntoView({block:"nearest"});
  }
};
on("results",e=>{const b=e.target.closest("[data-find]");if(b)openResult(+b.dataset.find);});
let hover=null;
const canvas=$("traffic");
function coords(e){let r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];}
function showTip(x,y){
  if(pointers.size||!$("overlap").hidden)return;
  const cargo=freight.hit(x,y);
  const hit=cargo||(freight.only?null:scene.hit(x,y)),tip=$("tip");
  canvas.style.cursor=hit?"pointer":"";
  if(!hit){tip.hidden=true;return;}
  let line,extra;
  if(cargo){
    const e=cargo.event;
    line=e?esc(e.code||e.kind)+" · "+esc(freight.label(e.origin,e.date))+" → "+esc(freight.label(e.destination,e.date)):esc(freight.label(cargo.station))+" · 货运";
    extra=e?e.type+" · "+e.time+" "+esc(freight.label(e.station,e.date))+esc(e.action)+" · 记录时点":"查看站场到发";
  }
  else if(hit.p){let {tr,s}=hit.p;line=esc(s.code)+"　"+ep(tr);extra=shortN(s.n)+" → "+shortN(s.dest)+(isHankouBypass(s)?" · 汉口站北侧京广正线":"")+" · 位置推算";}
  else if(hit.group){line=esc(hit.name)+" · "+hit.group.length+" 趟在站";extra=hit.group.map(p=>esc(p.s.code)).slice(0,5).join("、");}
  else {line=stName(hit.name);const v=rail.byStation[hit.name].calls.length;extra=v?"全日 "+v+" 站次 · 查看到发":"当日停站待核";}
  if(!cargo&&hit.p)extra+="<br>"+esc(Stock.get(hit.p.tr).text);
  tip.innerHTML="<strong>"+line+"</strong><div>"+extra+"</div>";tip.hidden=false;
  const r=canvas.getBoundingClientRect();
  tip.style.left=clamp(r.left+x+13,4,innerWidth-tip.offsetWidth-6)+"px";
  tip.style.top=(y+r.top-tip.offsetHeight>5?y+r.top-tip.offsetHeight-10:y+r.top+14)+"px";
}
function hitAt(x,y){
  const cargo=freight.hit(x,y);
  if(cargo){$("tip").hidden=true;freight.activate(cargo);return;}
  const hit=freight.only?null:scene.hit(x,y);
  $("tip").hidden=true;
  if(!hit){if(small.matches)panel(false);return;}
  if(hit.p){select(hit.p.tr);return;}
  if(hit.group){
    const list=hit.group;
    html("overlap","<h3>"+hit.name+" · 当前停靠</h3>"+list.map(p=>'<button data-key="'+p.tr.key+'"><b class="traincode">'+esc(p.s.code)+'</b><small>'+esc(p.tr.end)+" · "+(p.s.stop?.b!=null?hhmm(p.s.b)+" 开":"终到")+'</small></button>').join(""));
    let box=$("overlap");box.hidden=false;
    box.style.left=clamp(x+11,5,scene.w-box.offsetWidth-5)+"px";box.style.top=clamp(y,5,scene.h-box.offsetHeight-5)+"px";return;
  }
  choose(hit.name);
}
on("overlap",e=>{let b=e.target.closest("[data-key]");if(b)select(rail.trains[b.dataset.key]);});
const pointers=new Map();let drag=false,start=null,pinch=null;
function pinchData(){const [[x,y],[a,b]]=Array.from(pointers.values());return [(x+a)/2,(y+b)/2,Math.hypot(x-a,y-b)];}
canvas.onpointerdown=e=>{
  if(e.button!==0)return;
  canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,coords(e));$("tip").hidden=true;
  if(pointers.size===1){drag=false;start=coords(e);}else{drag=true;pinch=pinchData();}
};
canvas.onpointermove=e=>{
  const [x,y]=coords(e);
  if(!pointers.has(e.pointerId)){if(e.pointerType==="mouse"){hover=[x,y];showTip(x,y);}return;}
  let old=pointers.get(e.pointerId);pointers.set(e.pointerId,[x,y]);
  if(!drag&&Math.hypot(start[0]-x,start[1]-y)<4)return;
  drag=true;canvas.classList.add("drag");stopFollow();
  if(pointers.size>=2){
    const next=pinchData();if(pinch&&pinch[2]>0){scene.dx+=next[0]-pinch[0];scene.dy+=next[1]-pinch[1];scene.zoom(next[2]/pinch[2],next[0],next[1]);}pinch=next;
  }else{scene.networkView=false;scene.dx+=x-old[0];scene.dy+=y-old[1];scene.transform();}
  paint();
};
function up(e){
  if(!pointers.delete(e.pointerId))return;
  if(!drag&&e.type==="pointerup")hitAt(...coords(e));
  if(pointers.size<2)pinch=null;
  if(!pointers.size)canvas.classList.remove("drag");
}
canvas.onpointerup=up;canvas.onpointercancel=up;canvas.onlostpointercapture=up;
canvas.onpointerleave=()=>{hover=null;$("tip").hidden=true;};
canvas.addEventListener("wheel",e=>{e.preventDefault();scene.zoom(Math.exp(-clamp(e.deltaY,-200,200)*.0018),...coords(e));$("tip").hidden=true;paint();},{passive:false});
function zoom(f){scene.zoom(f);paint();}
on("plus",()=>zoom(1.28));on("minus",()=>zoom(1/1.28));on("reset",()=>{stopFollow();if(freight?.visible)freight.fit();else scene.reset();paint();});
function modal(title,content){
  closeMenus();$("tip").hidden=true;
  html("modal",'<div class="mhead"><h2>'+title+'</h2><button id="closeDialog" aria-label="关闭">'+ico("X")+'</button></div>'+content);
  on("closeDialog",()=>$("dialog").close());
  $("dialog").showModal();$("dialog").scrollTop=0;
}
const dataPanel=makeDataPanel({rail,plan,yard,$,modal,esc,changeDay,refreshDates,bundledDay});
function openTours(){
  const card=tr=>'<button data-tour="'+tr.key+'"><span class="tourNumber">'+esc(tr.name)+'</span><b>'+tourLabel(tr)+'</b><time>'+
    hhmm(tr.from)+' – '+hhmm(tr.to)+'</time><span class="tourStops">'+tourStops(tr)+'</span>'+ico("ChevronRight")+'</button>';
  const complete=tours.filter(tr=>tr.tour!=="区间"),short=tours.filter(tr=>tr.tour==="区间");
  if(!tours.length){modal("武汉旅游环线","<p>所选日期未收录旅游环线时刻。</p>");return;}
  modal("武汉旅游环线",'<p>'+data.date+' 客运计划。选择一趟列车，跳到发车时刻并在地图上高亮全程。</p>'+
    '<div id="tourList">'+(complete.length?'<h3>整圈 · 两次跨越长江</h3>'+complete.map(card).join(""):"")+
    (short.length?'<h3>区间 · 武昌南环线</h3>'+short.map(card).join(""):"")+'</div>'+
    '<p>整圈列车经武汉长江大桥和天兴洲长江大桥。青山段按武汉站货车外绕线绘制，绕开武汉站。选车后点击「查看图内走线」可逐段定位。</p>'+
    '<p>通过时间及具体股道为推算。'+link("docs/旅游环线.md","查看线路依据")+'</p>');
  $("tourList").onclick=e=>{
    const b=e.target.closest("[data-tour]");if(!b)return;
    const tr=rail.trains[+b.dataset.tour];
    $("dialog").close();seek(tr.from);select(tr,tr.from);
    if(!scene.geo)initialView();
    if(small.matches){panel(false);if(scene.geo)scene.fitJourney(tr);}
    paint(true);
  };
}
$("tours").hidden=!tours.length;
on("tours",openTours);
function routeDialog(tr){
  play(false);
  const legs=tr.sections.filter(s=>!s.at);
  const total=legs.reduce((a,s)=>a+s.edge.length/5,0);
  let list="";
  legs.forEach((s,i)=>{
    const jumpable=s.b>0&&s.a<86400;
    list+='<button class="segment" data-leg="'+i+'" '+(jumpable?'':'disabled')+'>'+
      '<strong>'+esc(shortN(s.n))+' → '+esc(shortN(s.dest))+'</strong>'+
      '<span>'+esc(routeLabels(tr,s).join(" → "))+'</span>'+
      '<small>'+(s.edge.length/5).toFixed(1)+' km　'+(s.start?"":"约 ")+ntime(s.a)+' – '+(s.end?"":"约 ")+ntime(s.b)+'</small>'+ico("ChevronRight")+'</button>';
  });
  const notes=tr.tour?tourLabel(tr)+"　"+tourStops(tr)+"。"+(tr.tour==="区间"?"本趟只在武昌与武汉东之间运行，全程不过江。":"青山段经武汉站货车外绕线，绕开武汉站。武昌东、楠姆庙线路所、丹水池和汉西只通过。")+
    (tr.stops.at(-1)[5]?" 汉口开出为 Y720，武汉东终到记录为 Y717，实际换号点待核。":""):
    tr.corridor?"按公开的武孝、京广、武咸和武九方向还原。万州北至南京南之间参照反向 D986 分段估时，市内通过时刻误差可能较大。":tr.adjacent?"市内停站在回放日期以外。按相邻日停站推算当天经过区间。":tr.pass?"没有市内营业停站，走线与时间均按市外时刻和里程估算。":"停站按计划到发。经过车站附近并不表示在该站停车。所列为根据相邻客站、方向与轨道连通关系推定的走线。";
  modal(esc(tr.name)+" · 图内走线",'<p>'+notes+'</p><p>共 '+legs.length+' 段，图内约 '+total.toFixed(1)+' 公里。点击区间跳转到该段中途，查看地图位置。图边为展示范围，非行政边界。</p><div id="routeList">'+list+'</div><p>同一走廊中可能有多条平行线或联络线，具体进路和通过时间未获铁路调度资料确认。</p>');
  $("routeList").onclick=e=>{
    const b=e.target.closest("[data-leg]");if(!b||b.disabled)return;
    const s=legs[b.dataset.leg],t=clamp(Math.floor((s.a+s.b)/2),0,86399);
    $("dialog").close();stopFollow();seek(t);
    if(small.matches)panel(false);
    if(!scene.geo)setMode(true);
    const p=rail.locate(tr,t);
    if(p){const [x,y]=scene.pos(p);scene.center(x,y,Math.max(4.4,scene.scale));}
    paint(true);
  };
}
function catalog(mode){
  // Use a frozen moment while a train is being chosen, including at high speeds.
  play(false);render();
  const label={all:"全日行程",run:"运行中",stop:"停站中"}[mode];
  const entries=mode==="all"?rail.trains.filter(tr=>(!tr.pass||opts.through)&&opts.types.has(tr.type.key))
    .sort((a,b)=>a.from-b.from).map(tr=>({tr,info:(tr.pass?"推算 ":"")+hhmm(tr.from)+" – "+hhmm(tr.to)})):
    active.filter(p=>!!p.s.at===(mode==="stop")).map(({tr,s})=>({tr,info:s.at?s.n+" · "+(s.stop?.b!=null?hhmm(s.b)+" 开":"终到"):shortN(s.n)+" → "+shortN(s.dest)}));
  modal(label+" · "+fmt(entries.length),'<p>'+data.date+" "+hms(state.t)+"　"+(mode==="all"?"按进入图面的时间排序":"已暂停回放，按图层筛选")+'</p><div id="catalog"></div>');
  const list=$("catalog");
  let next=0;
  function more(){
    list.querySelector(".more")?.remove();
    const rows=entries.slice(next,next+75);next+=rows.length;
    list.insertAdjacentHTML("beforeend",rows.map(({tr,info})=>'<button data-tr="'+tr.key+'"><b style="color:'+tr.color+'">'+esc(tr.name)+'</b><span>'+ep(tr)+'</span><small>'+esc(info)+'</small></button>').join("")+
      (next<entries.length?'<button class="more">继续加载</button>':!next?'<div class="empty">当前筛选下没有对应的行程</div>':""));
  }
  more();
  list.onclick=e=>{
    const b=e.target.closest("button");
    if(b?.classList.contains("more"))more();
    else if(b?.dataset.tr){$("dialog").close();select(rail.trains[b.dataset.tr]);}
  };
  list.onscroll=()=>{if(next<entries.length&&list.scrollTop+list.clientHeight>list.scrollHeight-120)more();};
}
on("movingList",()=>catalog("run"));on("dwellingList",()=>catalog("stop"));on("allList",()=>catalog("all"));
$("dialog").onclick=e=>{if(e.target===$("dialog"))$("dialog").close();};
on("help",()=>{
  const src=data.sources;
  modal("回放说明与数据来源",'<p>'+data.date+' 客运计划 · 数据截至 '+data.asof+'，均为北京时间。箭头代表正在运行的列车，站旁金色数字表示当前停靠数量。圆形表示当日有客运停站，空心方框表示未核实当日停站。点击车次、车站或停站数量可查看详情。</p>'+
    '<p>顶部日期可切换内置版本和本地更新版。点「数据」可联网更新指定日期并保存，或离线导出 GTFS、GeoJSON、CSV 和回放备份。当前为'+selectedEdition[1]+'。乘车日期与列车始发日期可能不同，跨日列车保留原始开行日。</p>'+
    '<h3>多站看板与旅游环线</h3><p>点击顶部「多站看板」后可勾选车站、隐藏站区地图或筛选到发。各站共用回放时钟，单独滚动某站后可点准星恢复跟随，点「当前时刻」可同时恢复全部车站。点击时刻行可跳到该次到发并打开主图。看板展示有市内停靠的列车，不受主图图层筛选影响。点击顶部粉色线路图标可选择旅游环线的整圈或区间车次。</p>'+
    '<h3>浏览运行图</h3><p>右上角切换地理图或示意图。地理图默认聚焦主城，右下角网络按钮可查看所有线路。滚轮或双指缩放，拖动平移。点击列车后可查看图内走线，并按区间跳转。点击时钟可输入时间。时间轴每根柱表示 10 分钟内全市计划到达和出发次数。到发板手动翻页后，点「当前时刻」恢复自动滚动。</p>'+
    '<p>地图及轨道 © '+link("https://www.openstreetmap.org/copyright","OpenStreetMap contributors")+' · ODbL 1.0。离线地物已简化，同站的多条平行股道归并到一个站标。车标颜色代表车种，线路颜色用于区分通道。</p>'+
    '<p><kbd>空格</kbd> 播放 / 暂停　<kbd>←</kbd><kbd>→</kbd> ±5 分钟　<kbd>/</kbd> 搜索<br><kbd>+</kbd><kbd>−</kbd> 缩放　<kbd>0</kbd> 复位　<kbd>F</kbd> 全屏　<kbd>Esc</kbd> 返回</p>'+
    '<h3>站台占用</h3><p>顶部「站台占用」可查看全天各站台的使用时段。绿色实框表示有站台参考，橙色表示相近行程参考，蓝色虚框表示推演，斜纹为始发前和终到后的估计时间。点击「放大站场」查看列车进出，或点「下一趟」跳过空闲时间。「多站看板」可同步展示各站动画或占用网格。紫色箭头表示不停站列车，点击「通过」可按车次或方向检索并回放。站内通过与汉口站北侧绕行分开显示，均不计入客运停靠。</p>'+
    '<h3>计划与估算</h3><p>图内行程从示意边界或始发时刻开始，在另一边界或终到时刻结束。只在有停留时间时计作停站。区间路线、过桥和位置均为推算，不含实际定位、晚点、股道或信号信息。车次按相邻客站开出编号显示，无单独证据时显示组合号。上标 ±1 表示相对当天的日期差。</p>'+
    '<p>图层只调整地图显示，全日统计和时刻表保留原口径。'+(data.through?data.through+" 趟过境推算列车用虚线圈区分，不计入停站统计。":"当日未收录可核对的过境推算行程。")+(data.pending.length?data.pending.map(p=>esc(p.code)).join("、")+" 已公告加开，尚缺时刻。":"")+'</p>'+
    (data.conflicts.length?'<h3>开行待核</h3><p>'+data.conflicts.map(r=>link(r.timetable,r.code)+'（'+link(r.calendar,"开行日历")+'）').join("、")+' 的计划记录与开行日历有分歧，回放暂按计划保留。另有 K905、K906、K952、K954、K956 未查到足以确定武汉枢纽内走线与换向地点的记录，未计入通过。</p>':"")+
    '<h3>数据与署名</h3><p>'+[[src.railgo||"https://api.railgo.dev/","RailGo 数据服务"],[src.compass,"车次罗盘"],[src.panorama,"中国铁路全景"],[src.gtfs,"Jeremy Gao · GTFS"],[src.newcity,"新城快线"],[src.mtr,"港铁"]].filter(([url])=>url).map(([url,name])=>link(url,name)).join("　")+'</p>'+
    '<p>GTFS 根据 '+link("https://creativecommons.org/licenses/by/4.0/","CC BY 4.0")+' 筛选、换算并合并。补充核验使用去哪儿、高铁网与铁路公告。图标来自 '+link("web/lucide-LICENSE.txt","Lucide")+'。</p><p>'+esc(data.notice)+'</p>'+
    '<p>'+link("docs/十九站站场核验.md","19 站站场核查")+'　'+link("docs/数据交换格式.md","数据格式")+'</p>'+
    '<p>'+(localVersion?link("docs/本地更新.md","更新说明"):link("data/"+data.date+"/README.md","核验报告"))+'　'+link("docs/三日全面复核.md","三日复核")+'　'+link("docs/走线依据.md","走线依据")+'</p>');
});
on("stats",()=>{
  const counts=Object.entries(data.counts).filter(x=>x[1]).sort((a,b)=>b[1]-a[1]);
  const arr=rail.events.filter(e=>e.kind==="arr").length;
  let hours=Array.from({length:24},(_,i)=>rail.bins.slice(6*i,6*i+6).reduce((a,b)=>a+b,0));
  const peak=Math.max(...hours),i=hours.indexOf(peak);
  const crossings={"天兴洲长江大桥":0,"武汉长江大桥":0};
  for(let tr of rail.trains)if(!tr.pass)for(let s of tr.sections){
    if(s.at)continue;
    const key=bridgeName(s);
    if(key&&inDay((s.a+s.b)/2))crossings[key]++;
  }
  modal("全日运行统计",'<div class="overview">'+[["停靠行程",rail.trains.length-data.through],["市内站次",counts.reduce((s,c)=>s+c[1],0)],["计划到达",arr],["计划出发",rail.events.length-arr]].map(([k,v])=>'<div><small>'+k+'</small><b>'+fmt(v)+'</b></div>').join("")+'</div>'+
    '<h3>每小时到发次数</h3><p>高峰 '+pad(i)+':00 – '+pad(i+1)+':00 · '+peak+' 次。点击柱形跳转至对应时段。</p>'+
    '<div class="hourchart">'+hours.map((n,i)=>'<button data-hour="'+i+'" title="'+i+' 时 · '+n+' 次" aria-label="'+i+' 时 '+n+'次"><b style="height:'+n/peak*100+'%"></b><span>'+(i%2===0?pad(i):"")+'</span></button>').join("")+'</div>'+
    '<h3>各站计划停靠次数</h3>'+counts.map(([n,v])=>'<button class="statline" data-station="'+n+'"><span>'+n+'</span><div><b style="width:'+100*v/counts[0][1]+'%"></b></div><strong>'+v+'</strong></button>').join("")+
    '<h3>跨江次数推算</h3><p>天兴洲长江大桥约 '+crossings["天兴洲长江大桥"]+' 次，武汉长江大桥约 '+crossings["武汉长江大桥"]+' 次。按跨江区间的时间中点归日，折返单独计次。</p><p>'+data.date+' · 仅统计当天有市内停站的行程，不含额外过境推算。到达和出发分开计次，同站停靠算一个站次。</p>');
});
on("modal",e=>{
  const b=e.target.closest("button");
  if(b?.dataset.hour){$("dialog").close();seek(3600*b.dataset.hour);}
  if(b?.dataset.station){$("dialog").close();choose(b.dataset.station);}
});
on("full",async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}
  catch{toast("当前环境不支持全屏，请尝试 F11");}
});
document.onfullscreenchange=()=>use("full",document.fullscreenElement?"Minimize":"Maximize");
document.addEventListener("keydown",e=>{
  if(e.isComposing||e.metaKey||e.altKey||e.ctrlKey||$("dialog").open)return;
  if(e.key==="Escape"){
    if(menuNames.some(n=>!$(n).hidden))closeMenus();
    else if(freight?.visible)freight.close();
    else if(multiOpen||yardOpen)pageMode(false);
    else if(state.follow){stopFollow();scene.reset();paint();}
    else if(state.tr)backToBoard();
    else if(small.matches)panel(false);
    return;
  }
  if(["INPUT","SELECT"].includes(e.target.tagName))return;
  if((multiOpen||yardOpen)&&["+","=","-","0"].includes(e.key))return;
  switch(e.key.toLowerCase()){
    case " ":if(e.target.tagName==="BUTTON"&&e.target.matches(":focus-visible"))return;play(!state.playing);break;
    case "arrowleft":step(-300);break;
    case "arrowright":step(300);break;
    case "f":$("full").click();break;
    case "+":case "=":zoom(1.28);break;
    case "-":zoom(1/1.28);break;
    case "0":$("reset").click();break;
    case "/":$("search").focus();break;
    default:return;
  }
  e.preventDefault();
});
function resize(){
  drawBins(true);
  if(multiOpen||yardOpen)return;
  scene.resize();
  if(freight?.visible){paint(true);return;}
  if(!state.tr){
    const rh=parseFloat(getComputedStyle(document.body).getPropertyValue("--row"));
    if(rowH!==rh)loadBoard();else{first=-1;visibleRows();}
  }
  paint(true);
}
new ResizeObserver(resize).observe($("map"));
window.addEventListener("resize",resize);
let priorGeo=true;
freight=makeFreight({$,esc,ico,scene:geographic,opts,state,passenger:data,small,paint,play,seek,modal,panel,drawBins,toast,
  prepare(){
    pageMode(false);closeMenus();stopFollow();$("tip").hidden=true;
    if(state.tr)backToBoard();

    priorGeo=scene.geo;
    if(!priorGeo)setMode(true,true);
    scene.select(null,null);scene.transform();
  },
  restore(){
    setMode(priorGeo,true);panel(!small.matches);loadBoard();paint(true);
  }
});
let realDefault=true;
try{realDefault=localStorage.getItem("wuhan-base")!=="diagram";}catch{}
panel(!small.matches);setMode(realDefault,true);loadBoard();
refreshFilters();drawBins(true);updateTransport();render();$("failure").hidden=true;
if(location.hash==="#platforms"){
  pageMode("yard",false,state.station);
  if(restoring){
    const span=Number(replayParams.get("span"));
    if([1,3,24].includes(span)&&(!matchMedia("(max-width:700px)").matches||replayParams.get("times")==="1"))
      document.querySelector('[data-hours="'+span+'"]').click();
    if(replayParams.get("sources")==="1")$("sourcedOnly").click();
    if(replayParams.get("expand")==="1"&&!matchMedia("(max-width:700px)").matches)$("yardFull").click();
  }
}else readPage();
if(!multiOpen&&!yardOpen&&["only","mixed"].includes(replayParams.get("freight")))
  freight.open(replayParams.get("freight")==="only");
play(!restoring||replayParams.get("play")==="1");
if(localWarning)toast(localWarning);
}catch(e){err(e);}
})();
