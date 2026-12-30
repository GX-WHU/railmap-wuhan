"use strict";
// Test the launcher in a disposable project copy. The real launch never opens a debug port.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {spawn}=require("node:child_process");
const {setTimeout:pause}=require("node:timers/promises");
const browser=process.argv[2]||"Chrome";
assert(["Chrome","Edge"].includes(browser));
const windowTest=process.argv.includes("--window");
const {root,folder,cleanup}=require("./test-directory.cjs").testDirectory("launch-测试 ");
const base=path.join(folder,".railmap-local",browser);
const profile=path.join(base,"profile");
const session=path.join(folder,".cache","runtime",browser,"session");
const script=path.join(folder,"tools","start_replay.ps1");
const marker=path.join(session,".railmap-session");
const portFile=path.join(profile,"DevToolsActivePort");
for(const key of ["TEMP","TMP","TMPDIR"])process.env[key]=folder;
const {chromium}=require("playwright");

async function start(run){
  if(fs.existsSync(portFile))fs.unlinkSync(portFile);
  const proc=spawn("powershell.exe",["-NoProfile","-ExecutionPolicy","RemoteSigned","-File",script,"-Browser",browser],
    {windowsHide:true,cwd:folder});
  let log="";
  for(const stream of [proc.stdout,proc.stderr])stream.on("data",m=>log+=m);
  const stopped=new Promise((resolve,reject)=>{
    proc.once("error",reject);
    proc.once("exit",resolve);
  });
  if(!run){
    assert.notEqual(await stopped,0,"unmarked session was accepted");
    return;
  }
  for(let i=0;i<200&&proc.exitCode===null&&!fs.existsSync(portFile);i++)await pause(100);
  assert(fs.existsSync(portFile),log);
  const [port,endpoint]=fs.readFileSync(portFile,"utf8").trim().split(/\r?\n/);
  const app=await chromium.connectOverCDP("ws://127.0.0.1:"+port+endpoint);
  try{
    assert(fs.existsSync(marker));
    assert(fs.existsSync(path.join(session,"TEMP")));
    assert(!fs.existsSync(path.join(base,"session")));
    const context=app.contexts()[0];
    const page=context.pages()[0]||await context.waitForEvent("page");
    page.setDefaultTimeout(8000);
    await page.waitForSelector("#scheduleDate option",{state:"attached"});
    assert.equal(await page.inputValue("#scheduleDate"),"2027-01-01");
    await run(page);
    if(windowTest){
      await page.close();
      for(let i=0;i<100&&proc.exitCode===null;i++)await pause(100);
      assert.equal(proc.exitCode,0,"closing the last window should stop the launcher");
    }
  }finally{
    if(app.isConnected()){
      const conn=await app.newBrowserCDPSession();
      await conn.send("Browser.close").catch(()=>{});
      await app.close();
    }
    assert.equal(await stopped,0,log);
    assert(!fs.existsSync(session),"session directory left after exit");
    const prefs=JSON.parse(fs.readFileSync(path.join(profile,"Default","Preferences"),"utf8"));
    assert.equal(prefs.download.default_directory,path.join(folder,"导出"));
  }
}
(async()=>{
  fs.mkdirSync(path.dirname(script));
  const original=fs.readFileSync(path.join(root,"tools","start_replay.ps1"),"utf8");
  const launch='$flags+="--app=$url"';
  assert(original.includes(launch));
  const mode=windowTest?'"--window-position=-32000,-32000","--window-size=1200,850"':'"--headless"';
  const probe=original.replace(launch,'$flags+=@('+mode+',"--remote-debugging-address=127.0.0.1","--remote-debugging-port=0","--app=$url")')
      .replace('$start.UseShellExecute=$false',"$start.UseShellExecute=$false\r\n            $start.WindowStyle='Hidden'")
      .replace(/\$popup=New-Object -ComObject WScript\.Shell[\s\S]*$/,"throw\r\n}");
  fs.writeFileSync(script,probe);
  fs.cpSync(path.join(root,"web"),path.join(folder,"web"),{recursive:true});
  fs.copyFileSync(path.join(root,"index.html"),path.join(folder,"index.html"));
  await start(async page=>{
    await page.click("#dataButton");
    await page.setInputFiles("#importFile",path.join(root,"open-data","2026-12-27","replay.json"));
    await page.waitForSelector("#feedResult.success");
    assert.equal(await page.locator("#scheduleDate option").count(),4);
  });
  fs.mkdirSync(session);
  const unmarked=path.join(session,"other.txt");
  fs.writeFileSync(unmarked,"private");
  await start(null);
  assert.equal(fs.readFileSync(unmarked,"utf8"),"private");
  fs.writeFileSync(marker,"railmap-1");
  await start(async page=>{
    assert(!fs.existsSync(unmarked));
    await page.selectOption("#scheduleDate","2026-12-27@local");
    await page.waitForSelector('#scheduleDate option:checked[value="2026-12-27@local"]',{state:"attached"});
    assert.equal(await page.evaluate(()=>window.RAIL.date),"2026-12-27");
  });
  console.log(browser,windowTest?"last window closed":"headless","PASS: offline rendering, saved date across restart, cleanup and recovery, unmarked folder preserved");
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(cleanup);
