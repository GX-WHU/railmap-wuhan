"use strict";
// One database per copy of the offline project, independent of ?date and #platforms.
const LocalReplays=(()=>{
  const name="wuhan-rail-v1:"+new URL(".",location.href).pathname;
  const day=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  // A read-only visit should not create an empty replay database.
  async function readExisting(query,empty){
    if(typeof indexedDB.databases==="function"){
      const names=await indexedDB.databases().catch(()=>null);
      if(names&&!names.some(db=>db.name===name))return empty;
    }
    return query();
  }
  const open=()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open(name,1);
    request.onupgradeneeded=()=>{
      for(const key of ["index","replays","settings"])request.result.createObjectStore(key);
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(Error("本地库正被其他页面使用，请关闭同一系统的其他标签页后重试。"));
  });
  async function transaction(names,mode,fn,signal){
    const db=await open();
    try{
      signal?.throwIfAborted();
      return await new Promise((resolve,reject)=>{
        const tx=db.transaction(names,mode);
        const cancel=()=>{try{tx.abort();}catch{}};
        signal?.addEventListener("abort",cancel,{once:true});
        const done=()=>signal?.removeEventListener("abort",cancel);
        let req;
        tx.oncomplete=()=>{done();resolve(req?.result);};
        tx.onabort=()=>{done();reject(signal?.reason||tx.error||Error("本地写入已取消"));};
        try{req=fn(k=>tx.objectStore(k));}catch(e){cancel();reject(e);}
      });
    }finally{db.close();}
  }
  const get=(set,key)=>transaction([set],"readonly",s=>s(set).get(key));
  const stores=["index","replays"];
  const current=date=>transaction(stores,"readonly",s=>{
    const info=s("index").get(date),packet=s("replays").get(date);
    return {get result(){return {info:info.result,packet:packet.result};}};
  });
  // Existing indexes have only an update timestamp. New writes get their own
  // identity even when two windows import the same backup in one millisecond.
  function matches(info,expected){
    if(expected===null)return info===undefined;
    if(typeof expected==="string")return info?.updated===expected;
    return !!(info&&expected&&info.date===expected.date&&info.updated===expected.updated&&
      info.revision===expected.revision);
  }
  function save(packet,signal,expected){
    const {rail,updated}=packet,{date,through}=rail;
    const trips=rail.trains.length-through;
    const info={date,trips,through,updated,revision:crypto.randomUUID(),
      calls:Object.values(rail.counts).reduce((a,b)=>a+(b||0),0)};
    let changed=false;
    return transaction(stores,"readwrite",s=>{
      const read=s("index").get(date);
      read.onsuccess=()=>{
        if(expected!==undefined&&!matches(read.result,expected)){
          changed=true;return;
        }
        s("replays").put(packet,date);
        s("index").put(info,date);
      };
    },signal).then(()=>{
      if(changed)throw Error("本地版本已有变化，请重新核对后更新。");
    });
  }
  async function remove(expected,signal){
    const date=expected?.date;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error("请选择要删除的本地更新版。");
    let changed=false;
    await transaction(stores,"readwrite",s=>{
      const read=s("index").get(date);
      read.onsuccess=()=>{
        if(!matches(read.result,expected)){changed=true;return;}
        s("replays").delete(date);
        s("index").delete(date);
      };
    },signal);
    if(changed)throw Error("该日期的本地版本已有变化，未删除。请重新核对。");
  }
  return {
    day,save,current,remove,
    freight:()=>readExisting(()=>get("settings","freight")),
    async putFreight(packet,revision){
      let mismatch=false;
      await transaction(["settings"],"readwrite",s=>{
        const table=s("settings"),old=table.get("freight");
        old.onsuccess=()=>{
          if((old.result?.revision??null)!==revision){mismatch=true;return;}
          if(packet)table.put(packet,"freight");else table.delete("freight");
        };
      });
      if(mismatch)throw Error("货运补录已在其他窗口更新，请刷新后重试。");
    },
    list:()=>readExisting(()=>transaction(["index"],"readonly",s=>s("index").getAll()),[]),
    load:date=>get("replays",date),
    directory:()=>readExisting(()=>get("settings","directory")),
    setDirectory:handle=>transaction(["settings"],"readwrite",s=>
      handle?s("settings").put(handle,"directory"):s("settings").delete("directory"))
  };
})();
