"use strict";
// node tests/stock-stops.cjs chrome
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),{pathToFileURL}=require("node:url");
const {withBrowser}=require(fs.existsSync(path.join(__dirname,"with-browser.cjs"))?"./with-browser.cjs":"./browser.cjs");
const date="2026-11-22";
const url=pathToFileURL(path.resolve(__dirname,"../index.html")).href+"?date="+date+"&play=0";

withBrowser({channel:process.argv[2]||"chrome",headless:true},async browser=>{
  const p=await browser.newPage({viewport:{width:1366,height:884},offline:true});
  p.setDefaultTimeout(7500);
  const errors=[];
  p.on("pageerror",e=>errors.push(e.stack));
  p.on("console",m=>{if(m.type()==="error")errors.push(m.text());});
  p.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
  const stations=new Set();
  const report=[["回放日期","记录编号","车次","站序","车站","图示台号","到达","出发","车型","车组依据","编组","列车图长米","台长参考米","台长依据","停靠方向","停车方式","标位距图左米","图左余量米","图右余量米","超出米","核查提示","停车区域","范围估算依据"]];
  for(const day of ["2026-11-22","2026-12-25","2026-12-27","2027-01-01"]){
    const local=day==="2026-12-27";
    await p.goto(url.replace(date,local?date:day));
    await p.locator("#failure").waitFor({state:"hidden"});
    const packet=local?JSON.parse(fs.readFileSync(path.resolve(__dirname,"../open-data",day,"replay.json"),"utf8")):null;
    const result=await p.evaluate(({day,packet})=>{
      const wh=STOCK_DATA.region==="wuhan";
      const rail=new Railway(packet?.rail||{...window.RAIL,trains:window.RAIL.trains.map(t=>({...t}))});
      if(rail.data.date!==day)throw Error("wrong date "+day);
      Stock.attach(rail);
      const plan=wh?new PlatformPlan(rail,PLATFORM_LAYOUTS,packet?.platforms||PLATFORM_DATA):
        new PlatformPlan(rail,packet?.platforms||PLATFORMS);
      if(!wh)makeGeography(window.GEO,rail,window.LAND);
      const counts={day,total:plan.records.length,placed:0,shared:0,balanced:0,center:0,overrun:0,range:0,unassigned:0,turn:0};
      const examples={},issues={},rows=[];
      const epsilon=1e-6;
      for(const c of plan.records){
        const m=Stock.get(c.tr),s=StockStop.forCall(c,m);
        const base=[day,c.tr.id,c.tr.name,c.k+1,c.name,c.face||"",hhmm(c.a),hhmm(c.b),m.model,m.level,m.mode];
        if(!s||!s.zone||!(s.lengthM>0)||!Number.isFinite(s.lengthM)||s.center<0||s.center>1)
          throw Error(c.key+" no placement");
        if(!c.face)counts.unassigned++;
        if(s.rough){
          if(!s.reason||s.method!=="range"||s.boardM!=null||s.span>1||s.leftM<-.001||s.rightM<-.001||
            m.length||m.cars.length||m.coupled)throw Error(c.key+" invalid estimate");
        }else if(m.length!==s.lengthM)throw Error(c.key+" incorrect train length");
        const realFace=/^\d+$/.test(String(c.face));
        const warnings=[];
        if(s.rough)warnings.push("仅估算范围，车长待核");
        if(!realFace)warnings.push("未分配实际台号");
        else if(c.level==="model")warnings.push("台号推定");
        if(s.overhang>.001)warnings.push("图示车体超出台面");
        if(m.uncertain)warnings.push("重联待核");
        const approx=v=>v==null?"":Number(v.toFixed(1));
        const distances = s.rough ? ["","","",""] : [approx(s.boardM),approx(s.leftM),approx(s.rightM),approx(s.overhang)];
        rows.push([...base,m.length||"",s.platformM,s.basis,s.direction>0?"向右":"向左",s.label,
          ...distances,warnings.join("、"),s.zone,s.reason||""]);
        counts.placed++;counts[s.method]=(counts[s.method]||0)+1;
        const {arrive,depart}=yardDirections(c);
        if(arrive!==depart)counts.turn++;
        if(s.direction!==(c.a==null?depart:arrive)||StockStop.forCall(c,m)!==s||
          !Number.isFinite(s.center)||Math.abs(s.leftM+s.rightM+s.lengthM-s.platformM)>epsilon||
          Math.abs(s.headM-s.tailM-s.direction*s.lengthM)>epsilon||
          Math.abs(s.center*s.platformM-(s.headM+s.tailM)/2)>epsilon)throw Error(c.key+" bad footprint");
        if(s.method==="shared"&&(s.overhang>epsilon||m.conventional||![8,16].includes(m.cars.length)||
          Math.abs(s.headM-s.direction*s.cabM-s.boardM)>epsilon))throw Error(c.key+" bad stop marker");
        if(s.overhang>epsilon){
          if(s.method!=="overrun"&&s.method!=="board")throw Error(c.key+" unmarked overhang");
          const label=c.name+" "+m.model+" "+m.length+"/"+s.platformM;
          issues[label]=(issues[label]||0)+1;
        }
        const n=m.coupled?m.groups.join("+"):m.cars.length;
        if(!examples[n]&&["shared","balanced"].includes(s.method))examples[n]=c.code+" "+c.name+" "+c.face+" "+s.direction;
      }
      return {stations:Object.keys(plan.stations).filter(name=>plan.stations[name].calls.length),examples,counts,issues,rows};
    },{day,packet});
    for(const s of result.stations)stations.add(s);
    assert.equal(result.rows.length,result.counts.total);
    assert.equal(result.counts.placed,result.counts.total);
    report.push(...result.rows);
    console.log(JSON.stringify(result.counts));
  }
  assert.deepEqual(errors,[]);
  if(process.argv.includes("--export")){
    const field=v=>{
      let s=String(v);
      if(typeof v==="string"&&/^[=@+-]/.test(s))s="'"+s;
      return '"'+s.replace(/"/g,'""')+'"';
    };
    for(const r of report)assert.equal(r.length,report[0].length);
    fs.writeFileSync(path.resolve(__dirname,"../docs/停车位置核对.csv"),"\ufeff"+report.map(r=>r.map(field).join(",")).join("\r\n")+"\r\n");
  }
  console.log("PASS",stations.size,"active stations",report.length-1,"calls");
}).catch(e=>{console.error(e);process.exitCode=1;});
