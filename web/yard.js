"use strict";
// The chart and station boards use the same set of platform intervals.
function makeYard({rail,plan,stockPanel,geometry,$,ico,esc,modal,seek,play,clock,openTrain,openStation,paint,exportCsv}){
  const canvas=$("yardCanvas"),chart=$("yardChart"),ctx=canvas.getContext("2d");
  const picker=$("yardStation"),line=$("yardLine");
  let shown=false,station,hours=1,only=false,last="",start,span,left,right,targets=[];
  const narrow=matchMedia("(max-width:700px)");
  const motion=$("yardMotion");
  let timeOnly=false,full=false,stage;
  const day=86400;
  const when=t=>t==null?"—":hhmm(t)+(dayTag(t)?" ("+dayTag(t)+")":"");
  const stamp=c=>c.a===null?when(c.b)+" 开":c.b===null?when(c.a)+" 到":when(c.a)+" – "+when(c.b);
  const laneLabel=c=>c.face?(station.layout.numbered?"":"暂编 ")+c.face+" 台":"待核";
  const describe=c=>c.tr.name+"　"+stamp(c)+"　"+laneLabel(c)+(c.face?" · "+PlatformPlan.label(c):"");
  const yNames=rail.stations;
  picker.innerHTML=yNames.map(n=>'<option value="'+esc(n)+'">'+esc(n)+'站</option>').join("");
  const bypass=hankouPassages(rail,geometry);
  const active=c=>PlatformPlan.at(c,clock(),only);
  const coverage=(total,referenced,dated,similar,pending)=>[
    dated?"计划 "+dated:"","参考 "+(referenced-dated-similar),"相近 "+similar,
    "推演 "+(total-referenced-pending),"待核 "+pending
  ].filter(Boolean);
  function atStation(n){
    station=plan.stations[n]||plan.stations[yNames[0]];
    stage=new YardStage(motion,station,bypass);
    $("yardNext").disabled=only||!stage.schedule.starts.length;
    picker.value=station.name;chart.scrollTop=0;chart.scrollLeft=0;
    const {layout:l,calls,referenced,dated,similar=0,pending}=station;
    $("yardMeta").textContent=[l.platforms?.length?l.platforms.length+" 座站台":"",l.faces.length?l.faces.length+" 个站台面":"",l.tracks?l.tracks+" 股道":"",l.axis].filter(Boolean).join(" · ");
    $("yardCoverage").textContent=calls.length?"全日 "+calls.length+" 站次　"+coverage(calls.length,referenced,dated,similar,pending).join("　"):"当日停站待核";
    $("yardIssue").textContent=pending?pending+" 条台号待核，另行显示":"";
    $("yardNotice").textContent=(!l.numbered?"面号为暂编序号。":"")+(station.name==="汉口"?"站内与北侧站外分列。":"")+
      (stage.schedule.passes.length?"通过时刻和股道为推算，不计站台占用。":"本日未收录可核对的通过列车。");
    last="";paint();
  }
  function inspect(c){
    play(false);
    const field=PlatformPlan.field(station.layout,c.face);
    const reasons=[...new Set([c.reason,c.excluded,...c.ref.map(r=>r.reason)].filter(Boolean))];
    const sources=c.ref.map(r=>{
      const kind=r.source.includes("china-emu")?"中国动车组":r.source.includes("railgo")||r.source.includes("zenglingkun")?"RailGo":"站台资料";
      return '<a rel="noreferrer" target="_blank" href="'+esc(r.source)+'">'+(r.quality==="dated"?"当日计划":kind)+
        (r.previousCode?" · 原车次 "+esc(r.previousCode):"")+' · '+esc(r.platform)+' 台</a>';
    });
    const pointOnly=only&&c.level!=="model"&&(c.a===null||c.b===null);
    const interval=PlatformPlan.window(c,pointOnly);
    const precise=t=>t%60?hms(t):when(t);
    const timeText=pointOnly?"只标到发时点":precise(interval[0])+" – "+precise(interval[1]);
    const jumpTime=clamp(!pointOnly&&c.face&&c.a===null?Math.max(c.from,c.time-60):c.time,0,day-1);
    modal(esc(c.name)+"站 · "+esc(c.tr.name),'<div class="yardDetail"><strong'+(c.face&&c.similar?' class="similar"':'')+'>'+esc(field?field+" · "+laneLabel(c):laneLabel(c))+(c.face?"　"+PlatformPlan.label(c):"")+'</strong><span>'+
      esc(c.tr.start)+' → '+esc(c.tr.end)+'</span></div><p>'+PlatformPlan.timeLabel(c)+'　'+stamp(c)+(c.face?'<br>图示占用　'+timeText:"<br>台号待核，图示停靠不计入站台占用。")+'</p>'+
      (reasons.length?'<p>'+reasons.map(esc).join("<br>")+'</p>':"")+
      (sources.length?'<p>'+sources.join("　")+'<br>'+(c.level==="dated"?"采用当日计划，临时调整以车站通知为准。":"无法确认参考站台号在回放当日有效。")+'</p>':'<p>缺少可靠的具体站台记录。图示分配只用于回放。</p>')+
      (c.a===null||c.b===null?'<p>始发前和终到后的实际整备时间未知，斜纹部分是推算时段。</p>':"")+
      stockPanel.card(c.tr,c)+'<div class="yardActions"><button id="yardJump" class="filled">定位到 '+hhmm(jumpTime)+'</button><button id="yardTrain">地图查看列车 '+ico("ArrowUpRight")+'</button></div>');
    stockPanel.fill(c.tr,c);
    $("yardJump").onclick=()=>{
      $("dialog").close();
      if(only&&(!c.face||c.level==="model"))setFilter(false);
      seek(jumpTime);
      revealCall(c);
    };
    $("yardTrain").onclick=()=>{$("dialog").close();openTrain(c.tr,c.time,c.name);};
  }
  function revealLane(lane){
    const grid=YardMotion.grid(station,canvas.clientHeight,false,stage.schedule.pending);
    const row=grid.tracks.findIndex(r=>(r.face||r.lane)===lane);
    if(row<0)return;
    const y=grid.mid(row);
    if(y<chart.scrollTop+12||y>chart.scrollTop+chart.clientHeight-16)chart.scrollTop=Math.max(0,y-chart.clientHeight/2);
  }
  function revealCall(c){
    const lane=c.face||stage.schedule.pending.find(r=>r.calls.includes(c))?.lane;
    if(lane)revealLane(lane);
  }
  function focusPass(b,replay=false){
    if(only)setFilter(false);
    if(narrow.matches&&timeOnly)switchView(false);
    const move=stage.schedule.moves.find(v=>v.b===b);
    seek(Math.max(0,replay&&move?move.start:b.t));
    if(replay&&move)play(true);
    requestAnimationFrame(()=>{if(shown&&station.name===b.name)revealLane(b.lane);});
  }
  const passKind=b=>b.inside?"站内通过":"站外绕行";
  const nodeName=n=>esc(n.replace(/向$/,"方向"));
  const passTitle=b=>b.code+" · "+passKind(b)+" 约 "+hms(b.t)+" · "+b.route;
  function inspectPass(b){
    play(false);
    const note=b.tr.corridor?"万州北至南京南之间未公布客运停点，参照反向 D986 的分段用时估算，误差可能较大。":b.inside?"按相邻停站时刻与图内线路推算经过站心的时间。":"取列车在汉口站北侧京广正线上最接近站心的时刻。";
    const warning=b.conflict?"图示进路与其他列车冲突，暂不绘制动画。":b.near?"与 "+esc(b.near)+" 的推算时刻接近，动画已缩短，实际间隔待核。":"";
    modal(esc(b.name)+"站 · "+esc(b.tr.name),'<div class="yardDetail passDetail"><strong>'+passKind(b)+' · 约 '+hms(b.t)+'</strong><span>'+
      esc(b.tr.start)+' → '+esc(b.tr.end)+'</span></div>'+stockPanel.card(b.tr)+'<p>'+nodeName(b.from)+' → '+esc(b.name)+(b.inside?"站":"站北侧")+' → '+nodeName(b.to)+
      '<br>推定进路　'+esc(b.route)+'</p><p>'+note+'不办理本站客运，不计入站台占用。实际通过时刻和股道未获确认。'+warning+'</p>'+
      '<div class="yardActions passActions"><button class="filled" id="passLocate">定位到通过时刻</button>'+
      (b.conflict?"":'<button id="passPlay">'+ico("Play")+'回放通过</button>')+'<button id="passMap">地图查看 '+ico("ArrowUpRight")+'</button></div>');
    stockPanel.fill(b.tr);
    $("passLocate").onclick=()=>{$("dialog").close();focusPass(b);};
    if(!b.conflict)$("passPlay").onclick=()=>{$("dialog").close();focusPass(b,true);};
    $("passMap").onclick=()=>{$("dialog").close();openTrain(b.tr,b.t,b.name);};
  }
  function passRoster(){
    play(false);
    const list=stage.schedule.passes,inside=station.passes.length;
    const stats="站内通过 "+inside+" 次"+(station.name==="汉口"?"　北侧绕行 "+(list.length-inside)+" 次":"");
    modal(esc(station.name)+"站 · 通过列车",'<p>'+plan.date+'　'+stats+'</p>'+
      (list.length?'<div class="rosterTools"><input type="search" id="passFind" placeholder="搜索车次、方向或线路" aria-label="查找通过列车"><button id="passNext">下一趟通过</button></div>'+
      '<p class="passNote">时刻、股道均为推算。点击车次查看进路或回放，不计站台占用。</p><div id="roster" class="passRows"></div>':
      '<p>现有资料中没有可核对的本站通过列车，不能据此判断当日没有列车通过。</p>'));
    if(!list.length)return;
    const results=$("roster");
    let visible;
    const nextIndex=()=>Math.max(0,visible.findIndex(b=>b.t>=clock()));
    function filter(){
      const q=$("passFind").value.trim().toUpperCase();
      visible=list.filter(b=>[b.tr.name,b.from,b.to,b.route,passKind(b),b.tr.start,b.tr.end].some(x=>x.includes(q)));
      results.innerHTML=visible.map((b,i)=>'<button data-pass="'+i+'" title="'+esc(passTitle(b))+'"><b>'+esc(b.code)+'</b><time>约 '+hms(b.t)+'</time><span>'+nodeName(b.from)+' → '+nodeName(b.to)+'</span><small>'+passKind(b)+'</small></button>').join("")||'<p>无匹配列车</p>';
      results.scrollTop=q?0:Math.max(0,nextIndex()-1)*40;
      $("passNext").disabled=!visible.length;
    }
    $("passFind").oninput=filter;
    $("passNext").onclick=()=>{const b=visible[nextIndex()];$("dialog").close();focusPass(b,true);};
    results.onclick=e=>{
      const row=e.target.closest("[data-pass]");
      if(row){$("dialog").close();inspectPass(visible[row.dataset.pass]);}
    };
    filter();
  }
  function roster(){
    play(false);
    modal(esc(station.name)+"站 · 站次明细",'<div class="rosterTools"><input id="yardFind" type="search" aria-label="查找本站车次" placeholder="搜索车次或站台号"><button id="yardPending">只看待核</button></div><div id="roster"></div>');
    let pending=false;
    const results=$("roster");
    const filter=()=>{
      const q=$("yardFind").value.trim().toUpperCase().replace(/站?台$/,"");
      const faceQuery=/^\d+站?台$/.test($("yardFind").value.trim());
      const list=station.calls.filter(c=>(!pending||!c.face)&&(!q||(!faceQuery&&c.tr.name.includes(q))||c.face===q));
      results.innerHTML=list.map(c=>'<button data-call="'+esc(c.key)+'"><b>'+esc(c.code)+'</b><time>'+stamp(c)+'</time><span>'+esc(laneLabel(c))+'</span><small'+(c.face&&c.similar?' class="similar"':'')+'>'+PlatformPlan.label(c)+'</small></button>').join("")||'<p>无匹配站次</p>';
      if(!q&&!pending){
        const row=list.findIndex(c=>c.until>clock());
        results.scrollTop=40*Math.max(0,(row<0?list.length:row)-1);
      }
    };
    $("yardFind").oninput=filter;
    $("yardPending").onclick=()=>{pending=!pending;$("yardPending").setAttribute("aria-pressed",String(pending));filter();};
    results.onclick=e=>{const b=e.target.closest("[data-call]");if(b){$("dialog").close();inspect(plan.index.get(b.dataset.call));}};
    filter();
  }
  function explain(){
    const n=plan.records.length,m=plan.records.filter(c=>c.face&&c.level!=="model").length;
    const sum=key=>Object.values(plan.stations).reduce((count,s)=>count+(s[key]||0),0);
    const totals=coverage(n,m,sum("dated"),sum("similar"),sum("pending"));
    const files=plan.date==="2027-01-01"?"docs/":"data/"+plan.date+"/";
    modal("站台资料与推演规则",'<h3>'+esc(station.name)+'站</h3><p>'+esc(station.layout.note)+' '+(!station.layout.numbered?"站台面暂按位置顺编，编号和办客范围待核。":"")+
      ' 站台面号与股道号分列。图中线路、列车编组和道岔均作简化。</p>'+
      '<h3>站场动画</h3><p>列车沿股道减速到站，按时刻停留后加速离站。箭头指向运行方向，折返列车从来车一侧开出。「下一趟」可跳到下一次列车进出或通过并播放。</p>'+
      '<p>紫色箭头表示不停靠的列车。点「通过」查找本站通过及绕行车次。列车沿推定股道连续驶过，时段图只标经过时点，不分配停站色块。站场显示全日经过的列车，独立于地图的「过境推算」图层。</p>'+
      '<p>进站和离站各画最多 90 秒。相邻作业间隔较短时缩短动画。始发调入、终到调出方向沿用已知一端。接近或驶离中的列车不额外计入占用。台号有争议的列车在底部「待核」行显示，不计入实体站台占用。「仅有来源」关闭推算动画。</p>'+
      '<h3>站台号来源</h3><p>'+plan.date+' 共 '+n+' 个站次，'+m+' 个有可用的站台资料。<br>'+totals.join("　")+'</p>'+
      '<p>资料来自 <a href="https://api.railgo.dev/406961130e0" target="_blank" rel="noreferrer">RailGo</a> 和中国动车组等公开记录。「相近」表示参考行程与所选日期有差异，例如本站时刻或相邻停站有变化。「参考」和「相近」均不能确认当日安排。无法确认的来源冲突单列待核。</p>'+
      '<h3>占用时间</h3><p>经停取计划到达至开车，开车瞬间释放。始发提前最多 10 分钟，终到后最多保留 5 分钟，遇相邻车次缩短。斜纹表示这些估计时段。勾选「仅有来源」保留相近记录，隐藏推演分配和估时，始发、终到只留时点。</p>'+
      '<p>缺少站台号时按站场、方向和空档安排，图上用虚线标记。同一站台同一时刻最多分配一趟。空白只表示未匹配占用。点击车次可查来源，点击时间图空白处可跳时。<br>'+(localVersion?'<button id="localCSV">导出当前站台与通过表</button>':'<a href="'+files+'逐站次站台核查.csv" download>完整核查表</a>　<a href="'+files+'站台待补.csv" download>下载待补站次</a>　<a href="'+files+'逐站通过推算.csv" download>站内通过推算表</a>')+'</p>');
    if(localVersion)$("localCSV").onclick=exportCsv;
  }
  function paintChart(t,now,key){
    last=key;targets=[];
    const l=station.layout,light=isLight();
    const gray=light?"#566b7d":"#9fb5c8",ink=light?"#19324a":"#ebf2f8",rule=light?"#dee6ea":"#2a4056";
    const paper=light?"#ffffff":"#101c2b",stripe=light?"#f5f8fa":"#152638",steel=light?"#9aabba":"#5f778d";
    const model=light?"#3b6ba1":"#87b5ed";
    const showTracks=!narrow.matches||!timeOnly,showTimes=narrow.matches?timeOnly:!full;
    const pending=stage.schedule.pending;
    const w=chart.clientWidth,h=Math.max(chart.clientHeight,(YardMotion.rows(station).length+pending.length)*21+49),scale=Math.min(2,devicePixelRatio||1);
    const {tracks:rows,row,top,mid}=YardMotion.grid(station,h,false,pending);
    left=showTracks?(showTimes?Math.round(clamp(w*.46,310,790)):w):46;
    motion.hidden=!showTracks;
    motion.style.width=left+"px";
    motion.style.height=h+"px";
    line.hidden=!showTimes||!rows.length;
    right=w-12;
    if(canvas.width!==Math.ceil(w*scale)||canvas.height!==Math.ceil(h*scale)){
      canvas.width=Math.ceil(w*scale);canvas.height=Math.ceil(h*scale);
      canvas.style.width=w+"px";canvas.style.height=h+"px";
    }
    ctx.setTransform(scale,0,0,scale,0,0);
    function fill(x,y,ww,hh,color,r=0){
      ctx.fillStyle=color;
      if(r){ctx.beginPath();ctx.roundRect(x,y,ww,hh,r);ctx.fill();}
      else ctx.fillRect(x,y,ww,hh);
    }
    function write(str,x,y,color=ink,size=12,bold=false,align="center"){
      ctx.font=(bold?"600 ":"400 ")+size+'px "Segoe UI","Microsoft YaHei UI",sans-serif';
      ctx.textBaseline="middle";ctx.textAlign=align;ctx.fillStyle=color;ctx.fillText(str,x,y);
    }
    function stroke(x,y,u,v,color,weight=1){
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.strokeStyle=color;ctx.lineWidth=weight;ctx.stroke();
    }
    const X=value=>left+(right-left)*(value-start)/span;
    fill(0,0,w,h,paper);fill(0,0,w,35,stripe);
    if(!showTimes)return;
    if(!showTracks)write(l.numbered?"站台":"暂编",23,18,gray);
    if(!rows.length){write("站场布置待核",w/2,h/2,gray,16);return;}
    const endY=top+rows.length*row;
    rows.forEach((r,i)=>{
      if(i%2)fill(0,mid(i)-row/2,w,row,stripe);
      if(r.pass)fill(0,mid(i)-row/2,w,row,light?"#eef1f6":"#1b2d43");
      if(r.pending)fill(0,mid(i)-row/2,w,row,light?"#edf4fc":"#1b3048");
      stroke(0,mid(i)+row/2,w,mid(i)+row/2,rule);
    });
    const step=hours===1?600:hours===3?1800:14400;
    for(let at=start;showTimes&&at<=start+span;at+=step){
      const x=X(at);
      const labelX=x+(at===start?22:at===start+span?-21:0);
      if(Math.abs(labelX-X(t))>44&&(right-left>=370||(at-start)%(step*2)===0))write(at===day?"24:00":hhmm(at),labelX,18,gray,12);
      stroke(x,35,x,endY,rule);
      if(at<start+span){ctx.setLineDash([2,4]);stroke(X(at+step/2),35,X(at+step/2),endY,rule);ctx.setLineDash([]);}
    }
    const height=Math.min(24,row-7),text=light?"#ffffff":"#092032";
    rows.forEach((r,i)=>{
      const y=mid(i),list=r.pending?r.calls:station.assigned.get(r.face)||[];
      if(!showTracks){
        const parked=now.get(r.face);
        if(r.pending)write("待核",23,y,gray,12);
        else if(!r.pass){
          if(parked)fill(7,y-10,32,20,YardMotion.color(parked,light),4);
          write(r.face,23,y,parked?text:ink,13,true);
        }else write(r.outside?(r.lane==="out+"?"外下":"外上"):(r.kind||"通过"),23,y,gray,12);
      }
      if(i&&l.groups.some(g=>g.faces[0]===r.face))stroke(left,y-row/2,right,y-row/2,gray,1.2);
      const lanes=stage.schedule.lanes;
      const passes=lanes.get(r.lane||r.face)||[];
      const marks=only?[]:passes.filter(b=>b.t>=start&&b.t<start+span);
      if(r.pass&&!marks.length&&!r.outside)write(showTracks?"不临站台":r.pass,left+12,y,gray,11,false,"left");
      if(marks.length){
        const purple=light?"#7546a0":"#d7adff";
        const blocks=list.filter(c=>c.from<start+span&&c.until>start).map(c=>[X(c.from),X(c.until)]);
        const points=marks.map(b=>X(b.t));
        ctx.save();ctx.beginPath();ctx.rect(left,35,right-left,h);ctx.clip();
        for(const [j,b] of marks.entries()){
          const x=points[j],d=b.dir;
          const gap=Math.min(x-(points[j-1]??-Infinity),(points[j+1]??Infinity)-x);
          const half=Math.max(1,Math.min(5,gap*.42));
          ctx.fillStyle=purple;ctx.beginPath();
          ctx.moveTo(x-half*d,y-6);ctx.lineTo(x+half*d,y);ctx.lineTo(x-half*d,y+6);ctx.closePath();ctx.fill();
          let low=x-5,high=x+5;
          if(hours!==24){
            const width=b.code.length*7.4+3;
            for(const side of [1,-1]){
              const u=x+(side>0?8:-8-width),v=u+width;
              if(u<left+1||v>right-1||u<(points[j-1]??-Infinity)+6||v>(points[j+1]??Infinity)-6||
                 blocks.some(([a,z])=>v>=a-2&&u<=z+2))continue;
              write(b.code,u,y,purple,11,true,"left");
              blocks.push([u,v]);low=Math.min(low,u);high=Math.max(high,v);break;
            }
          }
          low=Math.max(left,low,(x+(points[j-1]??-Infinity))/2);
          high=Math.min(right,high,(x+(points[j+1]??Infinity))/2);
          targets.push({x:low,y:y-10,w:high-low,h:20,b});
        }
        ctx.restore();
      }
      for(const c of list){
        if(only&&(r.pending||c.level==="model"))continue;
        const [a,b]=PlatformPlan.window(c,only);
        if(a>=start+span||b<=start)continue;
        const x=X(Math.max(start,a)),ww=Math.max(2,X(Math.min(start+span,b))-x-1),y0=y-height/2;
        const estimated=r.pending||c.level==="model",color=YardMotion.color(c,light);
        fill(x,y0,ww,height,estimated?(light?"#dbe9f9":"#233e61"):color,Math.min(4,ww/2));
        if(estimated&&ww>4){
          ctx.setLineDash([3,2]);ctx.strokeStyle=model;ctx.lineWidth=1;ctx.strokeRect(x+.5,y0+.5,ww-1,height-1);ctx.setLineDash([]);
        }
        if(!only&&(c.a===null||c.b===null)){
          ctx.save();ctx.beginPath();ctx.rect(x,y0,ww,height);ctx.clip();
          for(let d=0;d<ww+height;d+=7)stroke(x+d,y0,x+d-height,y0+height,estimated?model+"36":"#ffffff38",1.5);
          ctx.restore();
        }
        if(ww>c.code.length*7.4+4)write(c.code,x+ww/2,y,estimated?color:text,12,true);
        targets.push({x,y:y0,w:ww,h:height,c});
      }
    });
    stroke(left,0,left,endY,steel);
    if(!station.calls.length)write("未匹配当日客运停站",left+18,endY+29,gray,13,false,"left");
    else if(only&&!station.referenced)write("本站暂无可用的站台记录",left+18,top+row*.5,gray,13,false,"left");
  }
  function draw(){
    if(!shown)return;
    const time=clock(),t=Math.floor(time);
    const now=new Map(),passing=[];
    for(const v of stage.schedule.minutes.get(Math.floor(time/60))||[]){
      if(v.c&&active(v.c))now.set(v.face,v.c);
      if(v.b&&!only&&v.start<=time&&time<v.end)passing.push(v.b.code);
    }
    const label="通过 "+stage.schedule.passes.length+(passing.length?" · "+passing.join("、"):"")+" ›";
    if($("yardPasses").textContent!==label)$("yardPasses").textContent=label;
    span=hours*3600;
    const step=hours===1?600:1800;
    start=clamp(Math.floor(t/step)*step-span/3,0,day-span);
    const tick=Math.floor((time-start)*100/span);
    const key=[station.name,hours,start,tick,only,isLight(),timeOnly,full,narrow.matches,...Array.from(now.values(),c=>c.key)].join("/");
    if(last!==key)paintChart(t,now,key);
    if(!motion.hidden)stage.draw(time,only);
    if(!line.hidden){
      line.style.transform="translateX("+(left+(right-left)*(time-start)/span)+"px)";
      line.style.height=canvas.style.height;
      const label=hhmm(t);
      if(line.firstChild.textContent!==label)line.firstChild.textContent=label;
      line.classList.toggle("nearEnd",t-start>span*.92);
    }
    const summary=station.calls.length?now.size+" / "+station.layout.faces.length+" 面占用":"无停站记录";
    if($("yardCount").textContent!==summary)$("yardCount").textContent=summary;
  }
  function hit(e){
    if(!motion.hidden&&e.offsetX<left)return stage.hit(e.offsetX,e.offsetY);
    return targets.find(v=>e.offsetX>=v.x&&e.offsetX<=v.x+v.w&&e.offsetY>=v.y&&e.offsetY<=v.y+v.h);
  }
  canvas.onmousemove=e=>{
    const v=hit(e);
    canvas.title=v?.c?(v.phase?v.phase+"　":"")+describe(v.c)+"　"+Stock.get(v.c.tr).text+"　预计位置 · "+StockStop.forCall(v.c,Stock.get(v.c.tr)).zone:v?.b?passTitle(v.b)+"　"+Stock.get(v.b.tr).text:e.offsetX>=left?"点击跳转时刻":"";
    canvas.style.cursor=v||e.offsetX>=left?"pointer":"default";
  };
  canvas.onclick=e=>{
    const v=hit(e);
    if(v?.c)inspect(v.c);
    else if(v?.b)inspectPass(v.b);
    else if(e.offsetX>=left&&e.offsetX<=right)seek(Math.round(start+span*(e.offsetX-left)/(right-left)));
  };
  function switchView(timeline){
    timeOnly=timeline;
    $("yardView").textContent=timeOnly?"站场图":"时段图";
    paint();
  }
  function expand(value){
    full=value;
    $("yardFull").textContent=full?"显示时段":"放大站场";
    $("yardFull").setAttribute("aria-pressed",String(full));
    paint();
  }
  $("yardFull").onclick=()=>expand(!full);
  $("yardNext").onclick=()=>{
    const starts=stage.schedule.starts;
    const next=starts.find(event=>event.start>clock()+.5)||starts[0];
    if(!next)return;
    if(narrow.matches)switchView(false);
    revealLane(next.v.face);
    seek(next.start);
    play(true);
  };
  $("yardView").onclick=()=>switchView(!timeOnly);
  for(const btn of document.querySelectorAll("[data-hours]"))btn.onclick=()=>{
    hours=+btn.dataset.hours;
    for(const b of btn.parentNode.children)b.setAttribute("aria-pressed",String(b===btn));
    if(narrow.matches)switchView(true);else expand(false);
  };
  picker.onchange=()=>atStation(picker.value);
  $("yardList").onclick=roster;
  $("yardPasses").onclick=passRoster;
  $("yardInfo").onclick=explain;
  $("yardToMap").onclick=()=>openStation(station.name);
  function setFilter(value){
    only=value;
    $("sourcedOnly").checked=value;
    $("yardNext").disabled=only||!stage.schedule.starts.length;
    paint();
  }
  $("sourcedOnly").onchange=e=>setFilter(e.target.checked);
  new ResizeObserver(()=>{if(shown){last="";paint();}}).observe(chart);
  function focus(visit){
    if(narrow.matches&&timeOnly)switchView(false);
    if(only&&(!visit.face||visit.level==="model"))setFilter(false);
    const t=visit.a===null&&!only&&visit.face?Math.max(visit.from,visit.time-1):visit.time;
    seek(t);draw();revealCall(visit);
  }
  return {draw,bypass,invalidateStock(){if(stage)stage.last=null;},focus,passRoster,showPass(passage){
    const match=stage.schedule.passes.find(b=>b.tr===passage.tr&&b.t===passage.t&&b.inside);
    if(match)focusPass(match);
  },display(value,n){shown=value;if(value)atStation(n||station?.name||"武汉");}};
}

function hankouPassages(rail,geometry){
  const bypass=[];
  for(const tr of rail.trains){
    for(const s of tr.sections.filter(isHankouBypass)){
      // Find the projection of the passenger station on the outside main line.
      const {pts,lengths,length}=s.edge,[x,y]=geometry.nodes.汉口;
      let best=Infinity,f=0;
      for(let i=1;i<pts.length;i++){
        const [u,v]=pts[i-1],[p,q]=pts[i],dx=p-u,dy=q-v;
        const z=clamp(((x-u)*dx+(y-v)*dy)/(dx*dx+dy*dy||1),0,1);
        const dist=Math.hypot(u+z*dx-x,v+z*dy-y);
        if(dist<best){best=dist;f=(lengths[i-1]+z*(lengths[i]-lengths[i-1]))/length;}
      }
      const t=Math.round(s.a+(s.b-s.a)*(s.reverse?1-f:f));
      if(t>=0&&t<86400)bypass.push({tr,t,code:s.code,from:s.n,to:s.dest,inside:false});
    }
  }
  return bypass;
}
