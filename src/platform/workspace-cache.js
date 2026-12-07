/* Disposable, account-scoped read cache. The durable write outbox has a separate
 * owner and is never trimmed here. A cache hit still requires an authenticated
 * session and a matching server revision before core can publish it. */
(function(global){
  'use strict';
  var NAME='retrade-workspace-cache',STORE='snapshots',KEY='current';
  var MAX_BYTES=4*1024*1024,MAX_AGE=24*60*60*1000,FORMAT=1;
  var epoch=0,connection=null,opening=null;
  var state={bytes:0,status:'empty',maxBytes:MAX_BYTES,maxAgeMs:MAX_AGE};
  function key(identity){return identity&&identity.user&&identity.project&&identity.schema?
    [identity.project,identity.user,identity.schema].join('|'):'';}
  function open(){
    if(connection)return Promise.resolve(connection);
    if(opening)return opening;
    try{if(!global.indexedDB)return Promise.resolve(null);}catch(_){return Promise.resolve(null);}
    opening=new Promise(function(resolve){
      var done=false,request,timer=setTimeout(function(){finish(null);},800);
      function finish(db){if(done){if(db)db.close();return;}done=true;clearTimeout(timer);connection=db;resolve(db);}
      try{
        request=global.indexedDB.open(NAME,1);
        request.onupgradeneeded=function(){if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE);};
        request.onsuccess=function(){var db=request.result;db.onversionchange=function(){db.close();connection=null;};finish(db);};
        request.onerror=request.onblocked=function(){finish(null);};
      }catch(_){finish(null);}
    }).finally(function(){opening=null;});
    return opening;
  }
  async function transaction(mode,operation){
    var db=await open();if(!db)return null;
    return new Promise(function(resolve){
      var result=null,tx,settled=false,timer=setTimeout(function(){try{if(tx)tx.abort();}catch(_){}finish(null);},800);
      function finish(value){if(settled)return;settled=true;clearTimeout(timer);resolve(value);}
      try{
        tx=db.transaction(STORE,mode);
        var request=operation(tx.objectStore(STORE));
        if(request)request.onsuccess=function(){result=request.result;};
        tx.oncomplete=function(){finish(result===undefined?true:result);};
        tx.onerror=tx.onabort=function(){finish(null);};
      }catch(_){finish(null);}
    });
  }
  function validRows(collections,user){
    return Array.isArray(collections)&&collections.length===12&&collections.every(function(result){
      return result&&!result.error&&Array.isArray(result.data)&&result.data.every(function(row){
        return row&&row.id!=null&&row.user_id===user;
      });
    });
  }
  function safeJSON(rows,sanitize){
    var unsafe=false;
    var json=JSON.stringify(rows,function(name,value){
      if(typeof value!=='string')return value;
      var image=name==='photo'&&/^(data:|blob:|https?:)/i.test(value);
      if(image&&sanitize){
        // History snapshots can include a disposable presentation URL. Keep
        // their durable image path and every financial field, but do not store
        // that URL again. Legacy images without a path require a normal read.
        var path=this&&(this.photoPath||this.photo_path);
        if(typeof path==='string'&&path.length>0&&!/^(data:|blob:|https?:)/i.test(path))return null;
      }
      if(image||/data:image\/|\/storage\/v1\/object\/sign\//i.test(value))unsafe=true;
      return value;
    });
    return unsafe?null:json;
  }
  async function clear(){
    ++epoch;state.bytes=0;state.status='empty';
    await transaction('readwrite',function(store){return store.clear();});
  }
  async function read(identity,revision){
    var owner=key(identity),ticket=epoch;
    if(!owner||!Number.isSafeInteger(revision)||revision<0)return null;
    var saved=await transaction('readonly',function(store){return store.get(KEY);});
    if(ticket!==epoch||!saved)return null;
    var age=Date.now()-saved.savedAt;
    if(saved.owner!==owner||saved.format!==FORMAT||saved.revision!==revision||
       !Number.isFinite(age)||age<0||age>MAX_AGE||!Number.isFinite(saved.bytes)||saved.bytes<0||saved.bytes>MAX_BYTES||typeof saved.json!=='string'||
       new Blob([saved.json]).size!==saved.bytes){
      await clear();return null;
    }
    try{
      var rows=JSON.parse(saved.json);
      if(!validRows(rows,identity.user)||safeJSON(rows)===null){await clear();return null;}
      state.bytes=saved.bytes;state.status='hit';return rows;
    }catch(_){await clear();return null;}
  }
  async function write(identity,revision,collections,stillCurrent){
    var owner=key(identity),ticket=epoch;
    if(!owner||!Number.isSafeInteger(revision)||revision<0||!validRows(collections,identity.user))return false;
    try{
      // Photo binaries and signed image URLs are not part of this cache.
      var json=safeJSON(collections,true);if(json===null)return false;
      var bytes=new Blob([json]).size;
      if(bytes>MAX_BYTES){await clear();state.status='over-budget';return false;}
      var saved={format:FORMAT,owner:owner,revision:revision,savedAt:Date.now(),bytes:bytes,json:json};
      var result=await transaction('readwrite',function(store){
        if(ticket!==epoch||(stillCurrent&&!stillCurrent()))return null;
        return store.put(saved,KEY);
      });
      if(ticket!==epoch||(stillCurrent&&!stillCurrent()))return false;
      state.bytes=result===null?0:bytes;state.status=result===null?'unavailable':'saved';return result!==null;
    }catch(_){state.status='unavailable';return false;}
  }
  global.RT_WORKSPACE_CACHE={read:read,write:write,clear:clear,diagnostics:function(){return Object.assign({},state);}};
})(globalThis);
