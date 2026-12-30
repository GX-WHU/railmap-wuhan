"use strict";
function makeStockPanel({rail,plan,$,modal,play,toTrain,toYard,updated}){
  const {get,esc}=Stock;
  const link=(url,title)=>`<a href="${esc(url)}" rel="noreferrer" target="_blank">${esc(title)} ↗</a>`;
  function source(m){
    const r=m.rec;
    if(!r)return "暂无与该日期、车次和时刻相符的车型资料。";
    const origin=r.source||window.STOCK_DATA.source;
    const url=origin.includes("/exports/daily/")?"https://crh.lihugang.top/":origin;
    if(r.kind==="railgo")return link("https://api.railgo.dev/","RailGo")+" · "+esc(r.date)+" "+esc(r.code)+(r.observed?" 当日车组记录":" 车型参考")+(r.diagram?" · "+link("https://train.qunar.com/train/timetable/"+encodeURIComponent(r.code),"去哪儿编组参考"):"");
    if(r.kind==="station")return link("https://crh.lihugang.top/","OpenCRHTracker")+" · "+esc(r.station)+"站 "+esc(r.date)+" 的参考车型"+(r.diagram?" · "+link("https://train.qunar.com/train/timetable/"+encodeURIComponent(r.code),"去哪儿车厢图"):"");
    if(r.kind==="coach")return link("https://train.qunar.com/train/timetable/"+encodeURIComponent(r.code),"去哪儿车厢图")+" · "+esc(r.date)+" "+esc(r.code);
    if(r.note)return link(url,"编组资料")+" · "+esc(r.note);
    const title=url.includes("rail.re")?"Rail.re":"OpenCRHTracker";
    if(r.kind==="revised")return link(url,title)+" · 参考调图前 "+esc(r.date)+" "+esc(r.code)+" 的车型，停站顺序一致，到发时刻最大差 "+esc(r.delta)+" 分钟。";
    if(r.kind==="near")return link(url,title)+" · "+esc(r.date)+" "+esc(r.code)+"（"+esc(r.times)+"）相近班次参考";
    return link(url,title)+" · "+(r.kind==="other"?esc(r.date)+" "+esc(r.code)+" 相同时刻参考":esc(r.code)+" 当日车组记录");
  }
  const nose={
    af:"H19C28 4 30 10 40 13L38 16",bf:"H23Q29 4 34 10L40 12L38 16",
    blue:"H23Q30 4 39 12V15L37 16",al:"H18C27 4 32 12 40 13L39 16",
    two:"H21Q27 4 38 12L40 14L38 16",ice:"H26Q30 4 39 11V14L37 16",
    one:"H30Q36 4 38 12V16",five:"H27L33 5L39 12L38 16",
    city:"H29Q34 4 37 10V16",classic:"H37V16",power:"H32L38 10V16"
  };
  function icon(m){
    if(!nose[m.shape])return '<svg class="stockMark" viewBox="0 0 42 20" aria-hidden="true"><rect x="5" y="4" width="30" height="12" rx="4" fill="none" stroke="currentColor" stroke-dasharray="3 2"/></svg>';
    const flat=["one","city","power","classic"].includes(m.shape);
    const dark=m.shape==="power"||m.conventional;
    return `<svg class="stockMark" viewBox="0 0 42 20" aria-hidden="true">
    <path d="M2 16V4${nose[m.shape]}Z" fill="${dark?"#2c5c46":"#eaf2f7"}" stroke="currentColor" stroke-width="1.3"/>
    <path d="M3 13H37" stroke="${m.accent}" stroke-width="2.6"/>
    <path d="M4 8H${flat?28:22}" stroke="${dark?"#bdd5c8":"#213a51"}" stroke-width="3.3" stroke-dasharray="4.2 1.6"/>
    <path d="${flat?"M30 6h3l3 4h-6z":"M23 6h4l6 4h-7z"}" fill="#1d384a"/>
    <path d="M6 18h5m14 0h6" stroke="currentColor" stroke-width="2"/></svg>`;
  }
  function button(tr){
    const m=get(tr);
    return `<button id="stockDetails" title="${esc(m.text)}">${icon(m)}<b>${esc(m.model)}</b><span>${m.known?(m.dated?"":"参考 ")+(m.coupled?m.groups.join("+")+" 重联":m.tag||"辆数待核"):"查看说明"}</span>›</button>`;
  }
  function card(tr,c){
    const m=get(tr);
    let lane="",note="";
    const p=StockStop.forCall(c,m);
    if(p?.rough || p?.facePending){
      const face=p.facePending?"台号待核":esc(c.face)+" 台"+(c.level==="model"?"（推定）":"");
      const why=p.rough?esc(p.reason)+"，虚线仅表示估计范围。":"以本站参考台长示意，实际股道待核。";
      lane=`<div class="stockPlacement" data-method="${p.method}" data-direction="${p.direction}">
        <div><b>${esc(c.name)} · ${face}</b>　${c.a==null?"发车":"到达"} ${p.direction>0?"→":"←"}</div>
        <div class="stockRange">预计停靠在${p.zone==="覆盖站台大部"?"站台大部分区域":p.zone}</div>
        <div class="stockBoardNote">${why}</div></div>`;
    }else if(p){
      const direction=p.direction>0?" →":" ←";
      const ends=window.yardEnds(c.name);
      const edge=ends[p.direction>0?1:0];
      const metres=n=>Number(n.toFixed(p.estimated?1:2))+" 米";
      const space=n=>n<-.001?"超出 "+metres(-n):(p.estimated?"余约 ":"余 ")+metres(Math.max(n,0));
      const mark=p.boardM!=null
        ?(p.method==="shared"?"假定标位距":"停车标距")+(p.direction>0?"右":"左")+"端 "+metres(p.direction>0?p.platformM-p.boardM:p.boardM)
          +"，车鼻至对标点约 "+metres(p.cabM)
        :"";
      const refs=[p.url&&link(p.url,p.method==="measured"?"位置依据":p.method==="board"?"标位资料":"台长依据"),
        p.sourceUrl&&p.sourceUrl!==p.url&&link(p.sourceUrl,"估算依据")].filter(Boolean).join("　");
      const face=esc(c.face)+" 台";
      lane=`<div class="stockPlacement" data-method="${p.method}" data-direction="${p.direction}">
        <div><b>${esc(c.name)} · ${face}</b>　${esc(p.basis)}约 ${p.platformM} 米</div>
        <div>${c.a==null?"发车":"到达"}${direction}${edge?"（"+esc(edge)+"端）":""}　${esc(p.label)}</div>
        <div class="stockMargins"><span>图左${space(p.leftM)}</span><span>${esc(p.zone)}</span><span>图右${space(p.rightM)}</span></div>
        ${mark?'<div class="stockBoardNote">'+mark+'</div>':""}
        ${p.overhang>.001?'<div class="stockConflict">'+(p.powerOnly?"按图示长度，客车部分仍在站台范围内。":"图示车体超出台面，实际乘降范围待核。")+'</div>':""}
        ${refs}</div>`;
    }
    if(m.uncertain)note="只掌握单组规格，未确认当天是否重联。";
    else if(m.conventional&&m.length)note="仅计客车车厢，不含机车。每辆暂按 26.6 米估算。";
    else if(!m.dated&&m.known)note="编组供参考，当天可能调整。";
    if(m.units.length>1&&!m.length)note="同期车组记录无法组合为可靠编组，未据此绘制重联。";
    if(m.shape==="power"&&m.length)note+=" 深色端车为动力车。";
    const spec=m.specs[0];
    return `<section class="stockInfo" data-coupled="${m.coupled}"><header>${icon(m)}<strong>${esc(m.model)}</strong><small>${m.level}</small></header>
      <div>${esc(m.mode)}${m.length?"　约 "+m.length+" 米":""}</div>
      ${m.length||p?.rough?'<canvas class="consist" aria-label="'+esc(m.text+(p?.rough?"，估计停靠范围 "+p.zone:""))+'"></canvas>':""}
      ${lane}
      ${m.units.length?'<div class="stockUnits">'+(m.dated?'车组号':'参考车组号')+'　'+m.units.map(esc).join(m.coupled?'　+　':'、')+'</div>':""}
      <p>${esc(note)}${m.length?" 图中序号仅表示相对位置。":""}</p>
      <div class="stockLinks">${source(m)}${spec?.url?"　"+link(spec.url,"车辆参数"):""}</div></section>`;
  }
  function fill(tr,c){
    const canvas=$("modal").querySelector("canvas.consist");
    if(!canvas)return;
    const m=get(tr);
    StockPaint.preview(canvas,m,StockStop.forCall(c,m));
  }
  function details(tr,station,back){
    play(false);
    const visits=tr.stops.map((s,k)=>plan.get(tr,k)).filter(c=>c&&c.time>=0&&c.time<86400);
    const c=visits.find(v=>v.name===station)||visits.find(v=>v.face)||visits[0];
    const opts=visits.map((v,i)=>`<option value="${i}" ${v===c?"selected":""}>${esc(v.name)} · ${hhmm(v.time)}${/^\d+$/.test(String(v.face))?" · "+esc(v.face)+" 台":" · 台号待核"}</option>`).join("");
    modal(esc(tr.name)+" · 列车编组",`<div class="stockRoute">${esc(tr.start)} → ${esc(tr.end)}　${esc(tr.day)} 始发</div>
      <div id="stockCard">${card(tr,c)}</div>
      ${!get(tr).dated&&!get(tr).conventional&&!get(tr).rec?.intercity&&/^[GTKCDS]/.test(tr.codes[0])?
        '<div class="stockLookup"><button id="stockQuery">联网核对本车</button><span id="stockResult" role="status">按始发日查询 '+link("https://api.railgo.dev/","RailGo")+"，仅本次打开有效。</span></div>":""}
      <div class="stockTools">${visits.length?'<select aria-label="选择停靠站" id="stockStation">'+opts+'</select><button id="stockYard" class="filled">定位站台</button>':""}
      <button id="stockMap">地图查看</button>${back?'<button id="stockBack">返回列表</button>':""}</div>`);
    fill(tr,c);
    const check=$("stockQuery"),status=$("stockResult");
    if(check)check.onclick=async()=>{
      check.disabled=true;status.textContent="正在核对车次和到发时刻…";
      try{
        const rec=await StockLookup.query(tr);
        if(!check.isConnected)return;
        if(Stock.apply(tr,rec)){
          const visit=visits[+($("stockStation")?.value)];
          $("stockCard").innerHTML=card(tr,visit);fill(tr,visit);
          updated(tr);
          status.textContent=rec.observed?"已匹配当日车组。":"已取得参考车型，实际编组待核。";
        }else status.textContent="查询结果为 "+(rec.model||"待核")+"，保留现有编组资料。";
      }catch(e){
        status.textContent=e.name==="Error"?e.message:"暂时无法连接，原有记录保留。";check.disabled=false;
      }
    };
    if(visits.length){
      const picker=$("stockStation");
      picker.onchange=()=>{
        const visit=visits[+picker.value];
        $("stockCard").innerHTML=card(tr,visit);fill(tr,visit);
      };
      $("stockYard").onclick=()=>{$("dialog").close();toYard(visits[+picker.value]);};
    }
    $("stockMap").onclick=()=>{$("dialog").close();toTrain(tr,visits[+($("stockStation")?.value)]?.name);};
    if(back)$("stockBack").onclick=back;
  }
  function list(name,q="",filter="all",scroll=0){
    play(false);
    const trains=rail.trains,matched=trains.filter(tr=>get(tr).dated).length;
    const refs=trains.filter(tr=>get(tr).known&&!get(tr).dated).length;
    modal("车型与编组",`<div class="stockRoute">${rail.data.date} · 全图 ${trains.length} 趟　当日记录 ${matched}　参考 ${refs}　待核 ${trains.length-matched-refs}</div>
      <div class="stockTools"><input type="search" id="stockFind" placeholder="车次、车站、车型或车组号" aria-label="查找车型" value="${esc(q)}">
      <select id="stockFilter" aria-label="编组筛选"><option value="all">全部列车</option><option value="coupled">重联</option><option value="observedPair">当日记录 · 重联</option><option value="long">单组 16 辆及以上</option><option value="actual">当日记录</option><option value="ref">参考资料</option><option value="unknown">车型待核</option><option value="range">按范围估算</option></select></div>
      <div id="stockCount"></div><div id="stockRows"></div><div class="stockLinks">${link("docs/车型与编组.md","车型、编组和停车位置依据")}</div>`);
    const find=$("stockFind"),sel=$("stockFilter"),rows=$("stockRows");
    sel.value=filter;
    function refresh(){
      const q=find.value.toUpperCase().replace(/[- ]/g,"");
      let html="",count=0;
      trains.forEach((tr,i)=>{
        const m=get(tr);
        if(!(sel.value==="all"||sel.value==="coupled"&&m.coupled||sel.value==="observedPair"&&m.dated&&m.coupled||sel.value==="long"&&!m.conventional&&!m.coupled&&m.cars.length>=16||
             sel.value==="actual"&&m.dated||sel.value==="ref"&&m.known&&!m.dated||sel.value==="unknown"&&!m.known||sel.value==="range"&&!m.length&&tr.stops.some((_,k)=>!!plan.get(tr,k))))return;
        if(q&&![tr.name,m.model,...m.units,...tr.stops.map(s=>s[0])].some(x=>x.toUpperCase().replace(/[- ]/g,"").includes(q)))return;
        count++;
        html+=`<button data-stock="${i}"><b>${esc(tr.name)}</b><span>${esc(tr.start)} → ${esc(tr.end)}</span><span class="stockType" style="--stripe:${m.accent}">${esc(m.model)}</span><strong>${m.coupled?m.groups.join("+")+" 重联":m.tag||"编组待核"}</strong><small>${m.level}</small></button>`;
      });
      $("stockCount").textContent="符合条件 "+count+" 趟 · 点选车次查看车辆和停车位置";
      rows.innerHTML=html;rows.scrollTop=0;
    }
    rows.onclick=e=>{
      const btn=e.target.closest("[data-stock]");if(!btn)return;
      const y=rows.scrollTop;
      details(trains[+btn.dataset.stock],name,()=>list(name,find.value,sel.value,y));
    };
    find.oninput=sel.onchange=refresh;
    refresh();rows.scrollTop=scroll;
  }
  return {button,card,fill,details,list};
}
