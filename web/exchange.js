"use strict";
// 纯数据接口。浏览器负责下载，Node 可以直接将返回值写入文件。
(function(root){
  const commonJS=typeof module==="object"&&module.exports;
  const env=()=>typeof window==="object"?window:root;
  const encoder=new TextEncoder();
  const DAY=86400;
  const dateMs=day=>{
    const n=Date.parse(day+"T00:00:00Z");
    if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==day)throw Error("日期无效 "+day);
    return n;
  };
  const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&
    Math.abs(p[0])<=180&&Math.abs(p[1])<=90&&(p[0]!==0||p[1]!==0);
  function field(value){
    const s=String(value??"");
    return /[",\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
  }
  const row=values=>values.map(field).join(",")+"\r\n";
  const pad=n=>String(n).padStart(2,"0");
  // GTFS 小时从始发日零点连续计数，跨夜、跨两夜均不折回 00。
  const clock=t=>[Math.floor(t/3600),Math.floor(t/60)%60,t%60].map(pad).join(":");

  // ZIP 的 STORE 模式无需压缩库，固定时间字段保证同一版的导出可逐字节比对。
  const crcTable=Uint32Array.from({length:256},(_,i)=>{
    for(let bit=0;bit<8;bit++)i=(i>>>1)^((i&1)?0xedb88320:0);
    return i;
  });
  function crc32(bytes){
    let crc=0xffffffff;
    for(const b of bytes)crc=(crc>>>8)^crcTable[(crc^b)&255];
    return (crc^0xffffffff)>>>0;
  }
  function zip(files,notice){
    const entries=Object.entries(files).map(([name,rows])=>({
      name:encoder.encode(name),bytes:encoder.encode(rows.map(row).join(""))
    }));
    const comment=encoder.encode(notice);
    const length=entries.reduce((n,e)=>n+76+2*e.name.length+e.bytes.length,22+comment.length);
    if(length>0xffffffff||comment.length>65535)throw Error("数据超出 ZIP 格式上限");
    const out=new Uint8Array(length),view=new DataView(out.buffer);
    let pos=0;
    const u16=n=>{view.setUint16(pos,n,true);pos+=2;};
    const u32=n=>{view.setUint32(pos,n,true);pos+=4;};
    const put=data=>{out.set(data,pos);pos+=data.length;};
    function header(e){
      u16(20);u16(0x800);u16(0);u16(0);u16(0x21);
      u32(e.crc);u32(e.bytes.length);u32(e.bytes.length);u16(e.name.length);u16(0);
    }
    for(const e of entries){
      e.offset=pos;e.crc=crc32(e.bytes);
      u32(0x04034b50);header(e);put(e.name);put(e.bytes);
    }
    const start=pos;
    for(const e of entries){
      u32(0x02014b50);u16(20);header(e);u16(0);u16(0);u16(0);u32(0);u32(e.offset);put(e.name);
    }
    const size=pos-start;
    u32(0x06054b50);u16(0);u16(0);u16(entries.length);u16(entries.length);
    u32(size);u32(start);u16(comment.length);put(comment);
    return out;
  }

  function gtfs(rail,coords=env().STOP_COORDS||(commonJS&&require("./stop-coords.js")),{onlyCalls=false}={}){
    if(!coords)throw Error("缺少车站坐标表");
    const midnight=dateMs(rail.data.date);
    const stations=new Map(),routes=new Map(),dates=new Set(),ids=new Set(),missing=new Set();
    const times=[["trip_id","arrival_time","departure_time","stop_id","stop_sequence","pickup_type","drop_off_type"]];
    const trips=[["route_id","service_id","trip_id","trip_headsign","trip_short_name"]];
    const operators={
      CR:["中国国家铁路集团有限公司","https://www.12306.cn/"],
      HB:["湖北铁路集团轨道运营有限公司","https://www.hb-railway.cn/"]
    };
    const used=new Set(),notes=new Set();
    function station(name){
      if(!name)throw Error("客运站名为空");
      if(stations.has(name))return stations.get(name)[0];
      const xy=coords[name];
      if(!point(xy)){missing.add(name);return "";}
      // 由站名生成稳定 ID，避免同一车站多电报码或更新后排序改变。
      const id="s"+Array.from(name,c=>c.codePointAt(0).toString(16)).join("_");
      stations.set(name,[id,name,xy[1],xy[0]]);
      return id;
    }
    for(const tr of rail.trains){
      if(onlyCalls&&tr.pass)continue;
      if(!tr.id||ids.has(tr.id)||tr.stops.length<2)throw Error("行程重复或不完整 "+tr.id);
      ids.add(tr.id);
      const code=tr.codes.join("/"),agency=tr.src==="newcity"?"HB":"CR";
      const offset=(midnight-dateMs(tr.day))/1000,day=tr.day.replaceAll("-","");
      const route=agency+"_"+tr.codes.join("_");
      used.add(agency);dates.add(day);
      if(!routes.has(route))routes.set(route,[route,agency,code,tr.start+"—"+tr.end,2,tr.uncertain||""]);
      if(tr.uncertain)notes.add(code+" "+tr.uncertain);
      trips.push([route,"d"+day,tr.id,tr.end,code]);
      let last=-1;
      tr.stops.forEach(([name,arr,dep],i)=>{
        const first=i===0,terminal=i===tr.stops.length-1;
        if((arr==null)!==first||(dep==null)!==terminal)throw Error("缺少到发时刻 "+tr.id+" "+name);
        const a=(arr??dep)+offset,b=(dep??arr)+offset;
        if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<=last||b<a||first&&a>=DAY)
          throw Error("始发日期或全程时序错误 "+tr.id+" "+name);
        last=b;
        times.push([tr.id,clock(a),clock(b),station(name),i+1,terminal?1:0,first?1:0]);
      });
    }
    if(!ids.size)throw Error("没有可导出的客运行程");
    if(missing.size)throw Error("缺少有效的车站坐标："+[...missing].join("、"));
    return zip({
      "agency.txt":[["agency_id","agency_name","agency_url","agency_timezone","agency_lang"],
        ...[...used].sort().map(k=>[k,...operators[k],"Asia/Shanghai","zh-CN"])],
      "stops.txt":[["stop_id","stop_name","stop_lat","stop_lon"],...stations.values()],
      "routes.txt":[["route_id","agency_id","route_short_name","route_long_name","route_type","route_desc"],...routes.values()],
      "trips.txt":trips,
      "stop_times.txt":times,
      "calendar_dates.txt":[["service_id","date","exception_type"],...[...dates].sort().map(d=>["d"+d,d,1])]
    },["武汉枢纽 "+rail.data.date+" 客运计划节选，非官方发布。",...notes,rail.data.notice,
       "站点坐标由 Jeremy Gao / wensimehrp 的 GTFS 提取、合并及补充，CC BY 4.0。",
       "https://github.com/wensimehrp/chinese-railway-gtfs/releases/tag/gtfs-20261226-081537",
       "https://creativecommons.org/licenses/by/4.0/",
       "© OpenStreetMap contributors https://www.openstreetmap.org/copyright"].filter(Boolean).join("\n"));
  }

  function geojson(rail,geo=env().GEO){
    if(geo?.crs!=="WGS84")throw Error("请先加载 WGS84 轨道数据");
    const features=[];
    function add(id,type,coordinates,properties){
      features.push({type:"Feature",id,geometry:{type,coordinates},properties});
    }
    for(const [name,xy] of Object.entries(geo.nodes)){
      if(!point(xy))throw Error("节点坐标错误 "+name);
      const station=rail.byStation[name];
      add("node:"+name,"Point",xy,{name,kind:station?"station":name.endsWith("向")?"boundary":"junction",
        calls:station?.calls.length??null,passes:station?.passes.length??null});
    }
    const counts=geo.edges.map(()=>[0,0]);
    let linked=true;
    for(const tr of rail.trains)for(const s of tr.sections){
      if(s.at||s.b<=0||s.a>=DAY)continue;
      if(!s.edge||geo.edges[s.edge.i]!==s.edge.data){linked=false;continue;}
      counts[s.edge.i][s.reverse?1:0]++;
    }
    geo.edges.forEach((edge,i)=>{
      const {a,b,line,pts,m,...rules}=edge;
      if(!geo.nodes[a]||!geo.nodes[b]||pts.length<2||!pts.every(point))throw Error("轨道坐标错误 "+a+"—"+b);
      add("edge:"+i,"LineString",pts,{from:a,to:b,name:line.join("/"),lines:line,meters:m,
        forward:linked?counts[i][0]:null,reverse:linked?counts[i][1]:null,...rules});
    });
    return JSON.stringify({type:"FeatureCollection",date:rail.data.date,credit:geo.credit,
      source:geo.source,features});
  }

  // 独立脚本未传入站场页的绕行表时，按相同的投影和站心最近点法计算。
  function bypasses(rail){
    const list=[],db=env().GEO;
    for(const tr of rail.trains)for(const s of tr.sections){
      if(s.at||!(s.n==="汉西"&&s.dest==="丹水池"||s.n==="丹水池"&&s.dest==="汉西"))continue;
      const line=s.edge?.data||db?.edges.find(e=>e.reverseOnly&&e.b===s.n&&e.a===s.dest)||
        db?.edges.find(e=>!e.reverseOnly&&((e.a===s.n&&e.b===s.dest)||(e.a===s.dest&&e.b===s.n)));
      const center=db?.nodes.汉口||(commonJS&&require("./stop-coords.js").汉口);
      if(!line||!center)throw Error("缺少汉口绕行路径，请传入站场绕行表");
      let best=Infinity,total=0,position=0;
      const xy=([x,y])=>[(x-center[0])*480,(y-center[1])*555];
      for(let i=1;i<line.pts.length;i++){
        const [x,y]=xy(line.pts[i-1]),[u,v]=xy(line.pts[i]);
        const dx=u-x,dy=v-y,span=Math.hypot(dx,dy);
        const f=Math.max(0,Math.min(1,-(x*dx+y*dy)/(span*span||1)));
        const distance=Math.hypot(x+f*dx,y+f*dy);
        if(distance<best){best=distance;position=total+f*span;}
        total+=span;
      }
      const r=position/total;
      const t=Math.round(s.a+(s.b-s.a)*(line.b===s.n?1-r:r));
      if(t>=0&&t<DAY)list.push({tr,t,code:s.code,from:s.n,to:s.dest,inside:false});
    }
    return list;
  }

  function csv(rail,plan,outside=bypasses(rail)){
    if(plan.rail!==rail||plan.date!==rail.data.date)throw Error("站台方案与运行图不匹配");
    const entries=[],date=rail.data.date,base=dateMs(date);
    const stamp=t=>t==null?"":new Date(base+t*1000).toISOString().slice(0,19)+"+08:00";
    const route=env().passageRoute||(commonJS&&require("./yard-directions.js").passageRoute);
    const header=["展示日期","行程ID","始发日期","全程车次","车站","类型","全程站序","到达车次","开车车次","通过车次",
      "计划到达","计划开车","推算通过","站场","站台面","面号性质","对应股道","站台依据","占用开始","占用结束",
      "占用时间依据","来自节点","去往节点","推算通过进路","开行提示","备注","候选站台面","站台参考链接"];
    function emit(t,tr,items,remark,refs=[]){
      const distinct=k=>[...new Set(refs.map(r=>r[k]).filter(Boolean))].join(" | ");
      const values=[date,tr.id,tr.day,tr.name,...items,tr.uncertain||"",remark,distinct("platform"),distinct("source")];
      // 外部更新表中的文本按字面量打开，避免表格程序将其解析为公式。
      const clean=values.map(v=>typeof v==="string"&&/^\s*[=+\-@]/.test(v)?"'"+v:v);
      entries.push({t,key:tr.key,text:row(clean)});
    }
    for(const c of plan.records){
      const layout=plan.stations[c.name].layout;
      const group=layout.groups?.find(g=>g.faces.includes(c.face))?.name;
      const assigned=!!c.face;
      emit(c.time,c.tr,[c.name,plan.constructor.timeLabel(c),c.k+1,c.a==null?"":c.inbound,c.b==null?"":c.code,"",
        stamp(c.a),stamp(c.b),"",group,c.face,assigned?(layout.numbered?"站台号":"暂编"):"",
        assigned?layout.trackByFace?.[c.face]:"",plan.constructor.label(c),assigned?stamp(c.from):"",assigned?stamp(c.until):"",
        assigned?(c.a==null||c.b==null?"整备推算":"计划停站"):"",c.prev,c.next,""],c.reason||c.excluded,c.ref);
    }
    function pass(name,p){
      if(p.t<0||p.t>=DAY||rail.byId.get(p.tr.id)!==p.tr)throw Error("通过记录与运行图不匹配");
      const description=route?route(plan.stations[name],p).route:"";
      emit(p.t,p.tr,[name,p.inside?"站内通过":"站外绕行","","","",p.code,"","",stamp(p.t),
        "","","","","","","","",p.from,p.to,description],"通过时间与进路为推算值");
    }
    for(const name of rail.stations)for(const p of rail.byStation[name].passes)pass(name,p);
    for(const p of outside)pass("汉口",p);
    entries.sort((a,b)=>a.t-b.t||a.key-b.key);
    return "\ufeff"+row(header)+entries.map(e=>e.text).join("");
  }

  const api={gtfs,geojson,csv};
  if(commonJS)module.exports=api;
  else env().RailExchange=api;
})(globalThis);

