// Validate the exact in-browser projection, orientation, hit testing and trip data used in each renderer.
const {withBrowser}=require("./browser.cjs");
const {pathToFileURL}=require("node:url"),path=require("node:path"),fs=require("node:fs"),assert=require("node:assert/strict");
const index=pathToFileURL(path.resolve(__dirname,"../index.html"));
const sources=JSON.parse(fs.readFileSync(path.resolve(__dirname,"../sources/轨道来源.json"),"utf8")).edges;
const ends=Object.fromEntries(Object.entries(sources).map(([i,{osm_ways:ids}])=>[i,[ids[0],ids.at(-1)]]));

function readAudit(file){
  const [header,...rows]=fs.readFileSync(path.resolve(__dirname,"..",file),"utf8").trim().split(/\r?\n/);
  const keys=header.split(",");
  const nodeCol=keys.indexOf("复核后节点")<0?keys.indexOf("图内节点"):keys.indexOf("复核后节点");
  const callCol=keys.indexOf("市内计划停站")<0?keys.indexOf("市内停站"):keys.indexOf("市内计划停站");
  const edgeCol=keys.indexOf("地理线段索引");
  assert.ok(rows.length&&Math.min(nodeCol,callCol,edgeCol)>=0,file);
  const trips={},totals={trains:rows.length,nodes:0,legs:0,joins:0,calls:0};
  for(const row of rows){
    const cols=row.split(","),id=cols[0];
    assert.equal(cols.length,keys.length,id);
    assert.ok(id&&!Object.hasOwn(trips,id),id+" duplicate audit ID");
    const nodes=cols[nodeCol].split(" → "),edges=cols[edgeCol].split(" ");
    const calls=cols[callCol]?cols[callCol].split(" → "):[];
    assert.equal(nodes.length,edges.length+1,id+" audit node count");
    trips[id]={nodes,edges,calls};
    totals.nodes+=nodes.length;totals.legs+=edges.length;
    totals.joins+=edges.length-1;totals.calls+=calls.length;
  }
  return {trips,totals};
}

// Read the actual incoming and outgoing ways at each station. At Hankou the
// line name and way ID change at the station centre on both tracks.
const trackChecks={
  "汉西 汉口 后湖":[1576452459,1576452460],"后湖 汉口 汉西":[1576452461,1576452462],
  "汉口 后湖 金银潭":[1433151952,1433151952],"金银潭 后湖 汉口":[1433151951,1433151951],
  "横店东 武汉 咸宁北向":[470026106,470026106],"咸宁北向 武汉 横店东":[1003990679,1003990679],
  "武昌 武汉东 何刘":[862900620,862900620],"何刘 武汉东 武昌":[470549238,470549238],
  "盘龙城 天河机场 天河街":[401250385,401250385],"天河街 天河机场 盘龙城":[876584665,876584665],
  "普安 纸坊东 乌龙泉南":[753453189,753453189],"乌龙泉南 纸坊东 普安":[753453188,753453188]
};

(async()=>{
  const errors=[];
  await withBrowser({channel:process.argv[2]||"chrome",headless:true},async browser=>{
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(r.url().startsWith("http"))errors.push(r.url());});
    function render({day,trips,ends,trackChecks}){
      const db=new Railway(window.RAIL);
      const geometry=makeGeography(window.GEO,db);
      const div=document.createElement("div");
      div.style="position:fixed;left:-1500px;top:0";document.body.appendChild(div);
      const opts={types:new Set(TYPES.map(t=>t.key)),through:true,names:true,minor:true,labels:true};
      const basic=new Scene(div,db,opts);
      const globe=Object.create(GeoScene.prototype);
      globe.nodes=geometry.nodes;globe.geo=true;globe.opts=opts;
      const output=document.createElement("canvas");output.width=490;output.height=260;
      for(const view of [globe,basic]){
        view.ctx=output.getContext("2d");view.w=490;view.h=260;
        view.k=3;view.scale=3;view.block=[];view.stationBoxes=[];
      }
      const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
      const check=(v,msg)=>{if(!v)throw Error(msg);};
      function matchPoint(view,p,tr){
        const [x,y]=view.pos(p);
        view.left=242-x*view.k;view.top=125-y*view.k;
        view.draw([p],tr,false);
        const h=view.hits.find(h=>h.p?.tr===tr||h.group?.some(s=>s.tr===tr));
        check(h,tr.id+" no hit box");
        const [a,b,c,d]=h.box,hit=view.hit((a+c)/2,(b+d)/2);
        check(hit.p?.tr===tr||hit.group?.[0].tr===tr,tr.id+" incorrect hit");
        if(view.geo&&!p.s.at)check(dist([(a+c)/2,(b+d)/2],[242,125])<.001,tr.id+" train offset");
      }
      check(db.data.date===day,"wrong edition "+day);
      const alternatives=geometry.edges.filter(e=>e.data.passFrom);
      check(alternatives.length>0,"missing direction-specific geometry");
      for(const {i,data:e} of alternatives){
        check([e.a,e.b].includes(e.passFrom)&&e.passAt.length,"invalid passage rule "+i);
        const pair=alternatives.filter(other=>other.data.a===e.a&&other.data.b===e.b);
        const other=pair.find(other=>other.data.passFrom!==e.passFrom);
        check(pair.length===2&&other&&other.data.passAt.join()===e.passAt.join(),"unpaired direction "+i);
        check(ends[i][0]!==ends[other.i][0]&&ends[i][1]!==ends[other.i][1],"shared track in both directions "+i);
      }
      let nodes=0,legs=0,joins=0,calls=0,samples=0,painted=0,maxError=0;
      const used=new Set(),checked=new Set(),seen=new Set();
      const tracks=Object.fromEntries(db.stations.map(name=>[name,[]]));
      for(const tr of db.trains){
        const expected=trips[tr.id];
        check(expected&&!seen.has(tr.id),tr.id+" missing or repeated journey");
        seen.add(tr.id);
        const segments=tr.sections.filter(s=>!s.at);
        const names=tr.paths.flat().map(p=>p[0]);
        nodes+=names.length;
        check(names.join()===expected.nodes.join(),tr.id+" nodes differ from audit");
        check(tr.calls.map(c=>c.name).join()===expected.calls.join(),tr.id+" calls differ from audit");
        check(segments.map(s=>s.edge.i).join()===expected.edges.join(),tr.id+" line choice differs from audit");
        const full=tr.paths.flatMap(p=>p.slice(0,-1));
        check(full.length===segments.length,tr.id+" skipped segment");
        for(let n=0;n<segments.length;n++){
          const s=segments[n],edge=s.edge;
          used.add(edge.i);legs++;
          check(s.n===full[n][0]&&s.dest===names[n+1]&&s.b>s.a,tr.id+" wrong node order");
          if(edge.data.passFrom){
            check(s.n===edge.data.passFrom&&edge.data.passAt.some(name=>s.passed.has(name)),
              tr.id+" wrong through direction "+s.n+" → "+s.dest);
          }
          const key=s.n+s.dest,diagram=basic.edges[key].pts;
          check(dist(diagram[0],NODES[s.n])<.03&&dist(diagram.at(-1),NODES[s.dest])<.03,tr.id+" diagram endpoint");
          const vertices=s.reverse?[...edge.pts].reverse():edge.pts;
          if(n){
            const prev=segments[n-1];
            const route=[prev.n,s.n,s.dest].join(" ");
            if(tracks[s.n]&&prev.b===s.a&&!tr.calls.some(c=>c.name===s.n&&(c.a??c.b)===s.a)){
              const incoming=ends[prev.edge.i][prev.reverse?0:1],outgoing=ends[edge.i][s.reverse?1:0];
              check(s.passed.has(s.n),tr.id+" missed passage "+route);
              if(s.n!=="汉口")check(incoming===outgoing,tr.id+" changes track at "+route);
              if(trackChecks[route]){
                check([incoming,outgoing].join()===trackChecks[route].join(),tr.id+" wrong tracks "+route);
                checked.add(route);
              }
              if(!tracks[s.n].includes(incoming))tracks[s.n].push(incoming);
            }
            const last=prev.reverse?prev.edge.pts[0]:prev.edge.pts.at(-1);
            check(dist(last,vertices[0])<1e-6,tr.id+" disconnected geometry");joins++;
          }
          for(const part of [.01,.25,.5,.75,.99]){
            const t=s.a+part*(s.b-s.a),p=db.locate(tr,t);
            check(p?.s===s,tr.id+" locator skipped active leg");
            const [x,y,heading]=globe.pos(p);
            let remain=edge.length*p.f,err=Infinity;
            for(let k=1;k<vertices.length;k++){
              const [x0,y0]=vertices[k-1],[x1,y1]=vertices[k],len=dist(vertices[k],vertices[k-1]);
              if(remain>len+1e-7){remain-=len;continue;}
              const dot=(x1-x0)*Math.cos(heading)+(y1-y0)*Math.sin(heading);
              err=dist([x,y],[x0+(x1-x0)*remain/len,y0+(y1-y0)*remain/len])*200;
              check(dot/len>.96,tr.id+" backwards arrow "+key);break;
            }
            check(err<.1,tr.id+" projected distance error "+err);
            maxError=Math.max(maxError,err);samples++;
            if(part===.5){
              for(const v of [basic,globe]){matchPoint(v,p,tr);painted++;}
            }
          }
        }
        for(let a of tr.calls){
          let t=Math.max(0,a.a??a.b);
          const p=db.locate(tr,t);
          check(p&&dist(globe.pos(p),geometry.nodes[a.name])<1e-6,tr.id+" wrong station "+a.name);
          check(dist(basic.pos(p),NODES[a.name])<.03,tr.id+" wrong schematic station");
          matchPoint(globe,p,tr);matchPoint(basic,p,tr);painted+=2;calls++;
        }
      }
      div.remove();
      return {trains:db.trains.length,nodes,legs,joins,calls,samples,painted,shapesUsed:used.size,maxError,tracks,checked:[...checked]};
    }
    const coverage=new Set(),stationTracks=new Map();
    for(const day of ["2026-11-22","2026-12-25","2027-01-01"]){
      const dir=day==="2027-01-01"?"docs":"data/"+day;
      const {trips,totals}=readAudit(dir+"/逐车线路复核.csv");
      await page.goto(index.href+"?date="+day);
      await page.locator("#moving").waitFor({state:"visible"});
      await page.locator("#scrub").evaluate(el=>{el.value=40800;el.dispatchEvent(new Event("input"));});
      const {checked,tracks,...result}=await page.evaluate(render,{day,trips,ends,trackChecks});
      for(const route of checked)coverage.add(route);
      for(const [station,ids] of Object.entries(tracks)){
        if(!stationTracks.has(station))stationTracks.set(station,new Set());
        for(const id of ids)stationTracks.get(station).add(id);
      }
      for(const [key,count] of Object.entries(totals))assert.equal(result[key],count,day+" "+key);
      console.log("map renderer",day,result);
    }
    assert.deepEqual([...coverage].sort(),Object.keys(trackChecks).sort(),"missing passage directions");
    for(const [station,ids] of stationTracks)assert.ok(ids.size>=2,station+" missing second through track");
    const click=s=>page.locator(s).first().click();
    const search=async q=>{await page.fill("#search",q);await page.keyboard.press("Enter");await page.waitForTimeout(100);};
    await search("K5278");await click("#showRoute");
    assert.match(await page.textContent("#routeList"),/武孝城际线/);
    await click("#routeList .segment");assert(await page.isVisible("#geographic"));
    await click("#diagram");assert(await page.isVisible("#scene"));
    await page.reload();assert(await page.isVisible("#scene"));
    await click("#real");await page.reload();assert(await page.isVisible("#geographic"));
    await search("Z230");await click("#showRoute");assert.match(await page.textContent("#routeList"),/汉丹线/);
    await click("#closeDialog");await search("C1402");await click("#showRoute");
    assert.match(await page.textContent("#routeList"),/南湖北疏解线/);
    await click("#closeDialog");await click("#return");await click("#network");await click("#reset");
    await click("#layers");await click("[data-opt=roads]");await click("[data-opt=places]");await click("#layers");
    assert.deepEqual(errors,[]);console.log("PASS map interactions");
  });
})().catch(e=>{console.error(e);process.exitCode=1;});
