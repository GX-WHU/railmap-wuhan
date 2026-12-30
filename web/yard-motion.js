"use strict";
// Every pose is a function of the replay clock, including after a seek or a speed change.
const YardMotion=(()=>{
  const {yardDirections, yardEnds, passageRoute}=typeof module==="undefined"?window:require("./yard-directions.js");
  const plan=typeof module==="undefined"?PlatformPlan:require("./platform-model.js");
  const cache=new WeakMap();
  const byTime=(a,b)=>a.start-b.start;
  const empty=[];
  function schedule(station,bypass=empty){
    const saved=cache.get(station);
    if(saved?.bypass===bypass)return saved;
    const moves=[],starts=[],minutes=new Map();
    // A call with disputed evidence keeps its published times, but must not
    // occupy a physical track or block a through movement.
    const pending=[],unplaced=[];
    for(const c of station.calls){
      if(c.face)continue;
      let row=pending.find(r=>r.calls.at(-1).until<c.from);
      if(!row){
        row={pending:true,lane:"pending-"+pending.length,calls:[]};
        pending.push(row);
      }
      row.calls.push(c);
    }
    function addCalls(face,list,dest){
      const lane=list.map(c=>{
        const {arrive,depart}=yardDirections(c);
        const buffer=Math.min(90,(c.until-c.from)*.36);
        const stop=c.a??c.from+buffer,leave=c.b??c.until-buffer;
        // Do not show a train at both ends of a very short journey.
        const prev=c.tr.stops[c.k-1]?.[2],next=c.tr.stops[c.k+1]?.[1];
        const approach=c.a===null?buffer:Math.min(90,(stop-(prev??stop-180))*.5);
        const exit=c.b===null?buffer:Math.min(90,((next??leave+180)-leave)*.5);
        return {face,c,arrive,depart,stop,leave,start:stop-approach,end:leave+exit};
      });
      lane.forEach((v,i)=>{
        const prev=lane[i-1];
        if(prev&&prev.end>v.start){
          // Adjacent movements on one track share the available gap.
          prev.end=v.start=(prev.leave+v.stop)/2;
        }
        dest.push(v);
      });
    }
    for(const [face,list] of station.assigned)addCalls(face,list,moves);
    for(const row of pending)addCalls(row.lane,row.calls,unplaced);
    const combined=station.name==="汉口"?station.passes.concat(bypass):station.passes;
    const passes=combined.map(b=>passageRoute(station,b)).sort((a,b)=>a.t-b.t);
    const lanes=new Map();
    for(const b of passes){
      if(!lanes.has(b.lane))lanes.set(b.lane,[]);
      lanes.get(b.lane).push(b);
    }
    for(const [face,group] of lanes){
      const stops=moves.filter(v=>v.c&&v.face===face);
      group.forEach((b,i)=>{
        // Keep the map's crossing time. Compress only the drawing window for
        // close estimates, never delay an actual call or claim a second track.
        let half=30;
        for(const other of [group[i-1],group[i+1]]){
          if(!other)continue;
          const gap=Math.abs(b.t-other.t);
          if(gap<60){
            half=Math.min(half,gap/2);
            b.near=other.code;
          }
        }
        for(const stop of stops)half=Math.min(half,Math.max(stop.start-b.t,b.t-stop.end));
        if(half<=0){b.conflict=true;return;}
        moves.push({b,face,arrive:b.dir,depart:b.dir,start:b.t-half,end:b.t+half});
      });
    }
    moves.sort(byTime);
    for(const v of moves.concat(unplaced)){
      if(v.b)starts.push({start:v.start,v});
      else {
        if(v.c.a!==null)starts.push({start:v.start,v});
        if(v.c.b!==null)starts.push({start:v.leave,v});
      }
      for(let m=Math.max(0,Math.floor(v.start/60));m*60<Math.min(86400,v.end);m++){
        if(!minutes.has(m))minutes.set(m,[]);
        minutes.get(m).push(v);
      }
    }
    const result={moves,passes,lanes,pending,starts:starts.filter(e=>e.start>=0&&e.start<86400).sort(byTime),minutes,bypass};
    cache.set(station,result);
    return result;
  }
  // Cruise at the edge, brake to a standstill at the stopping point.
  const run=u=>u*u*(1.6-.6*u);
  function pose(v,t,only=false){
    if(t<v.start||t>=v.end)return null;
    const {c,b,stop,leave,arrive,depart}=v;
    if(b){
      if(only)return null;
      const dt=t-b.t;
      return {v,phase:"通过",direction:depart,offset:depart*dt/(dt<0?b.t-v.start:v.end-b.t),code:b.code};
    }
    if(only&&(c.level==="model"||!plan.at(c,t,true)))return null;
    if(!only&&t<stop){
      const u=(stop-t)/(stop-v.start);
      return {v,phase:c.a===null?"调入":"进站",direction:arrive,offset:-arrive*run(u),code:c.inbound};
    }
    if(!only&&t>=leave){
      const u=(t-leave)/(v.end-leave);
      return {v,phase:c.b===null?"调出":"出站",direction:depart,offset:depart*run(u),code:c.code};
    }
    return {v,phase:"停靠",direction:depart,offset:0,code:c.code};
  }
  function frames(schedule,t,only){
    const visible=[];
    for(const move of schedule.minutes.get(Math.floor(t/60))||[]){
      const p=pose(move,t,only);
      if(p)visible.push(p);
    }
    return visible;
  }
  function rows(station){
    const tracks=[];
    const l=station.layout;
    const mains=new Set(l.mainFaces||Object.values(l.throughToward||l.toward||{}));
    for(const face of l.faces){
      tracks.push({face,main:mains.has(face),track:l.trackByFace?.[face]||l.diagramTracks?.[face]});
      for(const x of l.through||[])if(x.after===face){
        tracks.push({pass:x.name,lane:x.lane,kind:x.kind,track:x.track,main:x.kind==="正线"});
      }
    }
    if(tracks.length!==l.tracks)throw Error(station.name+" 股道总数与站场图不符");
    if(station.name==="汉口"){
      tracks.push({pass:"京广下行 · 往汉西",lane:"out+",outside:true});
      tracks.push({pass:"京广上行 · 往丹水池",lane:"out-",outside:true});
    }
    return tracks;
  }
  // Deck positions are measured in track rows. A side platform has only one
  // boarding edge, and a single island can straddle two passenger yards.
  function decks(layout,tracks){
    const index=new Map(tracks.map((r,i)=>[r.face,i]));
    return layout.platforms.map(faces=>{
      const [a,b]=faces.map(f=>index.get(f));
      if(!Number.isInteger(a))throw Error("缺少站台面 "+faces[0]);
      if(faces.length===2&&b===a+1)return {faces,at:a+.5,edges:[-1,1]};
      if(faces.length===1&&a===0)return {faces,at:a-.46,edges:[1]};
      if(faces.length===1&&a===layout.tracks-1)return {faces,at:a+.46,edges:[-1]};
      throw Error("站台与相邻股道不符 "+faces.join("/"));
    });
  }
  function grid(station,h,mini,pending=empty){
    const tracks=rows(station).concat(pending);
    const header=mini?20:38;
    const row=Math.min(mini?40:58,(h-header-(mini?6:10))/Math.max(1,tracks.length));
    const top=header+Math.max(0,(h-header-(mini?6:10)-row*tracks.length)/2);
    return {tracks,row,top,mid:i=>top+row*(i+.5)};
  }
  // Lay out each end once. Don't draw two concurrent movements on the
  // same approach just because their platforms happen to be adjacent.
  function leads(station,schedule,tracks,side){
    const ends=new Map();
    for(const v of schedule.moves){
      if(!ends.has(v.face))ends.set(v.face,[]);
      const slots=ends.get(v.face);
      if(v.b){slots.push([v.start,v.end]);continue;}
      if(v.arrive===-side)slots.push([v.start,v.start+.75*(v.stop-v.start)]);
      if(v.depart===side)slots.push([v.end-.75*(v.end-v.leave),v.end]);
    }
    // At the two four-track stations each outer loop returns to the
    // adjacent main. The central pair never merge into a single lead.
    if(station.layout.throughToward){
      const merges=(outer,main)=>(ends.get(outer)||[]).every(([a,b])=>
        !(ends.get(main)||[]).some(([c,d])=>a<d&&c<b));
      return [merges("1","2")?1:0,1,2,merges("4","3")?2:3];
    }
    const result=[];
    const bands=[];
    for(const [i,r] of tracks.entries()){
      if(r.outside)continue;
      if(r.main||!r.face){result[i]=i;continue;}
      if(!i||tracks[i-1].main||!tracks[i-1].face||
         station.layout.groups.some(g=>g.faces[0]===r.face))bands.push([]);
      bands.at(-1).push(i);
    }
    for(const band of bands){
      const groups=[];
      for(const i of band){
        const r=tracks[i],slots=ends.get(r.face)||[],last=groups.at(-1);
        if(!last||last.members.length===3||
           slots.some(([a,b])=>last.slots.some(([c,d])=>a<d&&c<b))){
          groups.push({members:[],slots:[]});
        }
        groups.at(-1).members.push(i);
        groups.at(-1).slots.push(...slots);
      }
      const center=(band[0]+band.at(-1))*.5;
      for(const {members} of groups){
        const mid=(members[0]+members.at(-1))*.5;
        const at=mid+Math.max(-1.3,Math.min(1.3,(center-mid)*.24));
        for(const i of members)result[i]=at;
      }
    }
    return result;
  }
  // Arc-length samples allow each coach to take the tangent of the curve it is on.
  function route(left,right,y,entry,exit){
    const run=right-left,points=[],path=new Path2D();
    const bend=f=>{const u=Math.max(0,Math.min(1,(.295-f)/.245));return u*u*(3-2*u);};
    let length=0,center=0;
    for(let i=0;i<=100;i++){
      const f=i/100,x=left+run*f,z=y+(entry-y)*bend(f)+(exit-y)*bend(1-f);
      const prev=points.at(-1);
      if(prev){length+=Math.hypot(x-prev.x,z-prev.y);path.lineTo(x,z);}
      else path.moveTo(x,z);
      points.push({x,y:z,s:length});
      if(i===50)center=length;
    }
    function point(s){
      if(s<=0)return [left+s,entry];
      if(s>=length)return [right+s-length,exit];
      let lo=0,hi=100;
      while(hi-lo>1){
        const k=(lo+hi)>>1;
        if(points[k].s<s)lo=k;else hi=k;
      }
      const p=points[lo],q=points[hi],f=(s-p.s)/(q.s-p.s);
      return [p.x+(q.x-p.x)*f,p.y+(q.y-p.y)*f];
    }
    return {point,center,length,path,y};
  }
  function color(c,light){
    if(c.level==="model")return light?"#32659f":"#96c5ff";
    if(c.similar)return light?"#995217":"#ffbb72";
    return light?"#006e69":"#45cfba";
  }
  return {schedule,pose,frames,rows,decks,grid,route,yardEnds,leads,color};
})();
if(typeof module!=="undefined")module.exports=YardMotion;

class YardStage {
  constructor(canvas,station,bypass,mini=false){
    this.canvas=canvas;
    this.ctx=canvas.getContext("2d");
    this.station=station;
    this.schedule=YardMotion.schedule(station,bypass);
    this.mini=mini;
    this.back=document.createElement("canvas");
    this.hits=[];
    this.paths=new Map();
    this.pendingPaths=new Map();
    this.cars=new Map();
  }
  layout(w,h,scale,light){
    const {station,mini,canvas,back}=this,l=station.layout;
    this.w=w;this.h=h;this.scale=scale;this.light=light;
    canvas.width=back.width=Math.ceil(w*scale);
    canvas.height=back.height=Math.ceil(h*scale);
    const g=back.getContext("2d");
    g.setTransform(scale,0,0,scale,0,0);
    this.ctx.setTransform(scale,0,0,scale,0,0);
    this.cars.clear();this.paths.clear();this.pendingPaths.clear();this.last=null;
    const {row,top,tracks,mid}=YardMotion.grid(station,h,mini,this.schedule.pending);
    this.row=row;
    const compact=w<410||mini,hasTrack=!mini&&w>=360;
    const left=this.left=mini?25:hasTrack?80:43,right=this.right=w-(mini?8:14),run=right-left;
    const ink=light?"#264358":"#c6d8e8",soft=light?"#577182":"#a1b8cb";
    const bg=light?"#fbfcfd":"#101e2c",edge=light?"#dfe7eb":"#2d4053",header=light?"#f0f5f7":"#182c40";
    g.fillStyle=bg;g.fillRect(0,0,w,h);
    g.fillStyle=header;g.fillRect(0,0,w,mini?19:35);
    const write=(str,x,y,size,align="center",color=soft,bold=false)=>{
      g.font=(bold?"600 ":"400 ")+size+'px "Segoe UI","Microsoft YaHei UI",sans-serif';
      g.textAlign=align;g.textBaseline="middle";g.fillStyle=color;g.fillText(str,x,y);
    };
    const [leftEnd,rightEnd]=YardMotion.yardEnds(station.name);
    const hy=mini?10:18,fs=mini?10:compact?11:12;
    write("‹ "+leftEnd,left+2,hy,fs,"left");
    write(rightEnd+" ›",right-2,hy,fs,"right");
    if(!mini){
      write(l.numbered?"站台":"暂编",21,hy,12);
      if(hasTrack)write("股道",59,hy,12);
    }
    if(run>335)write(station.name+"站",(left+right)/2,hy,fs,"center",ink,true);
    const faceY=new Map(),bands=[];
    this.faceY=faceY;
    const westEnd=YardMotion.leads(station,this.schedule,tracks,-1);
    const eastEnd=YardMotion.leads(station,this.schedule,tracks,1);
    tracks.forEach((r,i)=>{
      const y=mid(i);
      if(r.pending){
        g.fillStyle=light?"#edf4fc":"#1b3048";
        g.fillRect(0,y-row/2+1,w,row-1);
        this.pendingPaths.set(r.lane,YardMotion.route(left,right,y,y,y));
        write(mini?"?":"待核",mini?11:21,y,mini?10:12,"center",ink,true);
        if(hasTrack)write("—",59,y,12);
        g.save();
        g.strokeStyle=light?"#8eaac7":"#6984a3";g.setLineDash([4,4]);
        g.beginPath();g.moveTo(left,y);g.lineTo(right,y);g.stroke();g.restore();
        return;
      }
      if(r.outside){
        g.fillStyle=light?"#f0edf5":"#28273f";g.fillRect(left-3,y-row/2,run+6,row);
        this.paths.set(r.lane,YardMotion.route(left,right,y,y,y));
      }else{
        const group=l.groups.find(b=>b.faces[0]===r.face);
        if(group)bands.push({first:i,name:group.name});
        const line=YardMotion.route(left,right,y,mid(westEnd[i]),mid(eastEnd[i]));
        this.paths.set(r.face||r.lane||"through"+i,line);
      }
      if(r.face){
        faceY.set(r.face,y);
        write(r.face,mini?11:21,y,mini?Math.min(row-.4,10):13,"center",ink,true);
      }else if(mini)write(r.outside?"外":"·",11,y,9);
      else write(r.outside?"站外":r.kind||"通过",21,y,11);
      if(hasTrack)write(r.track||"—",59,y,12);
      if(i%2===1){
        g.fillStyle=light?"#234f6810":"#b5d4ed0c";
        g.fillRect(0,y-row/2,left-5,row);
      }
    });
    for(const b of bands){
      const y=top+row*b.first;
      if(b.first){
        g.fillStyle=edge;g.fillRect(0,y-.5,w,1);
      }
    }
    const rail=mini?1.5:3.4;
    for(const [i,r] of tracks.entries()){
      if(r.pending)continue;
      const line=this.paths.get(r.face||r.lane||"through"+i);
      g.strokeStyle=r.outside?(light?"#9889ac":"#af9bc6"):r.main?(light?"#55788c":"#98b5c9"):(light?"#93a7b4":"#61798e");
      g.lineWidth=rail;g.stroke(line.path);
      if(!mini){
        g.strokeStyle=bg;g.lineWidth=rail-1.8;g.stroke(line.path);
        g.beginPath();g.strokeStyle=light?"#a2b4bf":"#566e83";g.lineWidth=.7;
        for(let x=left+run*.304;x<left+run*.696;x+=8){g.moveTo(x,line.y-2.7);g.lineTo(x,line.y+2.7);}
        g.stroke();
      }
    }
    for(const deck of YardMotion.decks(l,tracks)){
      const y=mid(deck.at);
      const ph=Math.min(mini?5:15,row*.30);
      const x=left+.3*run,width=.4*run;
      g.beginPath();g.roundRect(x,y-ph/2,width,ph,Math.min(3,ph/2));
      g.fillStyle=light?"#d1dde3":"#466074";g.fill();
      if(!mini){
        g.fillStyle=light?"#ba9045":"#dfb877";
        for(const d of deck.edges)g.fillRect(x+3,y+d*(ph*.5-1.3)-.5,width-6,1);
        g.fillStyle=light?"#9fb3bf":"#283f53";
        for(let dx=18;dx<width-16;dx+=32)g.fillRect(x+dx,y-ph*.21,1,ph*.42);
      }
    }
    if(!mini&&bands.length>1&&run>260)for(const b of bands){
      const y=top+row*b.first+(b.first?0:3),width=b.name.length*11+10;
      g.fillStyle=header;g.beginPath();g.roundRect(left+3,y-7,width,14,3);g.fill();
      write(b.name,left+3+width/2,y,10.5,"center",ink);
    }
    this.laneLabels=[];
    if(!mini&&run>155)for(const r of this.schedule.pending){
      const tag="台号待核 · 不计占用",width=118;
      this.laneLabels.push({lane:r.lane,tag,width,x:(left+right-width)/2,
        y:this.pendingPaths.get(r.lane).y,bg:light?"#edf4fc":"#1b3048",soft});
    }
    if(!mini)for(const [i,r] of tracks.entries())if(r.pass){
      const tag=r.pass;
      const width=tag.length*11+12,x=(left+right-width)/2,y=mid(i);
      this.laneLabels.push({lane:r.lane,tag,width,x,y,
        bg:r.outside?(light?"#f0edf5":"#28273f"):bg,soft:r.outside?(light?"#694b82":"#d1c1ef"):soft});
    }
    if(!station.calls.length&&h>top+tracks.length*row+26)write("未匹配当日客运停站",w/2,top+tracks.length*row+18,fs);
    g.fillStyle=edge;g.fillRect(w-1,0,1,h);
  }
  draw(t,only=false){
    const {canvas,mini,ctx}=this;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    const scale=Math.min(2,devicePixelRatio||1),light=isLight();
    if(w!==this.w||h!==this.h||scale!==this.scale||light!==this.light)this.layout(w,h,scale,light);
    const visible=YardMotion.frames(this.schedule,t,only);
    const moving=visible.some(p=>p.phase!=="停靠");
    const key=moving?null:visible.map(p=>p.v.c.key).join("/");
    if(!moving&&key===this.last)return;
    this.last=key;
    ctx.drawImage(this.back,0,0,w,h);
    for(const {lane,tag,width,x,y,bg,soft} of this.laneLabels){
      if(lane&&visible.some(p=>p.v.face===lane))continue;
      ctx.fillStyle=bg;ctx.fillRect(x,y-8,width,16);
      ctx.textAlign="center";ctx.textBaseline="middle";ctx.font='11px "Microsoft YaHei UI",sans-serif';
      ctx.fillStyle=soft;ctx.fillText(tag,x+width/2,y);
    }
    this.hits=[];
    ctx.save();
    ctx.beginPath();ctx.rect(this.left,mini?19:35,this.right-this.left,h);ctx.clip();
    for(const p of visible)if(p.phase!=="停靠"&&!this.pendingPaths.has(p.v.face)){
      const line=this.paths.get(p.v.face);
      ctx.strokeStyle=p.v.b?"#ab7cda99":YardMotion.color(p.v.c,light)+"88";
      ctx.lineWidth=mini?2.4:4;ctx.stroke(line.path);
    }
    for(const pose of visible)this.train(pose);
    ctx.restore();
    for(const {v} of visible){
      if(!v.c||!PlatformPlan.at(v.c,t,only))continue;
      const y=this.faceY.get(v.face);
      const hw=mini?9:16,hh=mini?Math.min((this.row-.5)/2,7):10;
      const x=mini?11:21;
      ctx.fillStyle=YardMotion.color(v.c,light);
      ctx.beginPath();ctx.roundRect(x-hw,y-hh,2*hw,2*hh,3);ctx.fill();
      ctx.fillStyle=light?"white":"#061b2b";
      ctx.font='600 '+(mini?Math.min(this.row-.6,10):13)+'px "Segoe UI",sans-serif';
      ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(v.face,x,y);
    }
  }
  hit(x,y){
    return this.hits.findLast(v=>x>=v.x&&x<=v.x+v.w&&y>=v.y&&y<=v.y+v.h);
  }

  train(pose){
    const {v}=pose;
    const color=v.b?(this.light?"#745593":"#caa4fc"):YardMotion.color(v.c,this.light);
    StockPaint.train(this,pose,.4,color);
  }
}
