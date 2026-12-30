"use strict";
// Cache a side view per car variant. Dimensions along the track come from the consist.
const StockPaint=(()=>{
  function sprite(pool,stock,car,width,height,light){
    const style=stock.shape,side=car.cab;
    const key=[style,stock.accent,side,car.drive,car.inner,Math.round(width*3),Math.round(height*3),light].join("/");
    if(pool.has(key))return pool.get(key);
    const img=document.createElement("canvas");
    img.width=Math.max(5,Math.round(width*3));img.height=Math.max(6,Math.round(height*3));
    const g=img.getContext("2d");
    g.scale(3,3);
    const w=img.width/3,h=img.height/3;
    if(side<0){g.translate(w,0);g.scale(-1,1);}
    const classic=style==="classic",power=style==="power",green=classic||power;
    const hood=side?w*StockStop.noseRatio(style):0;
    const roof=green?"#205248":"#fbfdff",edge=green?"#103935":"#39576b",accent=stock.accent;
    const shell=g.createLinearGradient(0,0,0,h);
    shell.addColorStop(0,green?"#709287":"#becdd7");shell.addColorStop(.27,roof);
    shell.addColorStop(.74,green?"#215248":"#e8eef3");shell.addColorStop(1,green?"#143a30":"#a2b5c1");
    if(car.inner){
      g.fillStyle=light?"#354954":"#c7d8de";g.fillRect(w*.48,h*.57,w*.58,h*.13);
    }
    g.translate(.35,.5);
    const W=w-.7-(car.inner?Math.min(1.7,w*.1):0),H=h-1;
    g.beginPath();g.moveTo(0,H*.1);g.lineTo(Math.max(0,W-hood),.15);
    if(hood){
      if(style==="bf"||style==="ice")g.bezierCurveTo(W-hood*.53,.1,W-hood*.4,H*.44,W,H*.56);
      else g.bezierCurveTo(W-hood*.48,0,W-hood*.11,H*.47,W,H*.58);
      g.quadraticCurveTo(W,H*.94,W-hood*.24,H*.96);
    }else g.lineTo(W,H*.95);
    g.lineTo(0,H*.95);g.closePath();
    g.fillStyle=shell;g.fill();g.strokeStyle=light?edge:"#90adbe";g.lineWidth=.66;g.stroke();g.clip();
    g.fillStyle=green?"#122e2e":"#78909e";g.fillRect(0,H*.81,W,H*.2);
    const band=style==="af"||style==="bf"||style==="blue";
    g.fillStyle=accent;g.fillRect(0,H*.63,W,Math.max(.8,H*(band ? .18 : .105)));
    const base=Math.max(0,W-hood);
    if(hood){
      g.fillStyle="#193443";g.beginPath();g.moveTo(base,H*.14);g.lineTo(base+hood*.32,H*.14);
      g.lineTo(base+hood*.7,H*.46);g.lineTo(base+hood*.1,H*.49);g.closePath();g.fill();
      if(band){
        g.beginPath();g.strokeStyle=accent;g.lineWidth=Math.max(.6,H*.08);
        g.moveTo(base*.8,H*.66);g.lineTo(base+hood*.65,H*.47);g.lineTo(W,H*.59);g.stroke();
      }
      g.fillStyle=car.inner?"#344049":"#ffbd59";g.fillRect(W-1.8,H*.57,1.4,1.1);
    }
    if(car.drive){
      g.fillStyle="#17372d";
      for(let x=1;x<base-1;x+=1.7)g.fillRect(x,H*.18,1,H*.39);
    }else{
      g.fillStyle=green?"#abc4ae":"#213947";
      const n=Math.max(1,Math.floor(base/4.2)),step=(base-1.8)/n;
      for(let j=0;j<n;j++)if(step>.4)g.fillRect(1+j*step,H*.25,step*.73,H*.29);
      if(base>8){
        g.fillStyle=green?"#9fbcac":"#8aa2b3";g.fillRect(1,H*.12,.58,H*.66);
        g.fillRect(base-1.6,H*.12,.58,H*.66);
      }
    }
    if(pool.size>320)pool.clear();
    pool.set(key,img);return img;
  }
  function plot(g,pool,m,path,center,scale,h,light,left,right){
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    for(const car of m.cars){
      const s=center+(car.start-m.length/2)*scale;
      const [ax,ay]=path.point(s),[bx,by]=path.point(s+car.len*scale);
      if(ax>right||bx<left)continue;
      x0=Math.min(x0,ax);x1=Math.max(x1,bx);y0=Math.min(y0,ay,by);y1=Math.max(y1,ay,by);
      const gap=Math.min(1,car.len*scale*.07);
      const width=Math.max(.6,car.len*scale-gap);
      const img=sprite(pool,m,car,width,h,light);
      g.save();g.translate((ax+bx)/2,(ay+by)/2);g.rotate(Math.atan2(by-ay,bx-ax));
      g.drawImage(img,-width*.5,-h*.5,width,h);g.restore();
    }
    return {x0,x1,y0,y1};
  }
  // Follow the same curved track as known coaches, without implying a car count.
  function band(g,path,center,length,h,light,detail=false){
    const n=Math.max(2,Math.ceil(length/12)),r=h*.44;
    const pts=Array.from({length:n+1},(_,i)=>path.point(center+length*(i/n-.5)));
    const x0=pts[0][0],x1=pts[n][0];
    let y0=Infinity,y1=-Infinity;
    g.save();
    g.beginPath();
    for(const [x,y] of pts){
      y0=Math.min(y0,y);y1=Math.max(y1,y);
      g.lineTo(x,y-r);
    }
    for(let i=n;i>=0;i--)g.lineTo(pts[i][0],pts[i][1]+r);
    g.closePath();
    g.fillStyle=light?"#d3e9eb":"#254950";g.fill();
    g.save();g.clip();
    g.beginPath();
    const step=detail?14:7;
    for(let x=x0-2*r;x<x1+2*r;x+=step){
      g.moveTo(x,y1+r);g.lineTo(x+(y1-y0)+2*r,y0-r);
    }
    g.strokeStyle=light?"#96c5ca":"#3d737a";g.lineWidth=detail?3:1.5;g.stroke();
    g.restore();
    g.beginPath();
    for(const [x,y] of pts)g.lineTo(x,y-r);
    for(let i=n;i>=0;i--)g.lineTo(pts[i][0],pts[i][1]+r);
    g.closePath();g.strokeStyle=light?"#116670":"#8de6e1";
    g.lineWidth=detail?2:1;g.setLineDash(detail?[8,5]:[4,2]);g.stroke();g.restore();
    return {x0,x1,y0,y1};
  }

  function train(stage,{v,phase,offset,direction,code},platformFraction,labelColor){
    const {ctx:g,left,right,mini,row,light}=stage;
    const path=stage.paths.get(v.face)??stage.pendingPaths?.get(v.face),tr=v.c?.tr||v.b.tr,m=Stock.get(tr);
    const platform=(right-left)*platformFraction;
    const placement=StockStop.forCall(v.c,m);
    const scale=platform/(placement?.platformM||450);
    const length=(placement?.lengthM||m.length)*scale;
    const aim=path.center+((placement?.center??.5)-.5)*platform;
    const at=aim+offset*((offset<0?aim:path.length-aim)+length/2);
    const [x,y]=path.point(at);
    const h=Math.max(3.5,Math.min(mini?8:15,row*.59,scale*16));
    const box=placement?.rough?band(g,path,at,length,h,light):m.length?plot(g,stage.cars,m,path,at,scale,h,light,left,right):{x0:x,x1:x,y0:y,y1:y};
    if(!Number.isFinite(box.x0))return;
    if(!mini&&row>=14&&placement?.boardM!=null){
      const [mx,my]=path.point(path.center+(placement.boardM-placement.platformM/2)*scale);
      g.save();
      g.fillStyle=light?"#165fa1":"#8ec7ff";
      g.strokeStyle=light?"white":"#162c48";g.lineWidth=.9;
      const tip=my-h*.43;
      g.beginPath();g.moveTo(mx,tip);g.lineTo(mx-3.5,tip-4.5);g.lineTo(mx+3.5,tip-4.5);
      g.closePath();g.fill();g.stroke();g.restore();
    }
    const parked=phase==="停靠",arrow=direction===1?"›":"‹";
    const font=mini?Math.min(10,row-.65):Math.min(12,row*.64);
    g.font='600 '+font+'px "Segoe UI","Microsoft YaHei UI",sans-serif';
    const badge=placement?.rough?" 估":!m.length?" ?":"";
    let label=(parked||direction>0?"":arrow+" ")+code+badge+(parked||direction<0?"":" "+arrow);
    let lw=g.measureText(label).width+(mini?6:11);
    if(!mini&&right-left>545){
      const full=label+(m.known?"  "+(m.dated?"":"~")+m.model:"")+(parked?"":" "+phase);
      const width=g.measureText(full).width+12;
      if(width<(right-left-length)/2-10){lw=width;label=full;}
    }
    const lh=Math.min(row-.6,mini?12:18),margin=lw/2+4;
    let cx=x;
    if(length){
      const west=box.x0-margin,east=box.x1+margin;
      cx=west>=left+lw/2||east>right-lw/2?west:east;
    }
    cx=clamp(cx,left+lw/2+1,right-lw/2-1);
    g.globalAlpha=clamp((1-Math.abs(offset))*7,0,1);
    g.beginPath();g.roundRect(cx-lw/2,y-lh/2,lw,lh,mini?2:4);
    g.fillStyle=labelColor;g.fill();
    if(v.c?.level==="model"&&!mini){
      g.setLineDash([2.5,2]);g.strokeStyle=light?"#d5e7ff":"#315b86";g.lineWidth=.8;g.stroke();g.setLineDash([]);
    }
    g.fillStyle=light?"#fff":"#0b1e30";g.textAlign="center";g.textBaseline="middle";
    g.fillText(label,cx,y,lw-4);g.globalAlpha=1;
    if(!mini||v.b){
      const start=Math.max(left,Math.min(box.x0,cx-lw/2)),half=Math.min(row/2,11);
      stage.hits.push({x:start,y:box.y0-half,w:Math.min(right,Math.max(box.x1,cx+lw/2))-start,
        h:box.y1-box.y0+half*2,c:v.c,b:v.b,phase});
    }
  }
  function preview(canvas,m,stop){
    const w=840,h=stop?116:86,light=isLight(),g=canvas.getContext("2d");
    canvas.width=w*2;canvas.height=h*2;g.scale(2,2);
    const scale=(w-42)/Math.max(stop?.platformM||0,m.length),x=w/2;
    const y=36;
    g.fillStyle=light?"#abbbc4":"#586e80";
    for(const i of [y+17,y+20])g.fillRect(6,i,w-12,1.6);
    for(let i=8;i<w-8;i+=10)g.fillRect(i,y+16,2,6);
    if(stop){
      const length=stop.platformM*scale;
      g.fillStyle=light?"#dae5eb":"#405468";g.fillRect(x-length/2,64,length,29);
      g.fillStyle="#c49636";g.fillRect(x-length/2+2,66,length-4,2);
      g.fillStyle=light?"#354e63":"#c9d8e9";g.textAlign="center";g.font='17px "Microsoft YaHei UI"';
      g.fillText(stop.rough||stop.facePending?"站台示意":"站台约 "+Math.round(stop.platformM)+" 米",x,88);
    }
    const center=x+(stop?(stop.center-.5)*stop.platformM*scale:0);
    if(stop?.rough){
      band(g,{point:s=>[s,y]},center,stop.lengthM*scale,31,light,true);
      g.fillStyle=light?"#155b61":"#93dad5";g.textAlign="center";
      g.font='17px "Microsoft YaHei UI"';
      g.fillText("预计停车范围",center,15);
      return;
    }
    plot(g,new Map(),m,{point:s=>[s,y]},center,scale,31,light,0,w);
    g.fillStyle=light?"#35556a":"#cedee8";g.textAlign="center";g.font='15px "Segoe UI"';
    m.cars.forEach((car,i)=>g.fillText(String(i+1).padStart(2,"0"),center+(car.start+car.len*.5-m.length/2)*scale,16));
    if(stop?.boardM!=null){
      const tx=x+(stop.boardM-stop.platformM/2)*scale;
      const left=tx<w/2;
      g.save();
      g.strokeStyle=g.fillStyle=light?"#115998":"#97d5ff";
      g.lineWidth=2;
      if(stop.method==="shared")g.setLineDash([4,3]);
      g.beginPath();g.moveTo(tx,42);g.lineTo(tx,94);g.stroke();
      g.beginPath();g.moveTo(tx,42);g.lineTo(tx-5,50);g.lineTo(tx+5,50);
      g.closePath();g.fill();
      g.textAlign=left?"left":"right";g.font='16px "Microsoft YaHei UI"';
      g.fillText(stop.method==="shared"?"估算标位":"停车标",tx+(left?5:-5),111);
      g.restore();
    }
    if(m.coupled){
      const join=center+(m.cars[m.groups[0]].start-m.length/2)*scale;
      g.fillStyle=light?"#a95210":"#e8ad66";g.fillRect(join-1,45,2,18);
      g.fillText("重联处",join,stop?112:80);
    }
  }
  return {train,preview};
})();
