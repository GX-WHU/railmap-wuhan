"use strict";
const fs=require("node:fs"),path=require("node:path");

// Playwright creates its profile and artifacts in Node's temp directory before
// Chromium starts. Redirect both processes for the lifetime of this test only.
async function withBrowser(options,run){
  const {folder,cleanup}=require("./test-directory.cjs").testDirectory("browser-");
  const previous=new Map(["TMP","TEMP","TMPDIR"].map(k=>[k,process.env[k]]));
  try{
    for(const key of previous.keys())process.env[key]=folder;
    const {chromium}=require("playwright");
    const dir=name=>{
      const dest=path.join(folder,name);
      fs.mkdirSync(dest);
      return dest;
    };
    const env={...process.env,APPDATA:dir("appdata"),
      LOCALAPPDATA:dir("local"),XDG_CACHE_HOME:dir("cache"),XDG_CONFIG_HOME:dir("config")};
    const browser=await chromium.launch({...options,env,downloadsPath:dir("downloads"),tracesDir:dir("traces"),
      args:["--disable-crash-reporter","--disk-cache-dir="+dir("disk-cache"),
            "--crash-dumps-dir="+dir("dumps"),...(options.args||[])]});
    try{return await run(browser);}
    finally{await browser.close();}
  }finally{
    for(const [key,value] of previous){
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
    cleanup();
  }
}
module.exports={withBrowser};
