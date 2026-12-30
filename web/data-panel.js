"use strict";
function makeDataPanel({rail,plan,yard,$,modal,esc,changeDay,refreshDates,bundledDay}){
  let job=null;
  const format=v=>v.toLocaleString("en-US");
  const stamp=()=>new Date().toISOString().replace(/\D/g,"").slice(0,17);
  const data=rail.data,fmtDay=d=>d.replaceAll("-",".");
  const packet=()=>Snapshot.pack(rail,window.PLATFORM_DATA,localPacket?.updated||new Date().toISOString(),localPacket?.report);
  const signalEnd=()=>job?.abort();
  window.addEventListener("pagehide",signalEnd);
  function file(name,content,type){
    const target=document.createElement("a"),uri=URL.createObjectURL(new Blob([content],{type}));
    target.href=uri;target.download=name;
    document.body.append(target);target.click();target.remove();
    setTimeout(()=>URL.revokeObjectURL(uri),15000);
  }
  const exporters={
    gtfs:()=>file("wuhan-"+data.date+"-gtfs.zip",RailExchange.gtfs(rail),"application/zip"),
    geo:()=>file("wuhan-"+data.date+"-network.geojson",RailExchange.geojson(rail),"application/geo+json"),
    csv:()=>file("wuhan-"+data.date+"-platforms.csv",RailExchange.csv(rail,plan,yard.bypass),"text/csv;charset=utf-8"),
    json:()=>file("wuhan-"+data.date+".json",JSON.stringify(packet()),"application/json")
  };
  function reviewText(report,raw){
    const items=report.review.map(r=>{
      const train=raw.trains.find(t=>t.id===r.id);
      return (train?.codes[0]||"")+ (r.kind==="time"?" "+r.station+"时刻":" 开行状态");
    });
    return items.join("、")+"待核";
  }
  function show(){
    const current=LocalReplays.day();
    modal("运行图数据",`
      <section id="dataPane">
        <div class="feedHeader"><label for="feedDay">更新日期 · 北京时间</label>
          <button id="useNow">今天</button><button id="useReplay">当前回放日</button>
        </div>
        <div class="feedActions">
          <input id="feedDay" type="date" value="${current}" required>
          <button id="fetchSchedule">更新并保存</button>
        </div>
        <div class="storeRow"><span id="storeLocation">保存到此浏览器</span>
          <button id="folderPick" hidden>另存到文件夹</button><button id="folderForget" hidden>取消另存</button>
        </div>
        <div id="feedResult" role="status" aria-live="polite">
          <span id="feedState">联网获取客运时刻，保留三版原始数据。站台使用历史参考或推算值。</span>
          <button id="openFeed" hidden>打开新版本 →</button>
        </div>
        <div class="fileHeading"><h3>导出当前回放</h3><span>${fmtDay(data.date)} · ${localVersion?"本地版":"内置版"}</span></div>
        ${localVersion&&localPacket?.report?.alternatives?.length?
          '<div class="feedSources">有 '+localPacket.report.alternatives.length+' 趟市内时刻存在来源分歧，备份中保留了对照记录。</div>':""}
        ${localVersion&&localPacket?.report?.review?.length?
          '<div class="feedSources">'+esc(reviewText(localPacket.report,data))+'。</div>':""}
        <div class="dataFiles">
          <button data-save="gtfs"><strong>GTFS</strong><span>客运时刻 · ZIP</span></button>
          <button data-save="geo"><strong>GeoJSON</strong><span>车站与轨道</span></button>
          <button data-save="csv"><strong>CSV</strong><span>站台与通过</span></button>
          <button data-save="json"><strong>JSON</strong><span>完整回放备份</span></button>
        </div>
        <div class="fileFooter">
          <button id="importReplay">导入回放备份</button><input type="file" id="importFile" hidden accept=".json,application/json">
          <a href="docs/数据交换格式.md" target="_blank" rel="noreferrer">格式与来源 ↗</a>
        </div>
        <div class="fileHeading">
          <label for="localDay">本地更新版</label><span id="localCount">正在读取…</span>
        </div>
        <div class="localTools" hidden>
          <select id="localDay" aria-label="选择要管理的本地更新日期"></select>
          <button id="deleteLocal">删除此日</button>
        </div>
        <div id="localNotice" role="status" aria-live="polite"></div>
        <small class="localHint">直接打开网页时，数据保存在当前浏览器。双击「启动运行图.cmd」使用项目内的独立配置。迁移旧数据时，请先在原浏览器导出 JSON，再到新窗口导入。清理前请备份。</small>
      </section>`);
    const root=$("dataPane"),day=$("feedDay"),go=$("fetchSchedule"),open=$("openFeed");
    const localDay=$("localDay"),remove=$("deleteLocal"),notice=$("localNotice");
    let directory=null,ready="",stored=[],reading=0;
    const status=(message,style="")=>{
      if(!root.isConnected)return;
      $("feedState").textContent=message;$("feedResult").className=style;
      open.hidden=style!=="success";
    };
    const error=e=>status(e.name==="QuotaExceededError"?"本地存储空间不足，未替换原版本。":
      e.name==="AbortError"?"已停止更新。":"未完成 · "+e.message,"error");
    const busy=(working,deleting=false)=>{
      if(!root.isConnected)return;
      for(const id of ["feedDay","folderPick","folderForget","importReplay","useNow","useReplay","localDay","deleteLocal","openFeed"])$(id).disabled=working;
      go.disabled=deleting;
      go.textContent=working&&!deleting?"取消更新":"更新并保存";
      go.classList.toggle("working",working&&!deleting);
    };
    async function refreshStored(preferred){
      const request=++reading;
      const list=await refreshDates();
      if(!root.isConnected||request!==reading)return;
      stored=list.slice().reverse();
      localDay.replaceChildren();
      for(const item of stored){
        const current=localVersion&&item.date===data.date;
        const count=Number.isInteger(item.trips)?" · "+format(item.trips)+" 趟":"";
        const label=fmtDay(item.date)+(current?" · 当前回放":"")+count;
        localDay.add(new Option(label,item.date));
      }
      if(stored.some(item=>item.date===preferred))localDay.value=preferred;
      localDay.parentElement.hidden=!stored.length;
      $("localCount").textContent=stored.length?"已保存 "+stored.length+" 天":"暂无本地更新";
    }
    refreshStored(data.date).catch(()=>{
      if(root.isConnected)$("localCount").textContent="无法读取本地数据";
    });
    localDay.onchange=()=>{notice.textContent="";};
    remove.onclick=async()=>{
      const item=stored.find(row=>row.date===localDay.value);
      if(job||!item)return;
      const active=localVersion&&item.date===data.date;
      const back=active?"\n删除后将打开 "+bundledDay()+" 内置版。":"";
      if(!confirm("删除 "+item.date+" 的本地更新版？\n内置运行图和已导出的 JSON 文件将保留。"+back))return;
      job=new AbortController();
      busy(true,true);
      let deleted=false;
      try{
        await LocalReplays.remove(item,job.signal);
        deleted=true;
        if(active){changeDay(bundledDay(),false,true);return;}
        if(ready===item.date){ready="";status("已删除刚保存的本地更新版。");}
        notice.textContent="已删除 "+item.date+" 的本地更新版。";
      }catch(e){
        if(job.signal.aborted)return;
        notice.textContent=e.message;
        if(ready===item.date){ready="";status("请重新选择本地版本。");}
      }finally{
        try{if(!deleted||!active)await refreshStored(item.date);}
        catch{notice.textContent+=" 日期列表未刷新，请重新打开数据面板。";}
        job=null;busy(false);
      }
    };
    const locationLabel=()=>{
      if(!root.isConnected)return;
      $("storeLocation").textContent=directory?"此浏览器 + "+directory.name:"保存到此浏览器";
      $("folderForget").hidden=!directory;
      $("folderPick").textContent=directory?"更换目录":"另存到文件夹";
    };
    if(typeof window.showDirectoryPicker==="function"){
      $("folderPick").hidden=false;
      LocalReplays.directory().then(h=>{if(!directory&&h){directory=h;locationLabel();}}).catch(()=>{});
      $("folderPick").onclick=async()=>{
        try{
          directory=await window.showDirectoryPicker({id:"wuhan-rail",mode:"readwrite"});
          locationLabel();await LocalReplays.setDirectory(directory);
        }catch(e){if(e.name!=="AbortError")error(e);}
      };
      $("folderForget").onclick=async()=>{
        try{await LocalReplays.setDirectory(null);directory=null;locationLabel();}catch(e){error(e);}
      };
    }
    $("useNow").onclick=()=>{day.value=LocalReplays.day();};
    $("useReplay").onclick=()=>{day.value=data.date;};
    open.onclick=()=>{if(ready)changeDay(ready,true);};
    $("dialog").addEventListener("close",signalEnd,{once:true});
    root.querySelectorAll("[data-save]").forEach(btn=>btn.onclick=()=>{
      try{exporters[btn.dataset.save]();}catch(e){error(e);}
    });
    async function copyFolder(bundle,handle,signal){
      const name="wuhan-"+bundle.rail.date+"-"+stamp()+".json";
      signal.throwIfAborted();
      const target=await handle.getFileHandle(name,{create:true});
      const writer=await target.createWritable();
      const cancel=()=>writer.abort().catch(()=>{});
      signal.addEventListener("abort",cancel,{once:true});
      try{
        signal.throwIfAborted();
        await writer.write(JSON.stringify(bundle));
        signal.throwIfAborted();
        await writer.close();
      }catch(e){cancel();throw e;}
      finally{signal.removeEventListener("abort",cancel);}
      return name;
    }
    async function run(input){
      if(job){signalEnd();return;}
      if(!input&&!day.reportValidity())return;
      const date=day.value;
      job=new AbortController();
      const {signal}=job;
      notice.textContent="";
      busy(true);
      try{
        let bundle,base,mirror=null,folderNote="";
        if(input){
          if(input.size>12000000)throw Error("请选择由本站导出的回放 JSON。");
          status("正在读取备份…","progress");
          bundle=JSON.parse(await input.text());
          bundle.updated=new Date().toISOString();
        }else{
          if(directory){
            try{
              if(await directory.requestPermission({mode:"readwrite"})==="granted")mirror=directory;
              else folderNote="目录未获授权，仅保存在浏览器。";
            }catch{folderNote="无法访问目录，仅保存在浏览器。";}
          }
          let feeds;
          [base,feeds]=await Promise.all([Snapshot.baseline(date,signal),
            DailyFeed.load(date,signal,s=>status(s,"progress"))]);
          signal.throwIfAborted();
          status("正在匹配停站、区间和站台资料…","progress");
          await new Promise(r=>setTimeout(r,0));
          signal.throwIfAborted();
          const extra=await DailyCheck.supplement(feeds,date,base.rail,signal,s=>status(s,"progress"));
          bundle=ReplayUpdate.build(feeds,date,base,LocalReplays.day(),extra);
        }
        signal.throwIfAborted();
        const validated=Snapshot.verify(bundle,!!input);
        const {rail:raw,report:log}=bundle;
        const trips=raw.trains.length-raw.through;
        const {packet:existing,info}=await LocalReplays.current(raw.date);
        if(!input)Snapshot.checkUpdate(bundle,base.rail,existing);
        if(input&&existing&&!confirm("替换 "+raw.date+" 的本地更新版？内置版本不受影响。")){
          status("已保留原来的本地版。");return;
        }
        status("正在保存 "+raw.date+" 运行图…","progress");
        await LocalReplays.save(bundle,signal,info??null);
        ready=raw.date;
        await refreshStored(ready);
        if(mirror){
          try{folderNote="另存为 "+await copyFolder(bundle,mirror,signal)+"。";}
          catch{folderNote="文件夹写入失败，仍可从浏览器导出备份。";}
        }
        const notes=[];
        if(log?.missingDays?.length)notes.push("相邻日清单缺失，跨日行程依照内置版");
        if(log?.review?.length)notes.push(reviewText(log,raw));
        if(log?.alternatives?.length)notes.push(log.alternatives.length+" 趟市内时刻存在来源分歧，已保留对照");
        if(log?.checkedTimes)notes.push(log.checkedTimes+" 趟与已核时刻相符");
        if(log?.issues?.length)notes.push(log.issues.length+" 趟有未映射区段");
        if(log?.invalid?.length)notes.push(log.invalid.length+" 条异常记录已排除");
        if(log?.supplements?.length)notes.push("按日期补入 "+log.supplements.length+" 趟已核时刻");
        if(log?.retained?.length)notes.push("沿用 "+log.retained.length+" 条原版补录");
        if(!input)notes.push(log?.newcity?"含 "+log.newcity+" 趟按本地运行图补入的新城快线":"未附加新城快线");
        const summary=fmtDay(ready)+" 已保存至此浏览器 · "+format(trips)+" 趟停靠行程，"+
          format(validated.plan.records.length)+" 站次。";
        status(summary+notes.join("，")+(notes.length?"。":"")+folderNote,"success");
      }catch(e){
        if(!signal.aborted)error(e);else status("已停止更新。");
      }finally{job=null;busy(false);}
    }
    go.onclick=()=>run();
    $("importReplay").onclick=()=>$("importFile").click();
    $("importFile").onchange=e=>{
      const input=e.target.files[0];e.target.value="";
      if(input)run(input);
    };
  }
  $("dataButton").onclick=show;
  return {show,csv:exporters.csv};
}
