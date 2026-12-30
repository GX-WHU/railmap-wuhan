"use strict";
function makeFreightMap(model,scene,canvas,opts){
  const ctx=canvas.getContext("2d");
  let stations=new Map();
  function setStations(next){stations=next;staticKey="";places=[];trainHits=[];}
  let staticKey="",trainHits=[],places=[];
  const inside=(hit,x,y)=>hit.box[0]<=x&&x<=hit.box[2]&&hit.box[1]<=y&&y<=hit.box[3];
  const light=()=>document.documentElement.dataset.theme==="light";
  const xy=([x,y])=>[scene.left+x*scene.k,scene.top+y*scene.k];
  function fit(name){
    scene.resize();
    const station=stations.get(name);
    const pts=station?[station]:[...stations.values()];
    if(!scene.fit)return;
    if(!pts.length){scene.reset();return;}
    let west=Infinity,east=-Infinity,north=Infinity,south=-Infinity;
    for(const [x,y] of pts){
      west=Math.min(west,x);east=Math.max(east,x);north=Math.min(north,y);south=Math.max(south,y);
    }
    const scale=Math.min((scene.w-96)/(east-west||1),(scene.h-200)/(south-north||1))/scene.fit;
    const z=clamp(scale,.75,model.region==="wuhan"?8:28);
    scene.center((west+east)/2,(north+south)/2-14/(z*scene.fit),z);
  }
  function backdrop(selected,day,only){
    const {w,h,k,left,top}=scene,dpi=Math.min(devicePixelRatio||1,2);
    const key=[w,h,k,left,top,dpi,only,day,selected?.station,light(),opts.names].join("|");
    if(staticKey===key)return;
    staticKey=key;
    canvas.width=Math.round(w*dpi);canvas.height=Math.round(h*dpi);
    ctx.setTransform(dpi,0,0,dpi,0,0);
    const ink=light()?"#824016":"#ffbf7c",base=light()?"#ffffff":"#102033";
    places=[];
    ctx.font='600 12px "Microsoft YaHei UI",sans-serif';
    ctx.textAlign="left";ctx.textBaseline="middle";
    const boxes=scene.block.slice();
    boxes.push([0,0,w,72],[0,h-56,w,h],[w-60,h-222,w,h]);
    const priority=n=>n===selected?.station?1:0;
    const names=[...stations].sort(([a],[b])=>priority(b)-priority(a));
    for(const [name,pt] of names){
      const [x,y]=xy(pt);
      if(x<-8||y<-8||x>w+8||y>h+8||name.endsWith("向"))continue;
      const primary=name===selected?.station;
      const r=primary?7:4.8;
      ctx.fillStyle=primary?"#cc5508":ink;
      ctx.strokeStyle=base;ctx.lineWidth=1.7;
      ctx.beginPath();ctx.roundRect(x-r,y-r,2*r,2*r,2);ctx.fill();ctx.stroke();
      ctx.fillStyle=base;ctx.fillRect(x-2,y-1,4,2);
      places.push({station:name,box:[x-7,y-7,x+7,y+7]});
      if(!opts.names&&!primary)continue;
      const title=name==="香炉山"&&day>="2026-12-23"?"武汉港":name;
      const labelW=ctx.measureText(title).width+10;
      const options=[[x+9,y-27],[x+9,y+8],[x-9-labelW,y-27],[x-9-labelW,y+8],[x-labelW/2,y-32],[x-labelW/2,y+12],[x+11,y-9]];
      const targets=options.map(([l,t])=>[l,t,l+labelW,t+19]).filter(([a,b,c,d])=>a>=2&&b>=4&&c<w-3&&d<h-3);
      const box=targets.find(([a,b,c,d])=>!boxes.some(([l,t,r,y])=>c+2>l&&r+2>a&&d+2>t&&y+2>b))||(priority(name)>0?targets.find(([a,b,c,d])=>!places.some(({box:[l,t,r,y]})=>c>l&&r>a&&d>t&&y>b)):null);
      if(!box)continue;
      const [l,t]=box;
      ctx.fillStyle=base+"ee";ctx.beginPath();ctx.roundRect(l,t,labelW,19,4);ctx.fill();
      ctx.fillStyle=ink;ctx.fillText(title,l+5,t+10);
      boxes.push(box);places.push({box,station:name});
    }
  }
  function draw(active,selected,day,only){
    backdrop(selected,day,only);
    const c=scene.ctx;
    trainHits=[];
    const blocks=[...places,...scene.hits].map(p=>p.box);
    c.save();
    c.font='600 11px "Microsoft YaHei UI",sans-serif';c.textAlign="center";c.textBaseline="middle";
    const base=light()?"#fff":"#0e1928";
    for(const v of active){
      if(!v.point)continue;
      const [x,y]=xy(v.point),e=v.event;
      if(x<-50||x>scene.w+50||y<-50||y>scene.h+50)continue;
      const chosen=e===selected;
      const color=e.type==="计划"?(light()?"#235f98":"#98c6ff"):(light()?"#ae4100":"#ffb655");
      if(chosen){
        c.strokeStyle=color;c.lineWidth=2;c.beginPath();c.arc(x,y,12,0,Math.PI*2);c.stroke();
      }
      c.beginPath();c.arc(x,y,7,0,Math.PI*2);
      c.fillStyle=color;c.strokeStyle=base;c.lineWidth=1.8;c.fill();c.stroke();
      c.fillStyle=base;c.fillRect(x-3,y-1,6,2);
      const hit={box:[x-8,y-8,x+8,y+8],event:e};
      trainHits.push(hit);
      if(!opts.labels&&!chosen)continue;
      const label=e.type+" · "+(e.code||e.kind),width=c.measureText(label).width+12;
      const spots=[-32,13,-54,35].map(d=>[x-width/2,y+d,x+width/2,y+d+19]);
      const pos=spots.find(([l,t,r,b])=>l>1&&t>1&&r<scene.w-1&&b<scene.h-1&&
        !blocks.some(([x1,y1,x2,y2])=>r>x1&&l<x2&&t<y2&&b>y1))||(chosen?spots[0]:null);
      if(!pos)continue;
      c.beginPath();c.roundRect(pos[0],pos[1],width,19,4);c.fillStyle=color;c.fill();c.strokeStyle=base;c.lineWidth=1.4;c.stroke();
      c.fillStyle=base;c.fillText(label,x,pos[1]+10);blocks.push(pos);
      trainHits.push({box:pos,event:e});
    }
    c.restore();
  }
  const hit=(x,y)=>trainHits.find(v=>inside(v,x,y))||places.find(v=>inside(v,x,y));
  return {draw,hit,fit,setStations};
}
