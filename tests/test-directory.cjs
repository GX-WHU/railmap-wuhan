"use strict";
const fs=require("node:fs"),path=require("node:path");

function testDirectory(prefix){
  const root=fs.realpathSync(path.join(__dirname,".."));
  const cache=path.join(root,".cache");
  fs.mkdirSync(cache,{recursive:true});
  if(fs.lstatSync(cache).isSymbolicLink()||fs.realpathSync(cache)!==cache||path.basename(prefix)!==prefix){
    throw Error("Invalid test cache path: "+cache);
  }
  const folder=fs.mkdtempSync(path.join(cache,prefix));
  function cleanup(){
    if(!fs.existsSync(folder))return;
    if(fs.lstatSync(folder).isSymbolicLink()||fs.realpathSync(folder)!==folder||path.dirname(folder)!==cache){
      throw Error("Unexpected test directory: "+folder);
    }
    fs.rmSync(folder,{recursive:true,force:true,maxRetries:8,retryDelay:150});
    process.removeListener("exit",cleanup);
  }
  process.once("exit",cleanup);
  return {root,folder,cleanup};
}
module.exports={testDirectory};
