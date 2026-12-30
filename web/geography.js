"use strict";
// Wuhan-scale equirectangular projection of WGS84. Units are 200 m, north is up.
const project=([lng,lat])=>[560+(lng-114.315)*480,350-(lat-30.565)*555];
const geokey=(a,b)=>a+"|"+b;
const trackLines=s=>s.reverse?[...s.edge.data.line].reverse():s.edge.data.line;
const trackInk=names=>{
  const line=names.join("/");
  if(/武孝|武咸|余花|南湖/.test(line))return "#008777";
  if(/武九客专|沪蓉|高桥|新沟北|武西高速/.test(line))return "#6854b4";
  if(/京广高速/.test(line))return "#1761a8";
  return "#54637c";
};
function makeGeography(db,rail,plan){
  const nodes=Object.fromEntries(Object.entries(db.nodes).map(([n,p])=>[n,project(p)]));
  const index=new Map();
  const edges=db.edges.map((data,i)=>{
    const pts=data.pts.map(project);
    const lengths=new Float64Array(pts.length);
    for(let j=1;j<pts.length;j++){
      const a=pts[j-1],b=pts[j];
      const step=Math.hypot(b[0]-a[0],b[1]-a[1]);
      if(!Number.isFinite(step)||!step)throw Error(data.a+" 至 "+data.b+" 有无效轨道点");
      lengths[j]=lengths[j-1]+step;
    }
    const edge={i,pts,lengths,length:lengths.at(-1),ink:trackInk(data.line),data};
    for(const k of [geokey(data.a,data.b),geokey(data.b,data.a)]){
      if(!index.has(k))index.set(k,[]);
      index.get(k).push(edge);
    }
    return edge;
  });
  for(const tr of rail.trains){
    const visit=tr.calls.find(c=>c.name==="武汉");
    const face=visit&&(plan?plan.get(tr,visit.k)?.face:
      typeof window!=="undefined"&&window.PLATFORM_DATA?.date===rail.data.date&&window.PLATFORM_DATA.wuhanFaces?.[tr.id]);
    for(let i=0;i<tr.sections.length;i++){
      const s=tr.sections[i];
      if(s.at)continue;
      const prev=tr.sections[i-1],next=tr.sections[i+1];
      const near=[prev&&!prev.at&&prev.dest===s.n?prev.n:null,next&&!next.at&&next.n===s.dest?next.dest:null];
      const candidates=index.get(geokey(s.n,s.dest))||[];
      const through=candidates.filter(({data})=>data.passFrom===s.n&&data.passAt.some(n=>s.passed.has(n)));
      if(through.length>1)throw Error(tr.name+" 通过径路不唯一 "+s.n+" — "+s.dest);
      const options=candidates.filter(({data})=>!data.passFrom&&(!data.reverseOnly||data.b===s.n));
      // 后湖来车向汉西接武孝京广外绕线，含汉口停靠和通过。
      const arrival=prev?.at&&prev.n===s.n?tr.sections[i-2]:prev;
      const via=options.filter(({data})=>{
        if(!data.via)return false;
        const acceptable=[data.via].flat();
        if(data.afterStop)return arrival?.dest===s.n&&acceptable.includes(arrival.n);
        return near.some(n=>n&&acceptable.includes(n));
      });
      const leads=options.filter(({data})=>data.wuhanFaces?.includes(face)&&(
        data.direction==="both"||data.direction===(s.n==="武汉"?"out":"in")));
      const choices=leads.length?leads:via.length?via:options.filter(e=>!e.data.via&&!e.data.wuhanFaces);
      s.edge=through[0]||choices.find(e=>e.data.reverseOnly)||choices[0];
      if(!s.edge)throw Error(tr.name+" 缺少轨道 "+s.n+" — "+s.dest);
      s.reverse=s.edge.data.b===s.n;
      // Transfers at 横店东 can use a split point away from the station marker.
      // Validate each actual pair of tracks, not just their endpoint names.
      if(prev&&!prev.at&&prev.passed===s.passed){
        const left=prev.edge.pts,right=s.edge.pts;
        const u=left.at(prev.reverse?0:-1),v=right.at(s.reverse?-1:0);
        if(u[0]!==v[0]||u[1]!==v[1])throw Error(tr.name+" 在"+s.n+"的轨道未接通");
        const a=left.at(prev.reverse?1:-2),b=right.at(s.reverse?-2:1);
        if((u[0]-a[0])*(b[0]-v[0])+(u[1]-a[1])*(b[1]-v[1])<0)
          throw Error(tr.name+" 在"+s.n+"出现无停站折返");
      }
    }
  }
  return {nodes,edges};
}
function geoPosition(nodes,p){
  const s=p.s;
  if(s.at)return [...nodes[s.n],0];
  const {pts,lengths,length}=s.edge;
  let at=length*(s.reverse?1-p.f:p.f),a=0,b=pts.length-1;
  while(b-a>1){
    const k=(a+b)>>1;
    if(lengths[k]<at)a=k;else b=k;
  }
  const frac=clamp((at-lengths[a])/(lengths[b]-lengths[a]),0,1);
  const [x,y]=pts[a],dx=pts[b][0]-x,dy=pts[b][1]-y;
  return [x+dx*frac,y+dy*frac,Math.atan2(dy,dx)+(s.reverse?Math.PI:0)];
}
function mapPath(points,poly=false){
  const path=new Path2D();
  if(points.length){
    path.moveTo(...points[0]);
    for(let i=1;i<points.length;i++)path.lineTo(...points[i]);
    if(poly)path.closePath();
  }
  return path;
}
const GEO_NAMES={
  汉口:[-1,1],武汉:[1,-1],武昌:[-1,1],武汉东:[1,1],天河机场:[-1,-1],盘龙城:[-1,0],
  天河街:[1,0],后湖:[1,0],金银潭:[-1,-1],南湖东:[-1,-1],汤逊湖:[1,0],庙山:[-1,0],普安:[1,0],
  纸坊东:[-1,0],乌龙泉南:[1,0],土地堂东:[-1,0],山坡东:[1,0]
};
// Index the segments in map coordinates so labels can avoid rails, including
// straight sections with no intermediate vertices inside the label box.
class RailBands{
  constructor(routes){
    this.cells=new Map();
    this.minX=this.minY=Infinity;this.maxX=this.maxY=-Infinity;
    for(const {pts} of routes){
      for(let i=0;i<pts.length;i++){
        const [x,y]=pts[i];
        this.minX=Math.min(this.minX,x);this.maxX=Math.max(this.maxX,x);
        this.minY=Math.min(this.minY,y);this.maxY=Math.max(this.maxY,y);
        if(!i)continue;
        const [a,b]=pts[i-1];
        const seg={a,b,dx:x-a,dy:y-b,x0:Math.min(a,x),y0:Math.min(b,y),x1:Math.max(a,x),y1:Math.max(b,y)};
        for(let j=Math.floor(seg.y0/8);j<=Math.floor(seg.y1/8);j++){
          for(let m=Math.floor(seg.x0/8);m<=Math.floor(seg.x1/8);m++){
            const key=j*256+m;
            if(!this.cells.has(key))this.cells.set(key,[]);
            this.cells.get(key).push(seg);
          }
        }
      }
    }
  }
  crosses(x,y,w,h){
    const first=Math.floor((x-w)/8),last=Math.floor((x+w)/8),end=Math.floor((y+h)/8);
    for(let i=Math.floor((y-h)/8);i<=end;i++){
      for(let j=first;j<=last;j++){
        const cell=this.cells.get(i*256+j);
        if(!cell)continue;
        for(const s of cell){
          if(s.x0>x+w||s.x1<x-w||s.y0>y+h||s.y1<y-h)continue;
          if(Math.abs((x-s.a)*s.dy-(y-s.b)*s.dx)<=w*Math.abs(s.dy)+h*Math.abs(s.dx))return true;
        }
      }
    }
    return false;
  }
}
class GeoScene extends Scene{
  constructor(el,rail,opts,geometry,land,shared=null){
    super(el,rail,opts,true);
    this.nodes=shared?shared.nodes:geometry.nodes;
    this.routes=shared?shared.routes:geometry.edges.map(e=>({...e,path:mapPath(e.pts)}));
    this.bands=shared?shared.bands:new RailBands(this.routes);
    this.layers=shared?shared.layers:{};
    this.labels=shared?shared.labels:land.labels;
    if(!shared)for(const key of ["water","green","major","road","minor","border","main","side"]){
      const rows=(key==="main"||key==="side")?window.TRACK_LAYER?.[key]||[]:land[key];
      this.layers[key]=rows.map(row=>{
        let x1=Infinity,y1=Infinity,x2=-Infinity,y2=-Infinity;
        const pts=row.map(pt=>{
          const [x,y]=project(pt);
          x1=Math.min(x,x1);y1=Math.min(y,y1);x2=Math.max(x,x2);y2=Math.max(y,y2);
          return [x,y];
        });
        return {path:mapPath(pts,key==="water"||key==="green"),x1,y1,x2,y2};
      });
    }
    this.background=el.querySelector("canvas");
    this.badgeOffset={"武汉":[-16,14],"武昌":[16,-14],"武汉东":[-15,-14],"汉口":[16,-14],"天河机场":[17,0]};
    this.hubs=new Set([...MAJOR,"天河机场"]);
    this.selected=null;
    if(shared){
      this.mini=true;
      this.canvas=el.querySelector("canvas:last-of-type");
      this.ctx=this.canvas.getContext("2d");
    }
  }
  pos(p){return geoPosition(this.nodes,p);}
  coversTrack([a,b,c,d]){
    if(!this.bands)return false;
    const {left,top,k}=this;
    return this.bands.crosses(((a+c)/2-left)/k,((b+d)/2-top)/k,((c-a)/2+2)/k,((d-b)/2+2)/k);
  }
  select(name,tr){this.station=name;this.selected=tr;this.invalidate();}
  invalidate(){this.cache=null;}
  reset(){
    this.center(...project([114.32,30.587]),Math.min(2.52,this.w/this.fit/360));
  }
  all(){
    const {minX,maxX,minY,maxY}=this.bands;
    const compact=this.h<370,top=compact?51:this.w<600?93:83,bottom=compact?47:this.w<650?86:64;
    const k=Math.max(.1,Math.min((this.w-88)/(maxX-minX),(this.h-top-bottom)/(maxY-minY)));
    this.center((minX+maxX)/2,(minY+maxY)/2-(top-bottom+26)/(2*k),k/this.fit);
    this.networkView=true;
  }
  center(...args){this.networkView=false;super.center(...args);}
  fitJourney(tr){
    const list=tr.sections.filter(s=>!s.at).flatMap(s=>s.edge.pts);
    if(!list.length)return;
    const x=list.map(p=>p[0]),y=list.map(p=>p[1]);
    const a=Math.min(...x),b=Math.max(...x),c=Math.min(...y),d=Math.max(...y);
    const z=Math.min((this.w-126)/(b-a||1),(this.h-194)/(d-c||1))/this.fit;
    const scale=clamp(z,.84,5.6);
    this.center((a+b)/2,(c+d)/2-36/(this.fit*scale),scale);
  }
  resize(){
    const full=this.networkView;
    this.invalidate();super.resize();
    if(full&&this.fit)this.all();
  }
  transform(){
    if(!this.fit)return;
    const w=this.w,h=this.h,k=this.k=this.fit*this.scale;
    this.dx=clamp(this.dx,-245*k,275*k);this.dy=clamp(this.dy,-320*k,324*k);
    const x=this.left=w/2+this.dx-560*k,y=this.top=(h-26)/2+this.dy-350*k;
    const old=this.cache,marginX=Math.round(w*.18),marginY=Math.round(h*.21);
    const flags=[this.opts.names,this.opts.minor,this.opts.roads,this.opts.places,this.opts.tracks].join("-");
    if(!old||old.k!==k||old.flags!==flags||Math.abs(x-old.x)>marginX-2||Math.abs(y-old.y)>marginY-2){
      this.cache={x,y,k,flags};
      this.drawMap(w+2*marginX,h+2*marginY,x+marginX,y+marginY,k);
    }
    const ox=x-this.cache.x-marginX,oy=y-this.cache.y-marginY;
    this.background.style.transform="translate3d("+ox+"px,"+oy+"px,0)";
    this.stationBoxes=[];this.block=[];
    for(const {box:[x1,y1,x2,y2],name} of this.localBoxes){
      const box=[x1+ox,y1+oy,x2+ox,y2+oy];
      this.block.push(box);
      if(name)this.stationBoxes.push({name,box});
    }
    const km=[.1,.2,.5,1,2,5,10,20,50].filter(d=>5*d*k<92).pop()||.1;
    const scale=document.getElementById("ruler");
    scale.style.width=5*km*k+"px";
    scale.textContent=km<1?km*1000+" 米":km+" 公里";
  }
  drawTracks(c,k){
    const wide=clamp(1.95+k*.24,2.15,5.4);
    const stroke=(path,color,width)=>{c.strokeStyle=color;c.lineWidth=width/k;c.stroke(path);};
    c.lineJoin=c.lineCap="round";
    // Direction-specific through tracks sometimes leave the stopping alignment
    // by several hundred metres. They must remain visible without a selection.
    for(const r of this.routes)stroke(r.path,"#ffffffec",wide+2.6);
    for(const r of this.routes)stroke(r.path,r.ink,wide);
    if(this.selected){
      for(const s of this.selected.sections)if(!s.at)stroke(this.routes[s.edge.i].path,"#833d06",wide+3.4);
      for(const s of this.selected.sections)if(!s.at)stroke(this.routes[s.edge.i].path,"#ffad2f",wide+1.2);
    }
    return wide;
  }
  drawMap(w,h,x,y,k){
    const bg=this.background,dpr=Math.min(devicePixelRatio||1,2,Math.max(1,3700/w));
    bg.width=Math.ceil(dpr*w);bg.height=Math.ceil(dpr*h);
    bg.style.width=w+"px";bg.style.height=h+"px";
    const c=bg.getContext("2d",{alpha:false});
    c.setTransform(dpr,0,0,dpr,0,0);c.fillStyle="#f8f9f6";c.fillRect(0,0,w,h);
    c.save();c.translate(x,y);c.scale(k,k);c.lineJoin="round";c.lineCap="round";
    const x0=-x/k,x1=(w-x)/k,y0=-y/k,y1=(h-y)/k;
    const layer=(key,color,width=0)=>{
      const p=new Path2D();
      for(const part of this.layers[key]){
        if(part.x2<x0||part.x1>x1||part.y2<y0||part.y1>y1)continue;
        p.addPath(part.path);
      }
      if(width){c.lineWidth=width/k;c.strokeStyle=color;c.stroke(p);}
      else {c.fillStyle=color;c.fill(p,"evenodd");}
    };
    layer("green","#e0eedf");layer("water","#b6dbf1");
    c.setLineDash([4/k,4/k]);layer("border","#c7d0cc",.9);c.setLineDash([]);
    if(this.opts.roads){
      if(k>1.25)layer("minor","#e4e7e4",clamp(.54*k,.7,2.6));
      layer("road","#d7dcd9",clamp(.65*k,.85,4));
      layer("major","#ded9ca",clamp(.92*k,1.25,6));
      if(k>4)layer("major","#fff8e6",clamp(.92*k-1.7,1,4));
    }
    if(this.opts.tracks!==false){
      layer("side",k<4?"#b7c0cc":k<10?"#acb6c3":"#a2adba",clamp(k*.06,k<4 ? .56 : .7,1.35));
      layer("main","#919cae",clamp(k*.105,.92,2.3));
    }
    const wide=this.drawTracks(c,k);
    c.restore();
    const pad=(wide+3.4)/2;
    const onTrack=([u,v,r,b])=>this.bands.crosses(((u+r)/2-x)/k,((v+b)/2-y)/k,((r-u)/2+pad)/k,((b-v)/2+pad)/k);
    const out=this.localBoxes=[],labels=[];
    const collides=b=>labels.some(k=>k[0]<b[2]&&k[2]>b[0]&&k[1]<b[3]&&k[3]>b[1]);
    const xy=([u,v])=>[x+u*k,y+v*k];
    const circle=(u,v,r,color,border,width=1.6)=>{
      c.beginPath();c.arc(u,v,r,0,Math.PI*2);c.fillStyle=color;c.fill();
      if(border){c.strokeStyle=border;c.lineWidth=width;c.stroke();}
    };
    const rank=n=>n===this.station?3:this.hubs.has(n)?2:this.rail.data.counts[n]?1:0;
    const candidates=this.rail.stations.filter(n=>!this.freightStations?.has(n)).sort((a,b)=>rank(b)-rank(a));
    for(const n of candidates){
      const [u,v]=xy(this.nodes[n]),major=this.hubs.has(n),muted=!this.rail.data.counts[n],chosen=n===this.station;
      if((muted&&!this.opts.minor&&!chosen)||u<-100||u>w+100||v<-100||v>h+100)continue;
      const r=major?7:muted?3.5:4.6;
      if(chosen)circle(u,v,16,"#00978e22","#0d9989",1.4);
      if(muted){
        c.fillStyle="#fff";c.strokeStyle=chosen?"#008778":"#778b9b";c.lineWidth=chosen?2.8:1.8;
        c.fillRect(u-4.5,v-4.5,9,9);c.strokeRect(u-4.5,v-4.5,9,9);
      }else{
        circle(u,v,r+1,"white",chosen?"#008778":"#1c4864",major?2.8:1.8);
        circle(u,v,r*.69,chosen?"#00a692":"#195371");
      }
      const box=[u-r-4,v-r-4,u+r+4,v+r+4];
      out.push({name:n,box});labels.push(box);
    }
    c.textAlign="center";c.textBaseline="middle";
    for(const n of candidates){
      const [u,v]=xy(this.nodes[n]),major=this.hubs.has(n),muted=!this.rail.data.counts[n],chosen=n===this.station;
      if((muted&&!this.opts.minor&&!chosen)||(!chosen&&!this.opts.names)||u<-100||u>w+100||v<-100||v>h+100)continue;
      const [sx,sy]=(this.selected?.tour&&n==="武汉")?[-1,-1]:GEO_NAMES[n]||[1,0];
      const size=major?(k>1.5?16:14):muted?11.5:13;
      c.font=(major||chosen?"bold ":"500 ")+size+'px "Microsoft YaHei UI",sans-serif';
      const width=c.measureText(n).width+(major?16:4),height=size+(major?9:5);
      const sides=[[sx,sy],[-sx,sy],[sx,-sy],[-sx,-sy],[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
      let placed=false;
      for(const shift of major||chosen?[0,13,26]:[0]){
        if(placed)break;
        for(const [dx,dy] of sides){
          const bx=u+dx*(width*.5+(major?14:11)+shift),by=v+dy*(height*.5+(dy&&!dx?15:major?7:4)+shift);
          const box=[bx-width/2-2,by-height/2-1,bx+width/2+2,by+height/2+1];
          if(collides(box)||onTrack(box))continue;
          if(major||chosen){
            c.beginPath();c.roundRect(bx-width/2,by-height/2,width,height,5);
            c.fillStyle=chosen?"#007d71":"#17334e";c.fill();
            c.strokeStyle="#fff";c.lineWidth=1.4;c.stroke();c.fillStyle="white";
          }else{
            c.lineWidth=3.6;c.strokeStyle="#ffffffee";c.strokeText(n,bx,by);
            c.fillStyle=muted?"#657a8f":"#1a3854";
          }
          c.fillText(n,bx,by+.1);labels.push(box);out.push({name:n,box});placed=true;break;
        }
      }
    }
    const label=(text,u,v,size,col,halo)=>{
      c.font="500 "+size+'px "Microsoft YaHei UI",sans-serif';
      const ww=c.measureText(text).width/2+4,box=[u-ww,v-size*.7,u+ww,v+size*.7];
      if(collides(box)||onTrack(box))return false;
      c.lineWidth=3;c.strokeStyle=halo;c.strokeText(text,u,v);
      c.fillStyle=col;c.fillText(text,u,v);
      labels.push(box);out.push({box});return true;
    };
    if(this.selected&&(this.selected.hankou==="北侧绕行"||this.selected.tour&&this.selected.tour!=="区间")&&k>1.6){
      const callout=(text,pt,side)=>{
        // Pin to the direction-specific reference track, even at street-level zoom.
        const [tx,ty]=project(pt);
        let closest,dist=Infinity;
        for(const s of this.selected.sections)if(!s.at){
          const points=s.edge.pts;
          for(let i=1;i<points.length;i++){
            const [ax,ay]=points[i-1],[bx,by]=points[i];
            const dx=bx-ax,dy=by-ay;
            const f=clamp(((tx-ax)*dx+(ty-ay)*dy)/(dx*dx+dy*dy||1),0,1);
            const x=ax+dx*f,y=ay+dy*f,d=(x-tx)**2+(y-ty)**2;
            if(d<dist){dist=d;closest=[x,y];}
          }
        }
        if(dist>1)return;
        const [u,v]=xy(closest);
        if(u<0||u>w||v<0||v>h)return;
        c.font='600 12px "Microsoft YaHei UI",sans-serif';
        const ww=c.measureText(text).width+14;
        for(const [dir,offset] of [[side,-18],[side,18],[side,-36],[-side,-18],[-side,18]]){
          const cx=u+dir*(ww/2+17),cy=v+offset;
          const box=[cx-ww/2-3,cy-13,cx+ww/2+3,cy+13];
          if(collides(box)||onTrack(box))continue;
          c.beginPath();c.moveTo(u,v);c.lineTo(cx,cy);c.strokeStyle="#98520d";c.lineWidth=1.1;c.stroke();
          circle(u,v,3.2,"#fff3cf","#a35d10");
          c.beginPath();c.roundRect(cx-ww/2,cy-10.5,ww,21,5);c.fillStyle="#fff4d9";c.fill();c.stroke();
          c.fillStyle="#83440f";c.fillText(text,cx,cy);
          labels.push(box);out.push({box});break;
        }
      };
      if(this.selected.hankou==="北侧绕行")callout("京广正线 · 站外",window.GEO.nodes.汉口,1);
      else{
        callout("天兴洲长江大桥",[114.39226,30.67213],1);
        callout("武汉长江大桥",[114.28228,30.55251],-1);
        callout("武汉站货车外绕线",[114.43976,30.60467],1);
      }
    }
    for(const [n,pt] of Object.entries(this.nodes)){
      if(!n.endsWith("向"))continue;
      const [u,v]=xy(pt);circle(u,v,3,"#4d5f76","white");
      const preferred=n.includes("咸宁南")?18:-16;
      for(const [dx,dy] of [[0,preferred],[0,-preferred],[-34,0],[34,0],[-27,preferred],[27,preferred],[-27,-preferred],[27,-preferred]]){
        if(label("往"+n.slice(0,-1),u+dx,v+dy,12,"#354a64","#fff"))break;
      }
    }
    if(this.opts.places){
      for(const [name,lng,lat] of this.labels.water){
        if(k<1.35&&!["东湖","长江","汤逊湖","梁子湖","汉江"].includes(name))continue;
        label(name.split("").join(" "),...xy(project([lng,lat])),12,"#377798","#b7dbf1ab");
      }
      for(const [name,lng,lat] of this.labels.district){
        label(name,...xy(project([lng,lat])),k>1.5?15:13,"#8a989d","#f8faf8d9");
      }
      if(k>5){
        for(const [name,lng,lat] of this.labels.peak)label(name,...xy(project([lng,lat])),12,"#587f62","#f8faf8e0");
        for(const [name,point] of Object.entries(this.nodes)){
          if(name.endsWith("向")||candidates.includes(name))continue;
          const [u,v]=xy(point);
          circle(u,v,3,"#fff","#627386");label(name,u,v-14,11.5,"#495975","#fff");
        }
      }
    }
  }
}
if(typeof module!=="undefined")module.exports={makeGeography,geoPosition,project};
