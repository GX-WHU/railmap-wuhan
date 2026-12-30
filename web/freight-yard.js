"use strict";
function makeFreightYard({$,esc,modal,state,seek,play,label}){
  const pad=v=>String(v).padStart(2,"0");
  const clock=t=>pad(Math.floor(t/3600))+":"+pad(Math.floor(t/60)%60)+":"+pad(Math.floor(t%60));
  const minute=t=>Math.floor(t/60)*60;
  const tag=e=>`<small class="fc-tag" data-kind="${e.type}">${e.type}</small>`;
  let view=null;
  function formation(e){
    const n=e.wagons;
    if(!n)return '<span>编组辆数未核</span>';
    // One neutral wagon symbol per reported vehicle. Container counts are unrelated.
    return `<span>编组 <b>${n}</b> 辆</span>
      <div id="fyWagons" role="img" aria-label="编组 ${n} 辆">${"<i></i>".repeat(n)}</div>`;
  }
  function open(plan,station){
    if(!plan.rows.length)return;
    const dialog=$("dialog");
    view?.dispose();
    const date=plan.rows[0].event.date.replaceAll("-",".");
    const stations=Array.from(plan.byStation,([name,list])=>
      `<option value="${esc(name)}">${esc(label(name))} · ${list.length} 条</option>`);
    modal("货运站场记录",`<section id="freightYardView">
      <div class="fyTools"><select id="fyStation" aria-label="切换货运站">${stations.join("")}</select>
      <div class="fyControls"><button id="fyPrev">上一条</button><button id="fyPlay">播放</button><button id="fyNext">下一条</button></div>
      <div class="fyClock"><span>${date}</span><time id="fyTime"></time></div></div>
      <div id="fyScene"></div>
      <div class="fyCaption"><b>全天记录</b><span>点按时间轴可跳时</span></div>
      <div class="fyRuler"><div id="fyDay" role="slider" aria-label="站场回放时刻" tabindex="0" aria-valuemin="0" aria-valuemax="86399"></div><i id="fyNeedle"></i></div>
      <div class="fyTicks">${[0,4,8,12,16,20,24].map(h=>`<span>${pad(h)}</span>`).join("")}</div>
      <div id="fyCalls" aria-label="车站货运记录"></div>
      <div id="fyNote">仅标出记录所在分钟。股道只对应记录时点，不代表占用时长。</div></section>`);
    const root=$("freightYardView"),select=$("fyStation"),day=$("fyDay"),scene=$("fyScene");
    const calls=$("fyCalls"),needle=$("fyNeedle"),toggle=$("fyPlay");
    let rows=[],times=[],last=-1,focused=null,shown=null;
    function change(){
      rows=plan.byStation.get(select.value);
      times=[...new Set(rows.map(r=>r.anchor))];
      day.innerHTML=times.map(t=>`<i style="left:${100*t/86400}%"></i>`).join("");
      calls.innerHTML=rows.map(({event:e,anchor},i)=>`<div class="fyCall">
        <div><b>${esc(e.code||e.kind)}</b> ${tag(e)}</div>
        <span>${esc(label(e.origin,e.date))} → ${esc(label(e.destination,e.date))}</span>
        <span class="fyLane">${esc(e.track||"股道未核")}</span>
        <button data-fy-time="${anchor}" data-row="${i}">${e.time} ${e.action}</button></div>`).join("");
      focused=shown=null;last=-1;calls.scrollTop=0;render();
    }
    function step(forward){
      const t=minute(state.t);
      const next=forward?times.find(v=>v>t):times.findLast(v=>v<t);
      seek(next??(forward?times[0]:times.at(-1)));
    }
    $("fyPrev").onclick=()=>step(false);
    $("fyNext").onclick=()=>step(true);
    toggle.onclick=()=>play(!state.playing);
    calls.onclick=e=>{
      const b=e.target.closest("[data-fy-time]");
      if(!b)return;
      focused=rows[+b.dataset.row];last=-1;
      seek(+b.dataset.fyTime);
    };
    select.value=plan.byStation.has(station)?station:plan.byStation.keys().next().value;
    select.onchange=change;
    const scrub=e=>{
      const box=day.getBoundingClientRect();
      const t=Math.max(0,Math.min(86399,Math.round((e.clientX-box.left)*86400/box.width)));
      const near=times.reduce((a,b)=>Math.abs(a-t)<Math.abs(b-t)?a:b);
      seek(e.type==="pointerdown"&&Math.abs(t-near)*box.width<5*86400?near:t);
    };
    day.onpointerdown=e=>{day.setPointerCapture(e.pointerId);scrub(e);};
    day.onpointermove=e=>{if(day.hasPointerCapture(e.pointerId))scrub(e);};
    day.onkeydown=e=>{
      const amount={ArrowLeft:-60,ArrowRight:60,Home:-86400,End:86400}[e.key];
      if(amount!==undefined){e.preventDefault();seek(Math.max(0,Math.min(86399,state.t+amount)));}
    };
    function dispose(event){
      if(event&&dialog.open&&root.isConnected)return;
      dialog.removeEventListener("close",dispose);
      if(view?.dispose===dispose)view=null;
    }
    function render(){
      if(!root.isConnected||!dialog.open){dispose();return;}
      const now=Math.floor(state.t),playing=state.playing?"暂停":"播放";
      if(toggle.textContent!==playing)toggle.textContent=playing;
      if(last===now)return;
      $("fyTime").textContent=clock(now);
      day.setAttribute("aria-valuenow",now);day.setAttribute("aria-valuetext",clock(now));
      needle.style.left=100*now/86400+"%";
      const changed=minute(last)!==minute(now);last=now;
      if(!changed)return;
      const current=focused?.anchor===minute(now)?focused:rows.find(r=>r.anchor===minute(now));
      if(shown===current)return;
      if(shown)calls.children[rows.indexOf(shown)].classList.remove("fyActive");
      shown=current;
      if(!current){
        scene.innerHTML='<b>本分钟暂无记录</b><span>可选择下方时刻，查看本站有据可查的到发和作业。</span>';
        return;
      }
      const e=current.event,item=calls.children[rows.indexOf(current)];
      item.classList.add("fyActive");
      const a=item.getBoundingClientRect(),b=calls.getBoundingClientRect();
      if(a.top<b.top||a.bottom>b.bottom)calls.scrollTop+=a.top-b.top+(a.height-b.height)/2;
      scene.innerHTML=`<div class="fyHeading"><strong>${esc(e.code||e.kind)}</strong>${tag(e)}
        <a href="${esc(e.source)}" target="_blank" rel="noreferrer">来源 ↗</a></div>
        <div>${esc(label(e.origin,e.date))} → ${esc(label(e.destination,e.date))}</div>
        <div class="fyFacts"><b>${e.time} ${e.action}</b><span>${esc(e.track||"股道未核")}</span>${formation(e)}</div>`;
    }
    view={render,dispose};
    dialog.addEventListener("close",dispose);
    change();
  }
  return {open,draw(){view?.render();}};
}
