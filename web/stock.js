"use strict";
const Stock=(()=>{
  const specs=window.STOCK_REFS.specs;
  const signatures=new Map(),byTrain=new WeakMap();
  const clean=name=>name.split(" ")[0].replace(/重联|型|[^\dA-Za-z]/g,"").toUpperCase();
  const display=key=>key.replace(/-(?:Gen\d|\d)$/,"").replace(/-(?:18|19|200)$/,"");
  for(const key of Object.keys(specs))signatures.set(clean(display(key)),key);
  const defaults={CRH1A:"CRH1A-200",CRH3C:"CRH3C-Gen1",CRH2C:"CRH2C-Gen1",CRH2C1:"CRH2C-Gen1",CRH2C2:"CRH2C-Gen2",CRH380AL:"CRH380AL-2",
    CRH380BL:"CRH380BL-2",CRH6A:"CRH6A-Gen2",CRH1AA:"CRH1A-A",CRH3AA:"CRH3A-A"};
  const profiles=[
    [/^CR400AF/,"af","#bc283c"],[/^CR400BF/,"bf","#cb8d1f"],[/^CR300/,"blue","#1583ba"],
    [/^CR200/,"power","#d5b453"],[/^CRH1/,"one","#245399"],[/^CRH2/,"two","#185da2"],
    [/^CRH380A/,"al","#275988"],[/^CRH380[BC]|^CRH3[ACE]/,"ice","#156193"],
    [/^CRH380D/,"one","#056994"],[/^CRH5/,"five","#286eb1"],[/^CRH6/,"city","#198e89"],
    [/^25B/,"classic","#dab342"],[/^25T/,"classic","#e1bc4f"],[/^25K/,"classic","#e3bb4f"],
    [/^25G|普速客车/,"classic","#dec151"]
  ];
  const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const stamp=t=>t==null?"":hhmm(t);
  const signature=t=>[t.codes[0],t.stops[0][0],stamp(t.stops[0][2]),t.stops.at(-1)[0],stamp(t.stops.at(-1)[1])].join("|");
  function specFor(raw,number="",cars){
    const name=clean(raw),id=Number(number.match(/(\d{4})$/)?.[1]||0);
    let key=defaults[name]||signatures.get(name);
    if(raw==="CRH2A 统型")key="CRH2A-T";
    if(raw==="CRH380A 统型")key="CRH380A-T";
    if(raw==="CRH1A 250")key="CRH1A-250";
    if(/^CR200J/.test(name)){
      // A CR200J set number identifies a batch. Long sets also have more than one configuration.
      const series=name.match(/^CR200J([123])?([ABCD])?$/);
      key=null;
      if(series){
        const rev=series[2]||"A",prefix="CR200J"+(series[1]||([1,5].includes(Math.floor(id/1000))?"3":"1"))+"-"+rev;
        if(id>=501&&id<=504&&rev==="C")key="CR200J3-C-18";
        else if([1059,1060].includes(id)&&!series[2])key="CR200J3-B";
        else if([7001,7002,8001,8002].includes(id)&&rev==="C")key="CR200J2-C-18";
        else if(id>=5002&&id<=5018&&rev==="A")key="CR200J3-A-18";
        else if(id>=6002&&id<=6021&&rev==="A")key="CR200J1-A-18";
        else if(id>=6022&&id<=6075&&rev==="C")key="CR200J1-C-18";
        else if(rev==="C"&&((id>=5019&&id<=5039)||(id>=5041&&id<=5045)||(id>=5054&&id<=5074)))key="CR200J3-C-18";
        else if(rev==="C"&&((id>=5046&&id<=5053)||(id>=5075&&id<=5079)))key="CR200J3-C-19";
        else if(cars===16&&["A","C"].includes(rev))key=prefix+"-18";
        else if(cars===17&&rev==="C")key=prefix+"-19";
        else if((id>999&&id<4000||cars===8||raw.includes("短编组"))&&!raw.includes("长编组"))key=prefix;
      }
    }
    if(!key||!specs[key])return null;
    const v=specs[key];
    const title=/^CR200J/.test(name)&&!number&&!/^CR200J[123][ABCD]$/.test(name)?raw.replace(/重联/,"").split(" ")[0]:display(key).replace(/-250$/,"");
    return {...v,name:title,key};
  }
  function make(tr,rec,dated=false){
    const raw=rec?.model||rec?.models?.[0]||"",conventional=/^25|普速客车/.test(raw);
    const modelText=raw.replace(/重联/g,"").trim();
    const units=rec?.units||[],specsUsed=[];
    let uncertain=false;
    if(conventional){
      if(rec.cars)specsUsed.push({count:rec.cars,m:26.6*rec.cars,name:raw,classic:true,pitch:26.6});
    }else if(units.length){
      for(const unit of units){
        const mt=unit.replace(/[- ]?\d{4}$/,"");
        const v=specFor(mt,unit)||specFor(raw,unit);
        if(v)specsUsed.push(v);
      }
      const distinct=new Set(units.map(clean));
      if(units.length!==specsUsed.length||units.length>2||distinct.size!==units.length||
        units.length===2&&(specsUsed.some(v=>v.count>9)||specsUsed[0].name!==specsUsed[1].name))specsUsed.length=0;
    }else if(raw){
      const poweredPair=/^CR200J.*重联/.test(raw)&&rec.cars===16;
      const v=specFor(raw,"",poweredPair?8:rec.cars);
      if(v){
        const twin=poweredPair||/重联/.test(raw)&&v.count===8&&rec.cars===16;
        if(twin)specsUsed.push(v,v);
        else if(!rec.cars||rec.cars===v.count||v.name.startsWith("CR200")&&rec.cars===v.count-(v.count>=18?2:1)){
          specsUsed.push(v);
          uncertain=v.count<=9&&(!rec.cars||rec.intercity&&raw==="CRH6A-A(2.0)");
        }
      }
    }
    const coupled=specsUsed.length===2;
    const model=specsUsed.length?[...new Set(specsUsed.map(v=>v.name))].join(" + "):modelText||"车型待核";
    const [_,shape,accent]=profiles.find(([re])=>re.test(model))||[null,"unknown","#668297"];
    const cars=[];
    let length=0;
    for(const [i,v] of specsUsed.entries()){
      const power=v.name.startsWith("CR200");
      const pitch=v.pitch>20&&v.pitch<28?v.pitch:(v.m-2*(v.head||v.m/v.count))/(v.count-2);
      let end=(v.m-pitch*(v.count-2))/2;
      if(end<18||end>33)end=v.m/v.count;
      for(let j=0;j<v.count;j++){
        const first=j===0,last=j===v.count-1;
        const len=first||last?end:(v.m-end*2)/(v.count-2);
        const cab=v.classic?0:first?-1:last?1:0;
        const drive=power&&(coupled?(i===0?first:last):first||v.count>=18&&last);
        cars.push({start:length,len,cab,inner:coupled&&(i===0&&last||i===1&&first),group:i,drive});
        length+=len;
      }
    }
    const groups=specsUsed.map(s=>s.count);
    const mode=coupled?groups.join("+")+" 辆重联"+(shape==="power"?"（含动力车）":""):!cars.length?"编组待核":
      conventional?cars.length+" 辆客车":uncertain?"单组 "+cars.length+" 辆 · 重联待核":
      shape==="power"?cars.length+" 辆含动力车":cars.length+" 辆";
    const level=!rec?"待核":dated?"当日记录":"参考";
    const tag=coupled?groups.join("+"):cars.length?(uncertain?"单组 ":"")+cars.length+"辆":"";
    return {rec,units,model,dated,known:!!rec,conventional,shape,accent,level,coupled,uncertain,
      length:Math.round(length*100)/100,cars,groups,tag,mode,specs:specsUsed,
      text:rec?model+" · "+mode+" · "+level:"车型与编组待核"};
  }
  function attach(rail){
    const day=rail.data.date,refs=window.STOCK_REFS.dates[day],records=window.STOCK_DATA.dates[day];
    for(const tr of rail.trains){
      const candidate=refs?.[tr.id];
      let rec,dated=false;
      if(candidate?.sig===signature(tr)){
        rec=records?.[tr.id];dated=!!rec;
        const city=window.STOCK_INTERCITY?.[day]?.[tr.id];
        const classic=window.STOCK_CLASSIC?.[day]?.[tr.id];
        rec=rec||(city?{...city,intercity:true}:null)||classic||candidate.ref;
      }
      byTrain.set(tr,make(tr,rec,dated));
    }
    window.StockStop?.prepare(rail,get);
  }
  const get=tr=>byTrain.get(tr)||make(tr);
  function marker(ctx,tr,light,color){
    const m=get(tr),s=m.shape;
    ctx.lineWidth=1.6;ctx.strokeStyle=light?"#fff":"#091928";ctx.fillStyle=color;
    ctx.beginPath();
    if(s==="classic"||s==="power"){
      ctx.moveTo(-8,-4);ctx.lineTo(4,-4);ctx.lineTo(8,-2);ctx.lineTo(8,2);ctx.lineTo(4,4);ctx.lineTo(-8,4);
    }else if(s==="unknown"){
      ctx.moveTo(8,0);ctx.lineTo(-6,5);ctx.lineTo(-3,0);ctx.lineTo(-6,-5);
    }else{
      const tip=s==="af"||s==="al"||s==="two"?-1:s==="bf"||s==="ice"?2:4;
      ctx.moveTo(-8,-4);ctx.lineTo(tip,-4);ctx.quadraticCurveTo(6,-4,9,0);
      ctx.quadraticCurveTo(6,4,tip,4);ctx.lineTo(-8,4);
    }
    ctx.closePath();ctx.fill();ctx.stroke();
    if(s==="unknown")return;
    ctx.fillStyle=light?"#fff":"#14283a";ctx.fillRect(1,-2,2.5,4);
    ctx.fillStyle=m.accent;ctx.fillRect(-8,-2,6,4);
    if(m.coupled){ctx.fillStyle=light?"white":"#14283a";ctx.fillRect(-6,-4,1.5,8);}
  }
  function apply(tr,rec){
    const old=get(tr),next=make(tr,rec,!!rec.observed);
    if(old.dated||!next.known||!next.dated&&old.known&&old.length&&(!next.length||old.coupled||!old.uncertain))return false;
    byTrain.set(tr,next);
    return true;
  }
  return {attach,get,make,specFor,marker,esc,signature,apply};
})();
