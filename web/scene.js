"use strict";
// Logical coordinates describe an original schematic, not a surveyed map.
const NODES={
  信阳东向:[660,40], 横店东:[660,96], 武汉:[769,308], 咸宁北向:[848,635],
  红安西向:[869,64], 丹水池:[520,144], 汉口:[366,248], 汉西:[270,282],
  武昌:[478,441], 南湖东:[578,480], 武汉东:[878,480], 孝感向:[526,40],
  高桥所:[155,248],新墩:[236,248],花山所:[926,347],武昌东:[859,395],楠姆庙:[740,268],
  麻城向:[584,40], 云梦向:[64,157], 汉川北向:[64,248], 汉川向:[64,310],
  后湖:[340,208], 金银潭:[313,181], 盘龙城:[282,150], 天河机场:[238,106], 天河街:[172,106], 孝感东向:[75,106],
  咸宁向:[344,618], 肖马杨:[856,329], 花山南:[963,347], 左岭:[1011,347], 葛店南向:[1072,347],
  何刘:[962,480], 鄂州向:[1072,480], 汤逊湖:[578,507], 庙山:[578,530],
  普安:[578,553], 纸坊东:[578,576], 乌龙泉南:[578,599], 土地堂东:[578,622], 山坡东:[578,645], 咸宁南向:[578,670]
};
// Intermediate tangent points round the corners while preserving exact station coordinates.
const CHAINS=[
  ["#7f9cc7","孝感向 丹水池 汉口 汉西 武昌 咸宁向"],
  ["#7f9cc7","麻城向 丹水池"],
  ["#7f9cc7","云梦向 新墩 汉西 丹水池"],
  ["#778aad","武昌 武汉东 何刘 鄂州向"],
  ["#9d91e5","汉川向 高桥所 新墩 汉口"],
  ["#9d91e5","高桥所 汉川北向"],
  ["#a092ed","红安西向 横店东 丹水池 武汉"],
  ["#509edc","信阳东向 横店东 武汉 咸宁北向"],
  ["#44b8ad","汉口 后湖 金银潭 盘龙城 天河机场 天河街 孝感东向"],
  ["#4bb7bc","武昌 南湖东 武汉东 花山所"],
  ["#4bb7bc","武汉东 汤逊湖"],
  ["#778aad","武汉东 武昌东 肖马杨"],
  ["#778aad","丹水池 楠姆庙 武昌东"],
  ["#4bb7bc","南湖东 汤逊湖 庙山 普安 纸坊东 乌龙泉南 土地堂东 山坡东 咸宁南向"],
  ["#629fdc","武汉 肖马杨 花山所 花山南 左岭 葛店南向"]
];
const BENDS={
  "孝感向丹水池":[[526,112]],"麻城向丹水池":[[584,80]],
  "丹水池汉口":[[416,248]],"汉口汉西":[[314,270],[282,270]],"汉西武昌":[[270,303],[408,441]],
  "武昌咸宁向":[[478,484]],
  "云梦向新墩":[[145,157]],"汉川向高桥所":[[93,310]],
  "汉西丹水池":[[270,194],[296,168],[472,168]],
  "红安西向横店东":[[672,64]],"横店东丹水池":[[632,124],[564,124]],
  "横店东武汉":[[660,128],[769,237]],"丹水池武汉":[[605,144]],
  "丹水池楠姆庙":[[620,185],[703,268]],"楠姆庙武昌东":[[815,268],[889,342],[889,365]],
  "武汉咸宁北向":[[769,556]],
  "汉口后湖":[[380,234]],
  "武昌南湖东":[[536,457],[555,457]],"武昌武汉东":[[650,441],[673,464],[838,464]],
  "武汉东花山所":[[898,460],[898,375]],"武汉肖马杨":[[835,308]],"肖马杨花山所":[[874,347]],
  "武汉东汤逊湖":[[864,494],[591,494]]
};
const MAJOR=["武汉","汉口","武昌","武汉东"];
const railDay={"#7f9cc7":"#4b6684","#778aad":"#617088","#9d91e5":"#7560ae",
  "#a092ed":"#7252b1","#509edc":"#1a6cb4","#44b8ad":"#00857c","#4bb7bc":"#19877e","#629fdc":"#2175b8"};
const TEXT={
  武汉:[-16,28,"end"],汉口:[15,31],武昌:[-11,-23,"end"],武汉东:[0,42,"middle"],天河机场:[34,5],
  后湖:[-12,6,"end"],金银潭:[12,8],盘龙城:[-12,5,"end"],天河街:[0,21,"middle"],
  汤逊湖:[12,5],庙山:[-12,5,"end"],普安:[12,5],纸坊东:[-12,5,"end"],乌龙泉南:[12,5],
  土地堂东:[-12,5,"end"],山坡东:[12,5],南湖东:[-15,10,"end"],花山南:[0,-14,"middle"],左岭:[0,23,"middle"],
  咸宁南向:[16,5],咸宁北向:[9,16],咸宁向:[-9,15,"end"],孝感东向:[-8,18,"middle"],
  红安西向:[13,5],葛店南向:[0,24,"middle"],鄂州向:[0,25,"middle"],
  云梦向:[0,23,"middle"],汉川向:[0,23,"middle"],汉川北向:[0,23,"middle"]
};
// Fit selected shorelines from the offline OSM extract into the diagram.
function lakePaths(water){
  const lakes=[
    [439,541,307,198,104], // 东湖、沙湖
    [310,502,464,55,38],   // 南湖
    [290,626,513,117,93],  // 汤逊湖
    [215,190,498,69,40],   // 墨水湖
    [45,18,517,141,56],    // 后官湖
    [611,696,89,102,67],   // 武湖
    [374,344,98,52,29],    // 后湖
    [560,932,550,135,146], // 梁子湖、牛山湖
    [307,405,538,95,82]    // 黄家湖
  ];
  return lakes.map(([index,x,y,w,h])=>{
    const points=water[index];
    if(!points?.length)return "";
    const lng=points.map(p=>p[0]),lat=points.map(p=>p[1]);
    const west=Math.min(...lng),north=Math.max(...lat);
    const kx=w/(Math.max(...lng)-west),ky=h/(north-Math.min(...lat));
    const outline=[];
    for(const [u,v] of points){
      const a=Math.round(x+(u-west)*kx),b=Math.round(y+(north-v)*ky),last=outline.at(-1);
      if(!last||Math.hypot(a-last[0],b-last[1])>=3)outline.push([a,b]);
    }
    if(outline.length<3)return "";
    const mid=([a,b],[c,d])=>[(a+c)/2,(b+d)/2];
    let d="M"+mid(outline.at(-1),outline[0]);
    outline.forEach((p,i)=>{d+="Q"+p+" "+mid(p,outline[(i+1)%outline.length]);});
    return '<path d="'+d+'Z"/>';
  }).join("");
}
const WATER=`
  <defs>
    <linearGradient id="river" x1="0" x2="1" y1="1" y2="0">
      <stop offset="0" stop-color="#102b44"/><stop offset=".56" stop-color="#15405f"/><stop offset="1" stop-color="#12314e"/>
    </linearGradient>
    <path id="yang" d="M-100 893 C85 773 222 774 296 629 C339 543 285 489 369 436 C441 390 497 416 539 338 C592 239 682 304 788 206 C854 144 929 179 976 213 C1048 264 1103 201 1220 192 L1280 231 C1111 220 1054 304 958 241 C889 196 855 186 806 227 C689 331 606 271 562 353 C512 441 447 413 385 461 C327 505 378 564 327 652 C236 809 57 809 -57 918Z"/>
    <path id="han" d="M-90 415 Q-3 466 61 408 T176 393 C215 406 233 425 256 398 S294 340 338 353 S383 366 409 359 S458 358 470 380 L488 401"/>
  </defs>
  <g class="water">
    <use href="#yang" stroke="#13304c" stroke-width="13" fill="#14344f"/><use href="#yang" fill="url(#river)" stroke="#225277" stroke-width="1.2"/>
    <use href="#han" fill="none" stroke="#1f4a69" stroke-width="13"/>
    <use href="#han" fill="none" stroke="#133853" stroke-width="10.4"/>
    <g fill="#122d45" stroke="#1b3d57" stroke-width="1.25">
      <!--lakes-->
    </g>
    <g class="riverwords">
      <text x="540" y="379" transform="rotate(-51 540 379)">长 江</text>
      <text x="132" y="379" transform="rotate(10 132 379)">汉 江</text>
      <text x="637" y="371">东 湖</text>
      <text x="653" y="562">汤逊湖</text>
      <text x="851" y="184">长 江</text>
    </g>
  </g>`;
function roundPath(points){
  let d="M"+points[0].join(",");
  for(let i=1;i<points.length-1;i++){
    const [x,y]=points[i],p=points[i-1],n=points[i+1];
    const a=Math.hypot(p[0]-x,p[1]-y),b=Math.hypot(n[0]-x,n[1]-y),r=Math.min(21,a*.48,b*.48);
    d+=" L"+(x+r*(p[0]-x)/a)+","+(y+r*(p[1]-y)/a)+" Q"+x+","+y+" "+(x+r*(n[0]-x)/b)+","+(y+r*(n[1]-y)/b);
  }
  return d+" L"+points.at(-1).join(",");
}
const transform=(x,y)=>"translate("+x+" "+y+")";
class Scene{
  constructor(el,rail,options,geo=false){
    this.el=el;this.rail=rail;this.opts=options;
    this.canvas=document.getElementById("traffic");
    this.ctx=this.canvas.getContext("2d");
    this.scale=1;this.dx=0;this.dy=0;this.edges={};this.hits=[];this.boxes=[];
    this.markers=[];this.lastStops="";this.station="";
    this.geo=geo;this.nodes=NODES;
    if(geo)return;
    this.badgeOffset={南湖东:[20,-11],汤逊湖:[-21,0],庙山:[21,0],普安:[-21,0],纸坊东:[21,0],山坡东:[-21,0]};
    let track="",dots="",ends="";
    for(const [color,chain] of CHAINS){
      const a=chain.split(" ");
      for(let i=0;i<a.length-1;i++){
        const st=a[i],ed=a[i+1],key=st+ed;
        let points=[NODES[st],...(BENDS[key]||[]),NODES[ed]];
        let d=roundPath(points);
        const ink=key==="汉西丹水池"?"#83638d":railDay[color];
        // Draw the casing together with its rail so a crossing reads as an
        // overpass. The underlying route stays continuous along its full path.
        track+='<path class="railBase" d="'+d+'" stroke="#070f1d" stroke-width="6.5"/>';
        track+='<path data-a="'+st+'" data-b="'+ed+'" d="'+d+'" style="--rail:'+ink+'" stroke="'+color+'" stroke-width="4.5"/><path class="railCore" d="'+d+'" stroke="#0b1d30" stroke-width="1.45"/>';
        for(const [name,tail,prev] of [[st,points[0],points[1]],[ed,points.at(-1),points.at(-2)]]){
          if(!name.endsWith("向"))continue;
          let rot=Math.atan2(tail[1]-prev[1],tail[0]-prev[0])*180/Math.PI;
          ends+='<path d="M-5 -5L1 0L-5 5" fill="none" transform="'+transform(...tail)+' rotate('+rot+')" stroke="'+color+'" stroke-width="2.8"/>';
        }
      }
    }
    for(const [name,[x,y]] of Object.entries(NODES)){
      const station=rail.stations.includes(name),major=MAJOR.includes(name),edge=name.endsWith("向");
      let [tx,ty,anchor="start"]=TEXT[name]||[0,-14,"middle"];
      let muted=station&&!rail.data.counts[name],label=edge?name.slice(0,-1)+"方向":name;
      let cls=major?"hub":muted?"minor":station?"stop":edge?"boundary":"junction";
      let content="";
      if(station){
        let rad=major?10:name==="天河机场"?7:5;
        content='<circle class="halo" r="'+(rad+9)+'"/>'+(muted?
          '<rect class="unserved" x="-5" y="-5" width="10" height="10" rx="1"/>':
          '<circle class="pin" r="'+rad+'"/><circle class="core" r="'+(rad*.55)+'"/>');
      }else if(!edge)content='<circle class="switch" r="3.2"/>';
      if(station||edge)content+='<text text-anchor="'+anchor+'" x="'+tx+'" y="'+ty+'">'+label+'</text>';
      if(name==="天河机场")content+='<path fill="currentColor" transform="translate(13 -9) scale(.72)" d="M10 1h3l1 7 8 5v2l-8-2-1 6 3 2v1l-5-1-5 1v-1l3-2-1-6-8 2v-2l9-5Z"/>';
      dots+='<g class="node '+cls+'" data-name="'+name+'" transform="'+transform(x,y)+'">'+content+'</g>';
    }
    this.el.innerHTML='<svg viewBox="0 0 1120 700" width="1120" height="700" xmlns="http://www.w3.org/2000/svg">'+WATER.replace("<!--lakes-->",lakePaths(window.LAND.water))+
      '<g class="localities"><text x="92" y="474">汉 阳</text><text x="435" y="303">汉 口</text><text x="860" y="565">江 夏</text></g>'+
      '<g class="tracks" stroke-linecap="round" stroke-linejoin="round" fill="none">'+track+ends+'<g id="highlight"></g></g>'+
      '<g class="bridges"><text transform="translate(374 386) rotate(45)" text-anchor="end">武汉长江大桥</text><text transform="translate(690 182) rotate(45)">天兴洲长江大桥</text></g>'+
      '<text class="bypassLabel" text-anchor="middle" x="420" y="156">京广正线 · 站外</text>'+dots+'</svg>';
    this.bypassLabel=this.el.querySelector(".bypassLabel").getBBox();
    for(const p of el.querySelectorAll("path[data-a]")){
      const a=p.dataset.a,b=p.dataset.b,d=p.getAttribute("d");
      const l=p.getTotalLength(),count=Math.ceil(l),pts=[NODES[a]];
      for(let i=1;i<count;i++){
        const point=p.getPointAtLength(l*i/count);pts.push([point.x,point.y]);
      }
      pts.push(NODES[b]);
      this.edges[a+b]={d,pts};this.edges[b+a]={d,pts:pts.slice().reverse()};
    }
    for(const g of el.querySelectorAll(".node")){
      const name=g.dataset.name,text=g.querySelector("text"),bb=text?.getBBox();
      this.markers.push({g,name,bb,point:NODES[name],station:rail.stations.includes(name)});
    }
    const safe=(key)=>{if(!this.edges[key])throw Error("示意图缺少区间 "+key);};
    for(let tr of rail.trains)for(let s of tr.sections)if(!s.at)safe(s.n+s.dest);
  }
  select(st,tr){
    for(const m of this.markers)m.g.classList.toggle("chosen",m.name===st);
    this.station=st;
    const group=this.el.querySelector("#highlight");
    group.innerHTML=tr?tr.sections.filter(s=>!s.at).map(s=>'<path d="'+this.edges[s.n+s.dest].d+'" stroke-width="5.5" stroke="#ffdc87" opacity=".92"/>').join(""):"";
  }
  resize(){
    let w=this.canvas.clientWidth,h=this.canvas.clientHeight;
    if(!w||!h)return;
    const dpi=Math.min(window.devicePixelRatio||1,2);
    this.canvas.width=Math.round(w*dpi);this.canvas.height=Math.round(h*dpi);
    this.ctx.setTransform(dpi,0,0,dpi,0,0);this.w=w;this.h=h;
    this.fit=Math.min(w/1120,(h-39)/700);
    this.transform();
  }
  transform(){
    this.k=this.fit*this.scale;
    this.dx=clamp(this.dx,-565*this.k,565*this.k);
    this.dy=clamp(this.dy,-350*this.k,350*this.k);
    this.left=this.w/2+this.dx-560*this.k;this.top=(this.h-26)/2+this.dy-350*this.k;
    this.el.style.transform="translate("+this.left+"px,"+this.top+"px) scale("+this.k+")";
    this.stationBoxes=[];
    this.block=[];
    const label=this.bypassLabel;
    this.block.push([this.left+label.x*this.k-4,this.top+label.y*this.k-2,this.left+(label.x+label.width)*this.k+4,this.top+(label.y+label.height)*this.k+2]);
    const flags=[this.opts.minor,this.opts.names,this.station].join("-");
    const changed=this.lastFlags!==flags;
    this.lastFlags=flags;
    for(let m of this.markers){
      const {g,point:[x,y],name,bb,station}=m;
      const muted=station&&!this.rail.data.counts[name];
      let hide=muted&&!this.opts.minor&&name!==this.station;
      let hideText=station&&!this.opts.names&&name!==this.station;
      if(changed)g.style.display=hide?"none":"";
      if(hide)continue;
      if(bb&&changed){
        g.querySelector("text").style.display=hideText?"none":"";
        if(name==="天河机场")g.querySelector("path").style.display=hideText?"none":"";
      }
      const px=this.left+x*this.k,py=this.top+y*this.k;
      if(bb&&!hideText){
        let b=[px+bb.x*this.k-4,py+bb.y*this.k-3,px+(bb.x+bb.width)*this.k+4,py+(bb.y+bb.height)*this.k+3];
        this.block.push(b);
        if(station)this.stationBoxes.push({box:b,name});
      }
      if(station){
        let r=clamp((MAJOR.includes(name)?13:9)*this.k,8,22);
        let box=[px-r,py-r,px+r,py+r];
        this.stationBoxes.push({name,box});this.block.push(box);
      }
    }
  }
  zoom(factor,x=this.w/2,y=(this.h-26)/2){
    if(this.geo)this.networkView=false;
    let s=clamp(this.scale*factor,this.geo?Math.min(.8,this.scale):.68,this.geo?38:4.6),ratio=s/this.scale;
    this.dx=this.dx*ratio+(x-this.w/2)*(1-ratio);
    this.dy=this.dy*ratio+(y-(this.h-26)/2)*(1-ratio);
    this.scale=s;this.transform();
  }
  pos(p){
    if(p.s.at)return [...this.nodes[p.s.n],0];
    let pts=this.edges[p.s.n+p.s.dest].pts,u=p.f*(pts.length-1),i=Math.min(pts.length-2,Math.floor(u));
    let [x,y]=pts[i],[ex,ey]=pts[i+1];
    return [x+(ex-x)*(u-i),y+(ey-y)*(u-i),Math.atan2(ey-y,ex-x)];
  }
  center(x,y,z=this.scale){
    this.scale=z;this.dx=(560-x)*this.fit*z;this.dy=(350-y)*this.fit*z;this.transform();
  }
  reset(){
    this.scale=1;this.dx=this.dy=0;this.transform();
  }
  hit(x,y){
    for(let i=this.hits.length-1;i>=0;i--){
      let h=this.hits[i],b=h.box;
      if(x>=b[0]&&x<=b[2]&&y>=b[1]&&y<=b[3])return h;
    }
    for(let h of this.stationBoxes){
      let b=h.box;if(x>=b[0]&&x<=b[2]&&y>=b[1]&&y<=b[3])return h;
    }
    return null;
  }
  draw(active,selected,follow){
    const c=this.ctx,w=this.w,h=this.h,light=isLight();
    c.clearRect(0,0,w,h);this.hits=[];
    let parked={},moving=[],focus;
    for(let p of active){
      const [x,y,angle]=this.pos(p);
      let v={p,x,y,angle,selected:p.tr===selected};
      if(v.selected)focus=v;
      if(p.s.at)(parked[p.s.n]??=[]).push(v);
      else moving.push(v);
    }
    if(follow&&focus)this.center(focus.x,focus.y);
    const blocks=this.block.slice();
    if(!this.mini)blocks.push([6,6,w<600?233:297,88],[w-(w<600?154:310),5,w,w<600?98:65],[w-64,h-223,w,h-23],[0,h-(w<750?74:42),w,h]);
    if(follow)blocks.push([w/2-92,12,w/2+92,58]);
    let pins=[];
    for(let v of moving){
      const {p}=v;
      const px=v.x*this.k+this.left,py=v.y*this.k+this.top;
      if(px<-10||px>w+10||py<-10||py>h+10)continue;
      v.px=px;v.py=py;
      const box=[px-7,py-7,px+7,py+7];
      blocks.push(box);this.hits.push({box,p});pins.push(v);
    }
    for(let [name,list] of Object.entries(parked)){
      let v=list[0],x=v.x*this.k+this.left,y=v.y*this.k+this.top;
      if(x<-30||x>w+30||y<-30||y>h+30)continue;
      const selectedHere=list.some(m=>m.selected);
      const offset=this.badgeOffset?.[name];
      const size=10,bx=x+(offset?.[0]??(name==="武昌"?16:-15)),by=y+(offset?.[1]??((name==="天河机场"||name==="汉口")?16:-15));
      let box=[bx-size-2,by-size-2,bx+size+2,by+size+2];
      blocks.push(box);this.hits.push({box,group:list.map(m=>m.p),name});
      c.beginPath();c.arc(bx,by,size,0,7);c.fillStyle=selectedHere?"#fff":"#ffd083";c.fill();
      c.strokeStyle="#101a26";c.lineWidth=2;c.stroke();
      c.font='bold 12px "Segoe UI",sans-serif';c.fillStyle="#1a1920";c.textAlign="center";c.textBaseline="middle";c.fillText(list.length,bx,by+.4);
      if(selectedHere){
        c.lineWidth=2;c.strokeStyle="#ffe58c";c.beginPath();c.arc(x,y,this.geo?21:Math.max(18,this.k*14),0,7);c.stroke();
      }
    }
    const overlap=b=>blocks.some(k=>k[0]<b[2]&&k[2]>b[0]&&k[1]<b[3]&&k[3]>b[1]);
    pins.sort((a,b)=>Number(b.selected)-Number(a.selected)||a.p.tr.key-b.p.tr.key);
    const font=clamp(11.5+(this.scale-1)*1.2,11,14);
    c.font='600 '+font+'px Consolas,"Courier New",monospace';
    c.textAlign="center";c.textBaseline="middle";
    for(let v of pins){
      if(!this.opts.labels&&!v.selected)continue;
      let x=v.px,y=v.py,code=v.p.s.code+(isHankouBypass(v.p.s)?" 绕":""),ww=Math.ceil(c.measureText(code).width)+12,hh=font+7;
      let color=v.selected?(light?"#a44b00":"#ffdf81"):light?v.p.tr.type.ink:v.p.tr.color;
      let orientation=Math.abs(Math.sin(v.angle))>.68;
      let ox=(ww/2+10),oy=hh/2+10,dirs=orientation?[[ox,0],[-ox,0],[0,-oy],[0,oy]]:[[0,-oy],[0,oy],[ox,0],[-ox,0]];
      dirs.push([ox,-oy],[-ox,-oy],[ox,oy],[-ox,oy],[0,-oy-20],[0,oy+20]);
      if(v.selected||isHankouBypass(v.p.s)){
        for(const distance of [44,68,92,116])for(const dx of [0,ox,-ox,2*ox,-2*ox])dirs.push([dx,-distance],[dx,distance]);
      }
      let box,ax,ay;
      for(const [dx,dy] of dirs){
        ax=x+dx;ay=y+dy;
        let b=[ax-ww/2-1,ay-hh/2-1,ax+ww/2+1,ay+hh/2+1];
        if(b[0]<1||b[1]<1||b[2]>w-1||b[3]>h-1||overlap(b)||this.coversTrack?.(b))continue;
        box=b;break;
      }
      if(!box)continue;
      blocks.push(box);this.hits.push({box,p:v.p});
      c.strokeStyle=color+"8c";c.lineWidth=1;
      c.beginPath();c.moveTo(x,y);c.lineTo(ax,ay);c.stroke();
      c.beginPath();c.roundRect(ax-ww/2,ay-hh/2,ww,hh,4);
      c.fillStyle=v.selected?color:light?"#fffffffa":"#0b1625";c.fill();c.strokeStyle=color+(v.selected?"ff":"aa");c.stroke();
      c.fillStyle=v.selected?(light?"white":"#131c27"):color;c.fillText(code,ax,ay+.6);
    }
    for(let i=pins.length-1;i>=0;i--){
      const v=pins[i],color=v.selected?(light?"#ce6106":"#ffdf81"):light?v.p.tr.type.ink:v.p.tr.color;
      c.save();c.translate(v.px,v.py);c.rotate(v.angle);
      if(v.selected){c.strokeStyle=color;c.lineWidth=1.7;c.beginPath();c.arc(0,0,12,0,7);c.stroke();}
      Stock.marker(c,v.p.tr,light,color);
      if(v.p.tr.pass){c.strokeStyle="#fff";c.lineWidth=1;c.setLineDash([2,2]);c.beginPath();c.arc(0,0,9,0,7);c.stroke();}
      c.restore();
    }
  }
}
