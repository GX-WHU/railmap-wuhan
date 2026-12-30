"use strict";
// 同一趟环线可两次到同一站，按行程和站序索引。
class PlatformPlan {
  constructor(rail, layouts, bundle){
    this.rail=rail;
    this.stations={};
    this.index=new Map();
    this.sources=new Map();
    this.excluded=new Map();
    this.records=[];
    this.date=rail.data.date;
    if(bundle?.date===this.date){
      for(const [id,k,why] of bundle.skipped||[])this.excluded.set(id+"|"+k,why);
      const seen=new Set();
      for(const row of bundle.records||[]){
        const tr=rail.byId.get(row.id),stop=tr?.stops[row.k];
        if(!stop||!stop[3]||stop[0]!==row.station||stop[1]!==row.a||stop[2]!==row.b||tr.name!==row.name)continue;
        const key=row.id+"|"+row.k;
        const signature=[key,row.platform,row.source,row.quality,row.blocked,row.previousId,row.similar].join("|");
        if(seen.has(signature))continue;
        seen.add(signature);
        if(!this.sources.has(key))this.sources.set(key,[]);
        this.sources.get(key).push(row);
      }
    }
    for(const name of rail.stations){
      const layout=layouts[name]||{faces:[],groups:[],note:"站台资料待核"};
      PlatformPlan.checkLayout(name,layout);
      const calls=rail.byStation[name].calls.map(stop=>this.visit(name,stop)).sort((x,y)=>x.time-y.time||x.tr.key-y.tr.key);
      const assigned=this.allocate(name,layout,calls);
      this.stations[name]={name,layout,calls,assigned,passes:rail.byStation[name].passes,
        referenced:calls.filter(c=>c.face&&c.level!=="model").length,
        similar:calls.filter(c=>c.face&&c.similar).length,
        dated:calls.filter(c=>c.face&&c.level==="dated").length,
        pending:calls.filter(c=>!c.face).length};
      this.records.push(...calls);
    }
  }
  get(tr,k){return this.index.get(tr.id+"|"+k);}
  visit(name,{tr,k,a,b}){
    const key=tr.id+"|"+k;
    const time=a??b;
    const path=tr.paths.find(run=>run.some(p=>p[0]===name&&p[1]===time))||[];
    const i=path.findIndex(p=>p[0]===name&&p[1]===time);
    const prev=path[i-1]?.[0]||"",next=path[i+1]?.[0]||"";
    const ref=this.sources.get(key)||[];
    const code=this.rail.eventCode(tr,k,b===null?"arr":"dep");
    const inbound=a===null?code:this.rail.eventCode(tr,k,"arr");
    const entry={name,tr,k,code,inbound,key,a,b,time,prev,next,ref,face:null,level:"model",reason:"",
      similar:false,excluded:this.excluded.get(key)||"",
      from:time,until:b!==null&&b>time?b:time+1};
    this.index.set(key,entry);
    return entry;
  }
  static at(c,t,sourceOnly=false){
    if(!c.face||(sourceOnly&&c.level==="model"))return false;
    if(sourceOnly&&(c.a===null||c.b===null))return Math.floor(t)===c.time;
    return c.from<=t&&t<c.until;
  }
  static window(c,sourceOnly=false){
    if(sourceOnly&&(c.a===null||c.b===null))return [c.time,c.time+1];
    return [c.from,c.until];
  }
  static timeLabel(c){
    if(c.a===null)return "始发";
    if(c.b===null)return "终到";
    return "经停";
  }
  static field(layout,face){
    if(!face||layout.groups.length<2)return "";
    return layout.groups.find(g=>g.faces.includes(face))?.name||"";
  }
  static label(c){
    if(!c.face)return "待核";
    if(c.similar)return "相近";
    return ({dated:"计划",reference:"参考",model:"推演"})[c.level];
  }
  static checkLayout(name,layout){
    const faces=new Set(layout.faces);
    const sameFaces=list=>list.length===faces.size&&new Set(list).size===faces.size&&list.every(f=>faces.has(f));
    if(faces.size!==layout.faces.length||!layout.faces.every(f=>typeof f==="string"&&/^[1-9]\d*$/.test(f))||
       (layout.platforms&&!sameFaces(layout.platforms.flat()))||
       (layout.groups?.length&&!sameFaces(layout.groups.flatMap(g=>g.faces)))){
      throw Error(name+"站台面有缺漏、重复或分场错误");
    }
    const tracks=Object.entries(layout.trackByFace||{});
    if(tracks.some(([f,t])=>!faces.has(f)||!t)||new Set(tracks.map(([,t])=>String(t))).size!==tracks.length){
      throw Error(name+"站台与股道对应错误");
    }
    for(const list of Object.values(layout.access||{})){
      if(!list.length||new Set(list).size!==list.length||list.some(f=>!faces.has(f)))throw Error(name+"接入线路的站台号错误");
    }
    if(layout.toward){
      const sides=new Set(Object.values(layout.toward));
      if(sides.size!==2||[...sides].some(f=>!faces.has(f)))throw Error(name+"站台方向表错误");
    }
  }
  // access 表示通常可接入的站场。小站的 toward 按开往的相邻节点记，终到时取来向的另一侧。
  static routeFaces({prev,next},layout){
    const nodes=[prev,next].filter(Boolean);
    if(!nodes.length||layout.reserved)return [];
    if(layout.access)return layout.faces.filter(f=>nodes.every(n=>layout.access[n]?.includes(f)));
    if(!layout.toward)return layout.faces;
    const side=layout.toward;
    if(nodes.some(n=>!side[n]))return [];
    const f=next?side[next]:Object.values(side).find(v=>v!==side[prev]);
    return f?[f]:[];
  }
  // 分场内按通常行车方向选择。折返看两端实际来向，不用车次前缀推断。
  static preferred({name,prev,next},faces){
    let min=1,max=Infinity;
    if(name==="武汉"){
      if(next==="肖马杨")min=13;
      else if(prev==="肖马杨")return faces.filter(f=>+f<=4||+f>=16);
      else if(next==="横店东"||next==="丹水池"){
        if(prev==="咸宁北向")max=6;
        else if(!prev)return faces.filter(f=>+f<=10||+f>=16);
        else max=10;
      }else if(prev&&next==="咸宁北向")min=9;
      else if(prev==="咸宁北向")max=10;
    }else if(name==="汉口"){
      if(prev==="后湖"||next==="后湖"||(prev==="汉西"&&!next))min=13;
      else max=13;
    }else if(name==="武昌"&&prev&&next){
      if(next==="汉西")max=5;
      else if(prev==="汉西")min=4;
    }
    return faces.filter(f=>+f>=min&&+f<=max);
  }
  allocate(name,layout,calls){
    const lanes=new Map(layout.faces.map(f=>[f,[]]));
    const candidates=new Map();
    // 同一时刻前车刚开、后车已停稳，无法绘制两次进出站动作。
    const overlaps=(x,y)=>x.time<=(y.b??y.time)&&y.time<=(x.b??x.time);
    const routes=new Map();
    const route=c=>{
      const key=c.prev+"|"+c.next;
      if(!routes.has(key)){
        const allowed=PlatformPlan.routeFaces(c,layout);
        routes.set(key,{allowed,pool:PlatformPlan.preferred(c,allowed),counts:new Map()});
      }
      return routes.get(key);
    };
    const prior=new Map();
    for(const c of calls){
      if(!c.ref.length)continue;
      const dated=c.ref.filter(r=>r.quality==="dated");
      const best=dated.length?dated:c.ref;
      const blocked=best.find(r=>r.blocked);
      if(blocked){c.reason=blocked.blocked;continue;}
      const numbers=[...new Set(best.map(r=>String(r.platform)))];
      if(numbers.length!==1||!lanes.has(numbers[0])){
        c.reason=numbers.length===1?"编号与站台资料不符":"不同来源的站台号不一致";
        continue;
      }
      const f=numbers[0];
      if(!route(c).allowed.includes(f)&&!(dated.length&&layout.toward&&!layout.reserved)){
        c.reason="候选 "+f+" 台与本站接入线路或通常停靠方向不符";
        continue;
      }
      c.level=dated.length?"dated":"reference";
      c.similar=!dated.length&&best.every(r=>r.similar);
      // 跨午夜的同一车组有两个始发日，环线起终点也分别核对。
      if(!dated.length)for(const r of best){
        if(!r.previousId)continue;
        const id=[r.previousId,c.tr.day,PlatformPlan.timeLabel(c)].join("|");
        const duplicate=prior.get(id);
        if(duplicate&&duplicate.tr.id!==c.tr.id){
          c.reason=duplicate.reason="同一旧图站次对应多趟列车";
        }else prior.set(id,c);
      }
      if(!candidates.has(f))candidates.set(f,[]);
      candidates.get(f).push(c);
    }
    // 先排有来源的占用，冲突记录保留原值供查阅。
    for(const [f,list] of candidates){
      const usable=list.filter(c=>!c.reason);
      for(const c of usable){
        const other=usable.find(x=>x!==c&&overlaps(c,x)&&(x.level==="dated"||c.level!=="dated"));
        if(other){
          c.reason="与 "+other.code+" 的站台记录冲突";
          continue;
        }
        c.face=f;
        lanes.get(f).push(c);
        const {pool,counts}=route(c);
        if(c.level==="reference"&&!pool.includes(f))c.reason="历史站台与通常行车方向有别，实际进路待核";
        counts.set(f,(counts.get(f)||0)+(c.similar?0.4:1));
      }
    }
    for(const c of calls){
      if(c.face||c.reason)continue;
      const {pool,counts}=route(c);
      const start=c.a??c.b-600,end=c.b??c.a+300;
      let best=-Infinity;
      for(const [i,f] of pool.entries()){
        const lane=lanes.get(f);
        if(lane.some(x=>overlaps(x,c)))continue;
        const clearance=lane.reduce((d,x)=>Math.min(d,Math.max(start-x.until,x.from-end)),600);
        // 始发、终到优先留出整备空档，尽量少占用正线。
        const mainline=name==="武汉"&&(f==="7"||f==="8");
        const through=name==="武汉东"&&(!c.prev||!c.next)&&(f==="3"||f==="4");
        const score=Math.log1p(counts.get(f)||0)*5+clearance/90-lane.length*.18-i*.002-(mainline?20:0)-(through?6:0);
        if(score>best){c.face=f;best=score;}
      }
      if(c.face){
        lanes.get(c.face).push(c);
        const field=PlatformPlan.field(layout,c.face);
        c.reason=(field?field+"，":"")+(counts.has(c.face)?"同方向参考记录及空档推演":"按可用空档推演");
      }else c.reason=pool.length?"没有可用站台空档":"接入线路与站台布置待核";
    }
    // 估计的整备时段只能用前后停站之间的空档。
    for(const list of lanes.values()){
      list.sort((x,y)=>x.time-y.time);
      list.forEach((c,i)=>{
        const prev=list[i-1],next=list[i+1];
        if(c.a===null){
          c.from=Math.max(c.time-600,prev?.until??-Infinity);
          c.until=c.time;
        }
        if(c.b===null){
          // 终到后又始发时，按通常的 5 分钟和 10 分钟分配短空档。
          const limit=next?.a===null?c.time+Math.ceil((next.time-c.time)/3):next?.time;
          c.until=Math.min(c.time+300,limit??Infinity);
        }
      });
    }
    return lanes;
  }
}
if(typeof module!=="undefined")module.exports=PlatformPlan;
