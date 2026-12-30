"use strict";
// Small maps share the main renderer's exact paths and compiled land geometry.
class StationMap extends GeoScene {
  constructor(el,shared,name,opts){
    super(el,shared.rail,opts,null,null,shared);
    this.station=name;
  }
  layout(){
    const w=this.el.clientWidth,h=this.el.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
    if(!w||!h||this.w===w&&this.h===h&&this.dpr===dpr)return;
    this.w=w;this.h=h;this.dpr=dpr;
    this.canvas.width=Math.ceil(w*dpr);this.canvas.height=Math.ceil(h*dpr);
    this.ctx.setTransform(dpr,0,0,dpr,0,0);
    const [x,y]=this.nodes[this.station],k=this.k=clamp(Math.min(w/53,h/24),3.8,9);
    this.left=w/2-x*k;this.top=h/2-y*k;
    this.drawMap(w,h,this.left,this.top,k);
    this.block=this.localBoxes.map(b=>b.box);
    this.stationBoxes=this.localBoxes.filter(b=>b.name);
  }
}
function makeBoards({rail,plan,geo,bypass,$,ico,esc,modal,showEvent,showStation,showTrain,showYard,paint,clock}){
  const grid=$("boardGrid"),page=$("boardsPage"),storage="wuhan-station-boards-v1";
  const defaults=MAJOR.filter(n=>rail.stations.includes(n));
  const boardOpts={names:true,labels:true,minor:true,through:false,places:false,roads:true,types:new Set(TYPES.map(t=>t.key))};
  let picks=defaults.length?defaults:rail.stations.slice(0,4),maps=true,filter="all";
  let cards=[],shown=false,previous=-1,yards=false,tiles=false;
  const mode=$("boardYards"),cells=document.createElement("button");
  mode.title="列车进出站动画";
  mode.setAttribute("aria-label","站场动画");
  mode.querySelector("span").textContent="站场动画";
  cells.id="boardCells";
  cells.title="按站台面查看占用";
  cells.setAttribute("aria-label","占用网格");
  cells.innerHTML='<i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/></svg></i><span>占用网格</span>';
  mode.after(cells);
  const credit=page.querySelector(".multiCredit span"),mapCredit=credit.textContent;
  try{
    const saved=JSON.parse(localStorage.getItem(storage));
    const names=rail.stations.filter(n=>saved?.stations?.includes(n));
    if(names.length)picks=names;
    maps=saved?.maps!==false;
    yards=saved?.yards===true;
    tiles=saved?.tiles===true;
  }catch{}
  function save(){
    try{localStorage.setItem(storage,JSON.stringify({stations:picks,maps,yards,tiles}));}catch{}
  }
  function edit(){
    const groups=[true,false].map(available=>{
      const group=rail.stations.filter(n=>!!rail.byStation[n].calls.length===available);
      if(!group.length)return "";
      return "<h3>"+(available?"有计划停站 · 全日站次":"尚未核实客运停站")+"</h3><div class='pickList'>"+group.map(n=>{
        const count=rail.byStation[n].calls.length;
        return '<label><input type="checkbox" data-pick="'+esc(n)+'" '+(picks.includes(n)?"checked":"")+'>'+esc(n)+'<small>'+(count||"—")+'</small></label>';
      }).join("")+"</div>";
    });
    modal("选择展示车站",'<div class="presets"><button data-group="major">四大客站</button><button data-group="ring">旅游环线三站</button><button data-group="airport">武孝城际</button><button data-group="all">全选</button><button data-group="none">清空</button></div>'+groups.join("")+
        '<div class="pickBottom"><span id="pickCount"></span><button id="saveBoards" class="filled">应用选择</button></div>');
    const inputs=Array.from($("modal").querySelectorAll("[data-pick]"));
    function count(){
      const n=inputs.filter(i=>i.checked).length;
      $("pickCount").textContent=n?"已选择 "+n+" 个车站":"请至少选择一个车站";
      $("saveBoards").disabled=!n;
    }
    for(const el of inputs)el.onchange=count;
    const sets={major:defaults,all:rail.stations,none:[],ring:["武昌","武汉东","汉口"],airport:["汉口","后湖","金银潭","盘龙城","天河机场","天河街"]};
    for(const btn of $("modal").querySelectorAll("[data-group]"))btn.onclick=()=>{
      for(const el of inputs)el.checked=sets[btn.dataset.group].includes(el.dataset.pick);
      count();
    };
    count();
    $("saveBoards").onclick=()=>{
      const selected=inputs.filter(el=>el.checked).map(el=>el.dataset.pick);
      if(!selected.length)return;
      picks=rail.stations.filter(n=>selected.includes(n));
      save();$("dialog").close();build();
    };
  }
  const rowHeight=38;
  function drawRows(c){
    const {scroll,list,rows,idx}=c;
    if(!rows.length||idx<0)return;
    const a=Math.max(0,Math.floor(scroll.scrollTop/rowHeight)-2);
    const b=Math.min(rows.length,Math.ceil((scroll.scrollTop+scroll.clientHeight)/rowHeight)+3);
    if(c.range===a+"-"+b+"-"+idx)return;
    c.range=a+"-"+b+"-"+idx;
    let str="";
    for(let i=a;i<b;i++){
      const {t,tr,code,kind}=rows[i],arr=kind==="arr";
      const near=idx<rows.length&&t===rows[idx].t;
      const dest=tr.tour&&tr.start===tr.end?tr.tour+"环线":arr?tr.start:tr.end;
      str+='<button class="multiRow '+(near?"upcoming":i<idx?"elapsed":"")+'" style="top:'+i*rowHeight+'px" data-event="'+i+'" title="'+esc(tr.name+" · "+tr.start+" → "+tr.end+" · 在地图上查看")+'">'+
        '<time>'+hhmm(t)+'</time><b style="--number:'+tr.color+';--ink-day:'+tr.type.ink+'" class="'+(code.length>7?"wideCode":"")+'">'+esc(code)+'</b><span class="tag '+kind+'">'+(arr?"到":"发")+'</span><span>'+(tr.uncertain?"开行待核 · ":"")+esc(dest)+'</span></button>';
    }
    list.innerHTML=str;
  }
  function resetCard(c){
    c.rows=c.st[filter];c.idx=-1;c.auto=true;c.range="";
    c.list.style.height=c.rows.length?rowHeight*c.rows.length+"px":"100%";
    c.list.innerHTML=c.rows.length?"":'<div class="empty">'+(c.st.calls.length?"当前筛选无到发事件":"当日停站待核实")+'</div>';
    c.hint.textContent=filter==="arr"?"来自":filter==="dep"?"开往":"来自 / 开往";
    c.locate.disabled=!c.rows.length;
  }
  function follow(c,yes){
    c.auto=yes;
    c.locate.classList.toggle("manual",!yes);
    c.locate.title=yes?"已跟随当前时刻":"恢复跟随当前时刻";
  }
  function sync(){
    for(const c of cards){follow(c,true);c.idx=-1;}
    previous=-1;paint();
  }
  function size(){
    if(!shown)return;
    const width=grid.clientWidth,count=cards.length;
    const max=Math.max(1,Math.floor((width+12)/310));
    let cols=Math.min(max,count);
    if(count===4&&max===3)cols=2;
    const rows=Math.ceil(count/cols),h=grid.clientHeight;
    const gap=12;
    const fit=(h-(rows-1)*gap)/rows;
    const height=Math.max(Math.floor(fit),yards?(tiles?438:472):maps?326:218);
    grid.style.setProperty("--cols",cols);
    grid.style.setProperty("--cardH",height+"px");
    grid.style.setProperty("--mapH",clamp(Math.round(height*.32),103,265)+"px");
    grid.style.setProperty("--stageH",clamp(Math.round(height*.46),254,300)+"px");
    for(const c of cards){
      c.range="";c.idx=-1;
      if(maps&&!yards)c.map.layout();
      const viewport=yards?c.yard:c.map.el;
      c.top=viewport.offsetTop;
      c.bottom=c.top+viewport.offsetHeight;
    }
    previous=-1;paint();
  }
  function build(){
    $("boardCount").textContent=picks.length;
    viewMode();
    grid.innerHTML=picks.map(n=>{
      const st=rail.byStation[n];
      return '<section class="stationBoard" data-board="'+esc(n)+'" aria-label="'+esc(n)+'站到发">'+
        '<div class="boardTop"><button class="openStation" title="在主图查看车站">'+esc(n)+'站'+ico("ArrowUpRight")+'</button>'+
        '<span class="dwells"></span><button class="bYard" title="本站站台占用" aria-label="'+esc(n)+'站站台占用">'+ico("TrainTrack")+'</button><button class="bLocate" aria-label="'+esc(n)+'站跟随当前时间">'+ico("LocateFixed")+'</button></div>'+
        '<div class="bMap" title="点击车标查看列车，点击地图查看车站"><canvas></canvas><canvas></canvas></div>'+
        '<button class="bYardGrid" title="展开本站站台占用图"><canvas aria-hidden="true"></canvas><div class="bFaces"></div></button>'+
        '<div class="multiRow bCols"><span>计划</span><span>车次</span><span>到发</span><span></span></div>'+
        '<div class="bScroll" tabindex="0" aria-label="'+esc(n)+'站时刻表"><div></div></div>'+
        '<div class="bFoot"><span>'+(st.calls.length?'到达 '+st.arr.length+'　出发 '+st.dep.length:'停站待核')+'</span><span></span></div></section>';
    }).join("");
    grid.scrollTop=0;
    cards=Array.from(grid.children,el=>{
      const n=el.dataset.board,q=s=>el.querySelector(s);
      const scroll=q(".bScroll"),locate=q(".bLocate");
      const c={el,n,scroll,locate,st:rail.byStation[n],list:scroll.firstElementChild,foot:q(".bFoot span:last-child"),
        map:new StationMap(q(".bMap"),geo,n,boardOpts),hint:q(".bCols span:last-child"),dwell:q(".dwells")};
      resetCard(c);follow(c,true);
      for(const evt of ["wheel","touchstart","pointerdown","keydown"])scroll.addEventListener(evt,()=>{
        if(scroll.scrollHeight>scroll.clientHeight)follow(c,false);
      },{passive:true});
      scroll.addEventListener("scroll",()=>drawRows(c),{passive:true});
      locate.onclick=()=>{follow(c,true);c.idx=-1;previous=-1;paint();};
      c.list.onclick=e=>{
        const row=e.target.closest("[data-event]");
        if(row)showEvent(c.rows[+row.dataset.event]);
      };
      q(".openStation").onclick=()=>showStation(n);
      c.yard=q(".bYardGrid");
      c.canvas=q(".bYardGrid canvas");
      c.faces=q(".bFaces");
      q(".bYard").onclick=c.yard.onclick=()=>showYard(n);
      q(".bMap").onclick=e=>{
        const box=c.map.canvas.getBoundingClientRect(),hit=c.map.hit(e.clientX-box.left,e.clientY-box.top);
        if(hit?.p)showTrain(hit.p.tr);
        else showStation(hit?.name||n);
      };
      return c;
    });
    size();
  }
  $("editBoards").onclick=edit;
  $("boardsNow").onclick=sync;
  function viewMode(){
    page.classList.toggle("noMaps",!maps||yards);
    page.classList.toggle("yardMode",yards);
    page.classList.toggle("movingYards",yards&&!tiles);
    $("boardMaps").setAttribute("aria-pressed",String(maps&&!yards));
    mode.setAttribute("aria-pressed",String(yards&&!tiles));
    cells.setAttribute("aria-pressed",String(yards&&tiles));
    credit.textContent=yards?"绿色参考 · 橙色旧图相近 · 蓝色推演 · 紫色通过 · 点击"+(tiles?"网格":"站场")+"查看全天时段":mapCredit;
  }
  function selectYards(gridView){
    yards=!yards||tiles!==gridView;
    tiles=gridView;
    save();viewMode();size();
  }
  mode.onclick=()=>selectYards(false);
  cells.onclick=()=>selectYards(true);
  $("boardMaps").onclick=()=>{
    maps=yards||!maps;yards=false;save();viewMode();size();
  };
  $("boardFilters").onclick=e=>{
    const value=e.target.dataset.filter;
    if(!value||filter===value)return;
    filter=value;
    for(const b of $("boardFilters").children)b.setAttribute("aria-pressed",String(b.dataset.filter===filter));
    for(const c of cards)resetCard(c);
    sync();
  };
  new ResizeObserver(size).observe(grid);
  grid.addEventListener("scroll",()=>paint(),{passive:true});
  function draw(){
    const t=clock(),s=Math.floor(t);
    const refresh=previous!==s;
    const animate=yards?!tiles:maps;
    if(!refresh&&!animate)return;
    const active=yards?[]:rail.active(t,boardOpts);
    const top=grid.scrollTop,bottom=top+grid.clientHeight;
    if(animate)for(const c of cards){
      if(c.bottom<=top||c.top>=bottom)continue;
      if(yards){
        c.stage??=new YardStage(c.canvas,plan.stations[c.n],bypass,true);
        c.stage.draw(t);
      }else if(c.map.w)c.map.draw(active,null,false);
    }
    if(!refresh)return;
    for(const c of cards){
      if(yards){
        const yard=plan.stations[c.n],occupied=new Map();
        for(const visit of yard.calls)if(PlatformPlan.at(visit,t))occupied.set(visit.face,visit);
        const schedule=YardMotion.schedule(yard,bypass);
        const passing=(schedule.minutes.get(Math.floor(t/60))||[])
          .filter(v=>v.b&&t>=v.start&&t<v.end)
          .map(v=>(v.b.inside?"通过 ":"绕行 ")+v.b.code).join("　");
        const ids=Array.from(occupied.values(),x=>x.key).join(",")+"|"+passing;
        c.busy=occupied.size;
        if(ids!==c.ids){
          c.ids=ids;
          const summary=Array.from(occupied.values(),v=>v.face+"台 "+v.code+" "+PlatformPlan.label(v)).join("，");
          c.yard.setAttribute("aria-label",c.n+"站，"+(yard.calls.length?(summary||"暂无占用"):"停站待核")+(passing?"，"+passing:"")+"，查看全天时段");
          c.faces.innerHTML=yard.layout.faces.map(f=>{
            const visit=occupied.get(f);
            const kind=visit?.similar?"similar":visit?.level||"";
            return '<span class="'+kind+(visit&&(visit.a===null||visit.b===null)?" estimated":"")+'"><b>'+f+'</b>'+(visit?esc(visit.code):"")+'</span>';
          }).join("")+(passing?'<small class="passing">'+esc(passing)+'</small>':
            '<small>'+(yard.calls.length?(yard.layout.numbered?"":"暂编　")+"绿参考 · 橙相近 · 虚框推演 · 斜纹估时":"当日停站待核")+'</small>');
        }
      }
      const idx=firstAt(c.rows,s);
      const count=yards?c.busy:active.reduce((n,p)=>n+(p.s.at&&p.s.n===c.n?1:0),0);
      const labelCount=yards&&!c.st.calls.length?"停站待核":(yards?"占用 ":"在站 ")+count;
      if(c.dwell.textContent!==labelCount){c.dwell.textContent=labelCount;c.dwell.classList.toggle("occupied",count>0);}
      if(idx!==c.idx){
        c.idx=idx;
        if(c.auto)c.scroll.scrollTop=Math.max(0,idx-1)*rowHeight;
        drawRows(c);
      }
      const mins=idx<c.rows.length?Math.ceil((c.rows[idx].t-s)/60):null;
      const label=mins===null?(c.rows.length?"今日已结束":"—"):!mins?"当前时刻":mins>=60?"下一班 "+hhmm(c.rows[idx].t):"下一班 "+mins+" 分钟后";
      if(c.foot.textContent!==label)c.foot.textContent=label;
    }
    previous=s;
  }
  return {
    draw,sync,
    display(value){
      shown=value;
      if(shown){
        if(!cards.length)build();else size();
        sync();
      }
    }
  };
}
