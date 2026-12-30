"use strict";
function makeFreight({$,esc,ico,scene,opts,state,passenger,small,paint,play,seek,modal,panel,prepare,restore,drawBins,toast}){
  const dataset=window.FREIGHT_DATA,calendar=window.FREIGHT_CALENDAR;
  const day0=passenger.date,host=$("freightPane"),badge=$("freightStatus"),clock=$("freightDate");
  let model,map,yard,only=false,visible=false,day=day0;
  let archive=[],all=[],extra=null,plan,selected=null,station="",kind="",tab="day",entries=[],detail=null;
  let priorTime=0,last=-1,ready=false,indexed=null,shown=new Map();
  const imported=new WeakSet();
  const pretty=d=>d.replaceAll("-",".");
  const credit=$("mapcredit")?.lastChild,creditText=credit?.textContent;
  const clockLabel=$("clockwrap")?.querySelector(".local")?.previousSibling,clockText=clockLabel?.textContent;
  const label=(s,d=day)=>s==="香炉山"&&d>="2026-12-23"?"武汉港":s;
  const routeText=e=>esc(label(e.origin,e.date))+" → "+esc(label(e.destination,e.date));
  const code=e=>esc(e.code||e.kind);
  const ref=e=>e.source?`<a href="${esc(e.source)}" target="_blank" rel="noreferrer">来源 ↗</a>`:"";
  const showDate=e=>pretty(e.date);
  function init(){
    if(model)return;
    model=freightModel(dataset,calendar,window.FREIGHT_GEO);
    map=makeFreightMap(model,scene,$("freightRails"),opts);
    yard=makeFreightYard({$,esc,modal,state,seek,play,paint,label});
    indexEvents([]);
  }
  function indexEvents(local){
    archive=model.merge(local);
    all=model.records(archive);
    const localRows=new Set(local);
    const additions=new Set(archive.filter(e=>localRows.has(e)).map(model.key));
    for(const e of all)if(additions.has(model.key(e)))imported.add(e);
  }
  async function loadExtra(){
    try{
      const saved=await LocalReplays.freight();
      if(saved){init();const local=model.validate(saved);extra=saved;indexEvents(local);}
    }catch{toast("未读取到本地货运补录，已保留原文件和内置资料。");}
    ready=true;
    if(visible)refresh();
  }
  function header(){
    const current=only?day:day0;
    if(indexed!==all){
      indexed=all;
      const index=model.dateIndex(all),dates=new Set([current,day0,...pinnedDays,...index.keys()]);
      const fragment=document.createDocumentFragment();
      for(const d of [...dates].sort()){
        const n=index.get(d);
        fragment.append(new Option(pretty(d)+"  ·  "+(n?n+" 条":"暂无记录"),d));
      }
      clock.replaceChildren(fragment);
    }
    clock.value=current;
    $("freightDateLabel").textContent=pretty(current);
    $("freightDateShort").textContent=pretty(current).slice(5);
    $("freightDay").hidden=!only;
    document.body.classList.toggle("freightOnly",only);
    if(credit?.nodeType===3)credit.textContent=only?" · 货运站点":creditText;
    if(clockLabel?.nodeType===3)clockLabel.textContent=only?"货运回放":clockText;
    const cargoNames=only?plan.places:null;
    if(scene.freightStations!==cargoNames){
      scene.freightStations=cargoNames;
      scene.invalidate();scene.transform();
    }
    badge.hidden=false;
    $("freightToggle").setAttribute("aria-pressed","true");
    $("freightToggle").title="返回客运";
  }
  function refresh(){
    if(!visible)return;
    plan=model.build(all,day,kind);
    if(selected){
      const id=model.key(selected);
      selected=plan.rows.find(r=>model.key(r.event)===id)?.event||null;
    }
    if(station&&!plan.byStation.has(station))station="";
    map.setStations(plan.places);
    header();
    const kinds=new Set(all.map(e=>e.kind));
    host.innerHTML=`<div class="fc-head"><strong>货运</strong>
      <button id="freightYard" ${plan.rows.length?"":"disabled"}>${ico("TrainTrack")}站场记录</button><button id="freightFiles">资料管理</button>
      </div>
      <div id="freightModes" class="fc-switch">
        <button data-f-mode="off">客运</button>
        <button data-f-mode="mix" aria-pressed="${!only}">客货同图</button>
        <button data-f-mode="only" aria-pressed="${only}">货运</button>
      </div>
      <div class="fc-filters"><label for="freightType">货运类型</label>
      <select id="freightType"><option value="">全部货类</option>${[...kinds].map(k=>`<option>${esc(k)}</option>`).join("")}</select></div>
      <div id="freightTabs">
      ${[["day","当日"],["all","全部记录"]].map(([id,text])=>`<button data-f-tab="${id}" aria-pressed="${tab===id}">${text}</button>`).join("")}</div>
      <div id="freightScroll"></div>
      <div class="fc-foot"><span>北京时间 · 仅标注记录时点</span>
      <button id="freightNext" ${plan.rows.length?"":"disabled"}>下一条 ${ico("SkipForward")}</button></div>`;
    $("freightType").value=kind;
    $("freightType").onchange=e=>{kind=e.target.value;selected=null;station="";refresh();map.fit();};
    $("freightYard").onclick=showYard;
    $("freightFiles").onclick=files;
    $("freightNext").onclick=()=>{
      const rows=station?plan.byStation.get(station):plan.rows;
      const row=rows.find(r=>r.anchor>state.t)||rows[0];
      if(row)pick(row.event);
    };
    list();drawBins(true);paint(true);
  }
  function showYard(){
    if(!plan?.rows.length)return;
    const current=plan.rows.find(r=>model.locate(r,state.t));
    yard.open(plan,station||selected?.station||current?.event.station||plan.rows[0].event.station);
    paint(true);
  }
  function recButton(e){
    const i=entries.push(e)-1;
    return `<button data-f-row="${i}" class="fc-row">
      <span><b>${code(e)}</b><small class="fc-tag" data-kind="${e.type}">${imported.has(e)?"补录 · ":""}${e.type}</small>
      <time>${e.time}</time></span>
      <span class="fc-route">${routeText(e)}</span>
      <span class="fc-sub">${showDate(e)} · ${esc(label(e.station,e.date))} ${esc(e.action)}${e.code?" · "+esc(e.kind):""}</span>
      </button>`;
  }
  function list(){
    const body=$("freightScroll");
    entries=[];
    const chosen=selected;
    let out="";
    if(chosen){
      const summary=chosen.type==="计划"?"计划时刻":"现场实录";
      out=`<article class="fc-selection"><div class="fc-title">
      <button data-f-back>${ico("ChevronRight")}列表</button>${ref(chosen)}</div>
      <div class="fc-code">${code(chosen)} <small>${imported.has(chosen)?"本地补录 · ":""}${summary}</small></div>
      <h3>${routeText(chosen)}</h3>
      <p>${showDate(chosen)} · ${esc(label(chosen.station,chosen.date))} ${esc(chosen.action)} ${chosen.time} ${esc(chosen.track||"")}</p>
      <p>${esc(chosen.note||"")}</p>
      ${imported.has(chosen)?"<p>此记录来自本地补录，内容请与原始资料核对。</p>":""}
      <div class="fc-detail" id="freightNow"></div>
      <div class="fc-actions"><button data-f-time="${plan.rows.find(r=>r.event===chosen).anchor}">跳至 ${chosen.time}</button>
      <button data-f-yard>查看站场</button></div>
      <p>仅在记录所示分钟标注该站。公开资料不足以还原区间位置和停留时长。</p></article>`;
    }else if(tab==="all"){
      const rows=all.filter(e=>(!kind||e.kind===kind)&&(!station||station===e.station));
      out=`<p class="fc-note">${station?esc(label(station))+" · ":""}${rows.length} 条记录。选择记录即可跳到对应日期和时刻。</p>`;
      if(station)out+='<button class="fc-link" data-f-back>查看全部车站</button>';
      out+=rows.map(recButton).join("");
      if(!rows.length)out+='<p class="fc-note">当前筛选条件下没有记录。</p>';
    }else{
      const rows=station?plan.byStation.get(station):plan.rows;
      out=`<div class="fc-summary"><span>${station?esc(label(station)):pretty(day)}</span><b>${rows.length} 条记录</b>
        ${station?'<button data-f-back>全部</button>':""}</div>`;
      if(!rows.length){
        const related=all.filter(e=>!kind||kind===e.kind).sort((a,b)=>
          Math.abs(Date.parse(day)-Date.parse(a.date))-Math.abs(Date.parse(day)-Date.parse(b.date)));
        const nearby=related[0];
        out+=`<div class="fc-empty"><strong>当日暂无记录</strong><p>仅收录有具体时刻和站点的货运记录。</p>
          ${nearby?`<button class="fc-near" data-f-row="${entries.push(nearby)-1}">${showDate(nearby)} · ${nearby.time} · ${nearby.type}<br>${esc(label(nearby.station,nearby.date))} · ${code(nearby)}</button>`:""}</div>`;
        const more=related.filter(e=>e!==nearby&&e.type==="实录").slice(0,3);
        if(more.length)out+='<h3 class="fc-subtitle">其他日期的实录</h3>'+more.map(recButton).join("");
      }
      out+=rows.map(r=>recButton(r.event)).join("");
      if(station)out+='<button data-f-station class="fc-link">本站全部记录</button>';
    }
    body.innerHTML=out;body.scrollTop=0;
    shown.clear();detail=$("freightNow");last=-1;paint(true);
  }
  function open(solo=true){
    init();
    if(!visible){
      priorTime=state.t;prepare();visible=true;
      document.body.classList.add("freightOn");
      host.hidden=false;$("freightRails").hidden=false;
      day=day0;tab="day";kind="";station="";selected=null;
    }
    only=solo;
    if(!only&&day!==day0){
      day=day0;selected=null;station="";tab="day";seek(priorTime);
      toast("客货同图使用客运日期 "+day0);
    }
    panel(true);refresh();map.fit(selected?.station);
  }
  function close(){
    if(!visible)return;
    const otherDay=day!==day0;
    visible=only=false;
    scene.freightStations=null;
    if(credit?.nodeType===3)credit.textContent=creditText;
    if(clockLabel?.nodeType===3)clockLabel.textContent=clockText;
    badge.hidden=true;host.hidden=true;$("freightRails").hidden=true;
    $("freightDay").hidden=true;
    $("freightToggle").setAttribute("aria-pressed","false");
    $("freightToggle").title="货运列车";
    document.body.classList.remove("freightOnly","freightOn");
    if(otherDay)seek(priorTime);
    restore();drawBins(true);paint(true);
  }
  function pick(e,jump=true){
    if(!all.includes(e))return;
    if(e.date!==day){
      if(!only)priorTime=state.t;
      only=true;day=e.date;
    }
    selected=e;station="";
    if(kind&&kind!==e.kind)kind="";
    refresh();
    const row=plan.rows.find(r=>r.event===selected);
    if(jump&&row)seek(row.anchor);
    if(small.matches&&row)panel(false);
    map.fit(e.station);paint(true);
  }
  host.onclick=e=>{
    const btn=e.target.closest("button");
    if(!btn)return;
    const d=btn.dataset;
    if(d.fMode)return d.fMode==="off"?close():open(d.fMode==="only");
    if(d.fTab){tab=d.fTab;selected=null;station="";refresh();}
    if(d.fBack!=null){selected=null;station="";list();map.fit();}
    if(d.fStation!=null){tab="all";refresh();}
    if(d.fRow!=null)pick(entries[Number(d.fRow)]);
    if(d.fTime!=null){seek(Number(d.fTime));if(small.matches)panel(false);}
    if(d.fYard!=null)showYard();
  };
  clock.onchange=()=>{
    day=clock.value;station="";kind="";tab="day";selected=null;
    refresh();panel(true);map.fit();
  };
  $("freightToggle").onclick=()=>{
    if(!visible)open();
    else if($("side").hidden)panel(true);
    else close();
  };
  badge.onclick=()=>panel(true);
  function render(){
    if(!visible)return;
    const active=[];
    for(const r of plan.rows){
      const item=model.locate(r,state.t);
      if(item)active.push(item);
    }
    map.draw(active,selected,day,only);
    yard.draw();
    const t=Math.floor(state.t);
    if(last===t)return;
    last=t;
    const planned=active.filter(v=>v.event.type==="计划").length;
    const note="货运 · 本分钟 "+(active.length-planned)+" 条实录"+(planned?" · "+planned+" 条计划":"");
    if(badge.textContent!==note)badge.textContent=note;
    if(detail){
      const now=active.some(v=>v.event===selected);
      const at=now?selected.type+" · "+label(selected.station)+" "+selected.action+" "+selected.time:"本分钟无此列车的记录";
      if(detail.textContent!==at)detail.textContent=at;
    }else if(tab==="day"){
      const seen=new Set(active.map(v=>v.event));
      for(const [event,btn] of shown)if(!seen.has(event)){btn.classList.remove("fc-running");shown.delete(event);}
      for(const event of seen)if(!shown.has(event)){
        const btn=host.querySelector('[data-f-row="'+entries.indexOf(event)+'"]');
        if(btn){shown.set(event,btn);btn.classList.add("fc-running");}
      }
    }
  }
  function search(q){
    init();
    const found=[];
    for(const e of all){
      if([e.code,e.kind,e.station,e.origin,e.destination,label(e.station,e.date)].some(v=>v?.toUpperCase().includes(q))){
        found.push({title:e.code||e.kind,desc:showDate(e)+" "+e.time+" · "+label(e.station,e.date)+" · "+e.type,event:e});
        if(found.length===30)break;
      }
    }
    return found;
  }
  function activate(hit){
    if(!visible)open();
    if(hit.event){
      const onMap=plan.rows.some(r=>r.event===hit.event&&model.locate(r,state.t));
      panel(true);pick(hit.event,!onMap);
    }else if(plan.byStation.has(hit.station)){
      selected=null;station=hit.station;tab="day";
      panel(true);refresh();map.fit(station);
    }
  }
  function files(){
    const source="https://www.euairc.com/open-data/";
    modal("货运资料管理",`<div class="fc-files">
      <p>内置实录 ${dataset.events.filter(model.usable).length} 条 · 图定班期 ${calendar.events.filter(model.usable).length} 条 · 本地补录 <b id="freightSaved">${all.filter(e=>imported.has(e)).length}</b> 条</p>
      <h3>更新中欧班列</h3>
      <p>双击项目中的「更新货运班期.cmd」并刷新网页。程序从 <a href="${source}" target="_blank" rel="noreferrer">EUAIRC</a> 读取班期，校验后保留本地区记录。快照 ${esc(calendar.updated)}，北京时间。${!calendar.events.filter(model.usable).length?"本期无本地区节点。":""}</p>
      <p>来源为 <a href="${source}" target="_blank" rel="noreferrer">EUAIRC 国际物流</a> 开放数据（CC BY 4.0），已按本地站名筛选和整理。时刻为计划值。普通货列资料需另行核对。</p>
      <h3>导入与备份</h3>
      <p>上方只统计可显示的记录。「导出 JSON」仅包含这些记录。「备份原始资料」也保留暂未显示的事件，供日后补齐。</p>
      <div class="fc-actions"><button id="freightExport">导出 JSON</button><button id="freightArchive">备份原始资料</button><button id="freightImport">导入 JSON</button><button id="freightClear" ${extra?"":"disabled"}>清除补录</button></div>
      <input id="freightFile" type="file" hidden accept=".json,application/json">
      <p id="freightResult" role="status"></p>
      <a href="docs/货运回放.md" target="_blank" rel="noreferrer">数据格式和来源说明 ↗</a>
    </div>`);
    const status=$("freightResult"),clear=$("freightClear"),importBtn=$("freightImport");
    const update=async file=>{
      if(!ready){status.textContent="本地资料读取中，请稍后重试。";return;}
      importBtn.disabled=clear.disabled=true;
      try{
        let packet=null;
        if(file){
          if(file.size>32000000)throw Error("文件过大，请选择不超过 32 MB 的 JSON。");
          const rows=model.validate(JSON.parse((await file.text()).replace(/^\uFEFF/,"")),true);
          const known=new Map(archive.map(e=>[model.key(e),e]));
          const fresh=rows.filter(e=>!known.has(model.key(e)));
          if(!fresh.length)throw Error("这些记录已经收录，未改动数据。");
          packet={schema:"railmap-freight/1",region:model.region,revision:crypto.randomUUID(),events:[...(extra?.events||[]),...fresh]};
          model.validate(packet);
          if(!confirm("添加 "+fresh.length+" 条本地货运记录？已有记录和客运数据均保留。"))return;
        }else if(!confirm("清除本地导入的货运记录？内置资料、客运及导出的文件会保留。"))return;
        await LocalReplays.putFreight(packet,extra?.revision??null);
        extra=packet;indexEvents(extra?.events||[]);
        if(!pinnedDays.includes(day)&&day!==day0&&!model.dateIndex(all).has(day))day=day0;
        selected=null;kind="";tab="all";station="";
        refresh();
        $("freightSaved").textContent=all.filter(e=>imported.has(e)).length;
        status.textContent=file?"已保存到当前浏览器的货运库。":"已清除本地货运补录。";
      }catch(err){status.textContent=err instanceof SyntaxError?"无法解析 JSON，请核对文件。":err.message;}
      finally{clear.disabled=!extra;importBtn.disabled=false;}
    };
    const input=$("freightFile");
    input.onchange=()=>{const file=input.files[0];input.value="";if(file)update(file);};
    importBtn.onclick=()=>input.click();clear.onclick=()=>update(null);
    function download(events,name){
      const s=JSON.stringify({schema:"railmap-freight/1",region:model.region,events},null,2);
      const link=document.createElement("a");
      link.href=URL.createObjectURL(new Blob([s],{type:"application/json"}));
      link.download=model.region+"-freight"+name+".json";link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),10000);
    }
    $("freightExport").onclick=()=>download(all,"");
    $("freightArchive").onclick=()=>download(archive,"-archive");
  }
  loadExtra();
  return {render,open,close,files,search,activate,showYard,label,hit:(x,y)=>visible?map.hit(x,y):null,
    get visible(){return visible;},get only(){return only;},get bins(){return plan?.bins;},
    fit:()=>map.fit(selected?.station||station)};
}
