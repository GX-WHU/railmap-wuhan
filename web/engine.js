"use strict";
// All times are seconds relative to 00:00 in Asia/Shanghai. No browser timezone arithmetic.
const modDay = t => ((Math.floor(t)%86400)+86400)%86400;
const pad = n => String(n).padStart(2,"0");
const hhmm = t => t==null?"—":pad(Math.floor(modDay(t)/3600))+":"+pad(Math.floor(modDay(t)/60)%60);
const hms = t => hhmm(t)+":"+pad(modDay(t)%60);
const clamp = (v,a,b)=>Math.min(b,Math.max(a,v));
const dayTag = t => t==null || (t>=0 && t<86400)?"":(t<0?"−":"+")+Math.abs(Math.floor(t/86400));
const TYPES = [
  {key:"GTK",name:"高速",color:"#54d9ff",ink:"#0758a5"},
  {key:"CS",name:"城际 / 市郊",color:"#4fe4b3",ink:"#007561"},
  {key:"D",name:"动集",color:"#b59afa",ink:"#6c44ab"},
  {key:"VZN",name:"普速",color:"#ffc671",ink:"#a04909"},
  {key:"Y",name:"旅游",color:"#f996bb",ink:"#aa285a"}
];
function isLight(){return document.documentElement.dataset.theme==="light";}
function isHankouBypass(s){
  return s.n==="汉西"&&s.dest==="丹水池"||s.n==="丹水池"&&s.dest==="汉西";
}
function firstAt(rows,t){
  let a=0,b=rows.length;
  while(a<b){let m=(a+b)>>1;if(rows[m].t<t)a=m+1;else b=m;}
  return a;
}
// Derive the tour direction from the ordered calls, including the repeated terminus.
function tourDirection(tr){
  if(tr.type.key!=="Y")return "";
  const route=tr.stops.map(s=>s[0]).join(" ");
  if(["武昌 武汉东","武汉东 武昌"].includes(route))return "区间";
  if(!tr.paths.some(path=>path.some(p=>p[0]==="楠姆庙")))return "";
  if(["武昌 武汉东 汉口 武昌","武汉东 汉口 武昌 武汉东","汉口 武昌 武汉东 汉口"].includes(route))return "逆时针";
  if(["武昌 汉口 武汉东 武昌","武汉东 武昌 汉口 武汉东","汉口 武汉东 武昌 汉口"].includes(route))return "顺时针";
  return "";
}
function bridgeName(s){
  const edge=[s.n,s.dest];
  if(edge.includes("汉西")&&edge.includes("武昌"))return "武汉长江大桥";
  if((edge.includes("武汉")&&(edge.includes("横店东")||edge.includes("丹水池")))||
     (edge.includes("丹水池")&&edge.includes("楠姆庙")))return "天兴洲长江大桥";
  return "";
}
// A train accelerates away from a timed stop and brakes into another, never at a routing point.
function motion(f,starts,ends,ramp=.24){
  let a=starts?ramp:0,b=ends?ramp:0;
  return (f<a?f*f/(2*a):f>1-b?1-(a+b)*.5-(1-f)*(1-f)/(2*b):f-a*.5)/(1-(a+b)*.5);
}
class Railway {
  constructor(data){
    this.data=data;
    this.types=data.date<"2026-12-28"?TYPES.map(t=>t.key==="D"?{...t,name:"动车组"}:t):TYPES;
    this.stations=Object.keys(data.counts);
    this.byStation=Object.fromEntries(this.stations.map(n=>[n,{all:[],arr:[],dep:[],calls:[],passes:[]}]));
    this.minutes=Array.from({length:1440},()=>[]);
    this.trains=data.trains;
    this.bins=new Uint16Array(144);
    this.byCode=new Map();
    this.byId=new Map();
    this.events=[];
    this.trains.forEach((tr,i)=>{
      tr.key=i;
      this.byId.set(tr.id,tr);
      tr.name=tr.codes.join("/");
      tr.start=tr.stops[0][0];tr.end=tr.stops.at(-1)[0];
      tr.from=tr.paths[0][0][1];tr.to=tr.paths.at(-1).at(-1)[2];
      const prefix=tr.codes[0][0];
      const conventional=data.date<"2026-11-25"&&"KT".includes(prefix);
      tr.type=conventional?TYPES[3]:this.types.find(c=>c.key.includes(prefix))||TYPES[3];
      // The older D series also included distributed-power trains such as D618.
      const oldEMU=data.date<"2026-12-28"&&prefix==="D"&&Number(tr.codes[0].slice(1))>=300;
      tr.coachStyle=oldEMU?"GTK":tr.type.key;
      tr.color=tr.type.color;
      tr.tour=tourDirection(tr);
      tr.calls=[];
      tr.codes.forEach(c=>{if(!this.byCode.has(c))this.byCode.set(c,[]);this.byCode.get(c).push(tr);});
      tr.stops.forEach((s,k)=>{
        if(!s[3])return;
        let [name,a,b]=s, st=this.byStation[name];
        tr.calls.push({name,a,b,k});
        st.calls.push({tr,k,a,b});
        for(let [t,kind] of [[a,"arr"],[b,"dep"]]){
          if(t==null||t<0||t>=86400)continue;
          let rec={name,t,tr,k,kind,code:this.eventCode(tr,k,kind)};
          st.all.push(rec);st[kind].push(rec);
          this.events.push(rec);this.bins[Math.floor(t/600)]++;
        }
      });
      tr.sections=[];
      for(let path of tr.paths){
        const segment=[],passed=new Set();
        for(let k=0;k<path.length;k++){
          let [n,a,b]=path[k],next=path[k+1];
          let stop=tr.calls.find(s=>s.name===n && (s.a??s.b)===a);
          // A pass needs both an inbound and an outbound leg on the same path.
          // Exclude all calls, including zero-dwell and cross-midnight stops.
          if(k&&next&&a===b&&!stop&&this.byStation[n]&&
             !tr.stops.some(s=>s[0]===n&&(s[1]===a||s[2]===a))){
            passed.add(n);
            if(a>=0&&a<86400)this.byStation[n].passes.push({tr,name:n,t:a,code:this.codeAt(tr,a),
              from:path[k-1][0],to:next[0],inside:true});
          }
          if(b>a||(!next&&stop)){
            segment.push({a,b,n,at:true,stop,code:this.codeAt(tr,a)});
          }
          if(next){
            let arrival=tr.calls.some(s=>s.name===next[0]&&s.a===next[1]);
            segment.push({a:b,b:next[1],n,dest:next[0],passed,start:!!stop,end:arrival,code:this.codeAt(tr,b)});
          }
        }
        tr.sections.push(...segment);
      }
      for(let m=Math.max(0,Math.floor(tr.from/60));m<=Math.min(1439,Math.floor(tr.to/60));m++)this.minutes[m].push(tr);
      tr.hankou=tr.calls.some(c=>c.name==="汉口")?"停靠":
        tr.sections.some(isHankouBypass)?"北侧绕行":tr.paths.some(p=>p.some(v=>v[0]==="汉口"))?"站内通过":"";
    });
    const sort=(a,b)=>a.t-b.t || a.tr.key-b.tr.key;
    this.events.sort(sort);
    for(let st of Object.values(this.byStation))for(let key of ["all","arr","dep","passes"])st[key].sort(sort);
  }
  eventCode(tr,k,kind){
    if(kind==="arr"&&tr.stops[k]?.[5])return tr.stops[k][5];
    if(tr.pass)return tr.pass;
    if(tr.codes.length===1)return tr.codes[0];
    return tr.stops[k-(kind==="arr"?1:0)]?.[4]||tr.name;
  }
  codeAt(tr,t){
    const terminal=tr.stops.at(-1);
    if(terminal[5]&&t===terminal[1])return terminal[5];
    if(tr.pass)return tr.pass;
    if(tr.codes.length===1)return tr.codes[0];
    let k=0;
    while(k<tr.stops.length-1&&tr.stops[k+1][2]!=null&&tr.stops[k+1][2]<=t)k++;
    return tr.stops[k][4]||tr.name;
  }
  locate(tr,t){
    if(t<tr.from||t>tr.to)return null;
    for(const s of tr.sections){
      if(t<s.a)break;
      if(t<s.b||(t===s.b&&s.at&&s.a===s.b)){
        if(s.at)return {tr,s,f:0};
        const ramp=tr.codes[0].startsWith("T") ? .20 : .24;
        return {tr,s,f:motion((t-s.a)/(s.b-s.a),s.start,s.end,ramp)};
      }
    }
    return null;
  }
  active(t,opts){
    const list=[];
    for(const tr of this.minutes[clamp(Math.floor(t/60),0,1439)]){
      if((tr.pass&&!opts.through)||!opts.types.has(tr.type.key))continue;
      const p=this.locate(tr,t);
      if(p)list.push(p);
    }
    return list;
  }
}
if(typeof module!=="undefined")module.exports={Railway,TYPES,hms,hhmm,firstAt,modDay,dayTag,motion};
