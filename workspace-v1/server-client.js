/* One same-origin queue per workspace document, shared by the task frame. */
(() => {
  'use strict';
  const root=window, boot=root.NavigatorServerBoot, loc=root.location;
  const params=new URLSearchParams(loc.search);
  const demo=params.get('mode')==='demo'||params.get('demo')==='1'||/^#demo(?:-|$)/.test(loc.hash);
  const keys=new Set(['tasks','notes','links','settings','reports','preferences','link-clicks']);
  const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
  const clone=value=>structuredClone(value);
  const stateOf=value=>{
    const s=value?.state??value;
    return s?.version===1&&Number.isSafeInteger(s.revision)&&s.revision>=0&&object(s.data)?s:null;
  };
  const api='/__navigator/state', event='navigator-store-status';
  const prefix='navigator.workspace.journal.v1:', journalId=root.crypto?.randomUUID?.()??`${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const identity=boot?.installationId??boot?.serverId??boot?.state?.installationId??null;
  const serverId=typeof identity==='string'&&identity?identity:null;
  let sessionToken=boot?.token;
  const active=!demo&&/^https?:$/.test(loc.protocol)&&!!stateOf(boot)&&typeof boot.token==='string'&&!!boot.token;
  let ack=active?clone(stateOf(boot)):null, seedData={}, queue={}, drafts={};
  let running=null,timer=null,attempt=0,offline=active&&root.navigator?.onLine===false,conflict=false,error=null,migrating=false,migrationCommit=false;
  let inFlight=null;
  let serial=0,stored=0,usesIDB=false,journalMode=null,recovered=[],recoveryReadFailed=false;
  const pristine=s=>s?.revision===0&&!Object.keys(s.data).length;
  const pending=()=>Object.keys(queue).length;
  const localDrafts=()=>Object.keys(drafts).length+recovered.reduce((n,row)=>n+Object.keys(row.drafts).length,0);
  const safe=()=>stored===serial;
  const status=()=>({pending:pending(),queuedKeys:Object.keys(queue).filter(key=>!inFlight||inFlight[key]!==queue[key]),writingKeys:Object.keys(inFlight??{}),offline,conflict,error,localDrafts:localDrafts(),drafts:localDrafts(),
    recovered:recovered.length,recoveryReadFailed,journal:journalMode,atRisk:!safe()&&!!(pending()||Object.keys(drafts).length),revision:ack?.revision??null});
  function emit(){
    const detail=status();
    document.dispatchEvent(new CustomEvent(event,{detail,bubbles:true}));
  }
  const snapshot=()=>ack&&clone({...ack,data:{...seedData,...ack.data,...queue}});
  const get=key=>clone(Object.hasOwn(queue,key)?queue[key]:Object.hasOwn(ack?.data??{},key)?ack.data[key]:seedData[key]);
  const empty=row=>!Object.keys(row.changes).length&&!Object.keys(row.drafts).length;
  let database;
  function openDB(){
    return database??=new Promise((resolve,reject)=>{
      if(!root.indexedDB){resolve(null);return;}
      const req=root.indexedDB.open('navigator-workspace-journal-v1',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('entries',{keyPath:'id'});
      req.onsuccess=()=>{
        const db=req.result;
        db.onversionchange=()=>db.close();resolve(db);
      };
      req.onerror=req.onblocked=()=>reject(req.error??Error('Журнал недоступен.'));
    });
  }
  async function journalOp(mode,act){
    const db=await openDB();if(!db)return null;
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('entries',mode),req=act(tx.objectStore('entries'));
      tx.oncomplete=()=>resolve(req.result);tx.onabort=tx.onerror=()=>reject(tx.error??Error('Журнал недоступен.'));
    });
  }
  function journal(){
    const row={id:journalId,serial:++serial,serverId,revision:ack.revision,updatedAt:new Date().toISOString(),changes:{...queue},drafts:{...drafts}};
    const cleared=empty(row), key=prefix+journalId;
    try {
      if(cleared&&!usesIDB)root.localStorage.removeItem(key);
      else root.localStorage.setItem(key,JSON.stringify(row));
      stored=row.serial;journalMode=cleared?null:'localStorage';
    }catch{}
    if(safe()&&!usesIDB||!root.indexedDB)return;
    usesIDB=true;
    // Every later revision (including deletion) must supersede any earlier IDB write.
    journalOp('readwrite',s=>cleared?s.delete(journalId):s.put(row)).then(()=>{
      if(row.serial!==serial)return;
      stored=row.serial;journalMode=cleared?null:'indexeddb';
      // Keep a synchronous copy where possible; it covers reload races / IDB failures.
      if(cleared)try{root.localStorage.removeItem(key);}catch{}
      emit();
    }).catch(()=>{if(row.serial===serial)emit();});
  }
  async function readRecovery(){
    const rows=new Map();
    const add=row=>{
      if(!row||typeof row.id!=='string'||row.id===journalId||!Number.isSafeInteger(row.serial)||!object(row.changes)||!object(row.drafts))return;
      if(!rows.has(row.id)||rows.get(row.id).serial<=row.serial)rows.set(row.id,row);
    };
    try{for(const row of await journalOp('readonly',s=>s.getAll())??[])add(row);}catch{recoveryReadFailed=true;}
    try{
      for(let i=0;i<root.localStorage.length;i++){
        const key=root.localStorage.key(i);
        if(key?.startsWith(prefix))try{add(JSON.parse(root.localStorage.getItem(key)));}catch{}
      }
    }catch{recoveryReadFailed=true;}
    recovered=[...rows.values()].filter(row=>!empty(row));
    emit();
  }
  async function recovery(){
    if(!active)return [];
    await readRecovery();
    // Export only: neither stale nor matching rows ever update a model or issue a PUT.
    return clone(recovered.map(row=>({...row,compatible:!!serverId&&row.serverId===serverId&&row.revision===ack.revision})));
  }
  async function request(path,options={}){
    if(!active)throw Error('Локальный сервер не подключён.');
    const url=new URL(path,loc.origin);
    if(url.origin!==loc.origin||!url.pathname.startsWith('/__navigator/'))throw Error('Разрешены только запросы API текущего сервера.');
    const {method='GET',headers:extra,body:input,signal, ...rest}=options, verb=method.toUpperCase();
    const headers=new Headers(extra);
    let body=input;
    if(input&&typeof input==='object'&&Object.prototype.toString.call(input)==='[object Object]'){
      body=JSON.stringify(input);if(!headers.has('Content-Type'))headers.set('Content-Type','application/json');
    }
    if(verb!=='GET'&&verb!=='HEAD')headers.set('X-Navigator-Token',sessionToken);
    const controller=signal?null:new AbortController(), timeout=controller?setTimeout(()=>controller.abort(),15000):null;
    try {
      const response=await root.fetch(url.href,{...rest,method:verb,headers,body,signal:signal??controller.signal,cache:'no-store',credentials:'same-origin',redirect:'error'});
      const text=await response.text();
      let data=null;
      if(text)try{data=JSON.parse(text);}catch{data=text;}
      if(!response.ok){
        const failure=Error(typeof data?.error==='string'?data.error:`Ошибка сервера (HTTP ${response.status}).`);
        failure.status=response.status;failure.data=data;throw failure;
      }
      return data;
    } finally {if(timeout!==null)clearTimeout(timeout);}
  }
  function schedule(delay){
    if(timer!==null)clearTimeout(timer);
    timer=setTimeout(()=>{timer=null;void flush();},delay);
  }
  const canonical=value=>JSON.stringify(value,(_,v)=>object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  async function refreshSession(revision){
    // Read bootstrap as text; never execute the response to refresh the token.
    if(!serverId)return false;
    const response=await root.fetch('/server-bootstrap.js',{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!response.ok)return false;
    const match=/^window\.NavigatorServerBoot=JSON\.parse\(("[\s\S]*")\);\s*$/.exec(await response.text());
    if(!match)return false;
    const fresh=JSON.parse(JSON.parse(match[1]));
    if(fresh.installationId!==serverId||stateOf(fresh)?.revision!==revision||canonical(fresh.state.data)!==canonical(ack.data)){
      const stale=Error('После перезапуска обнаружена другая база или ревизия. Скачайте аварийную копию.');stale.status=409;throw stale;
    }
    if(typeof fresh.token!=='string'||fresh.token===sessionToken)return false;
    sessionToken=fresh.token;
    return true;
  }
  function flush(){
    if(running)return running;
    if(timer!==null){clearTimeout(timer);timer=null;}
    if(!active||conflict||!pending())return Promise.resolve(status());
    const changes={...queue}, revision=ack.revision;
    inFlight=changes;
    running=(async()=>{
      try {
        const options={method:'PUT',body:{revision,changes}};
        let put;
        try{put=await request(api,options);}catch(failure){
          if(failure.status!==403||!await refreshSession(revision))throw failure;
          put=await request(api,options);
        }
        let next=stateOf(put);
        if(!next){
          next=stateOf(await request(api));
          // A later GET may observe someone else's revision; verify our values before clearing the journal.

          if(next?.revision>revision&&Object.entries(changes).some(([key,value])=>canonical(next.data[key])!==canonical(value))){
            const stale=Error('Не удалось подтвердить изменения: на сервере уже другая версия.');stale.status=409;throw stale;
          }
        }
        if(!next||next.revision<=revision){
          // An uncertain acknowledgement must not be treated as a successful save.
          const bad=Error('Сервер не подтвердил новую ревизию.');bad.status=502;throw bad;
        }
        ack=clone(next);seedData={};
        for(const [key,value] of Object.entries(changes))if(queue[key]===value)delete queue[key];
        offline=false;error=null;attempt=0;journal();
      }catch(failure){
        error=failure.message;
        if(failure.status===409){conflict=true;offline=false;}
        else if(!failure.status||failure.status>=500||[408,429].includes(failure.status)){
          offline=true;schedule(Math.min(30000,500*2**Math.min(attempt++,6)));
        }else offline=false;
      } finally {running=null;inFlight=null;emit();}
      if(pending()&&!error)return flush();
      return status();
    })();
    emit();
    return running;
  }
  function seed(changes){
    if(!active||!pristine(ack)||pending()||migrating)return false;
    for(const [key,value] of Object.entries(changes))if(keys.has(key)&&value!==undefined)seedData[key]=clone(value);
    return true;
  }
  function saveMany(changes){
    if(!active||migrationCommit||Object.entries(changes).some(([key,value])=>!keys.has(key)||value===undefined))return false;
    const values=clone(changes);
    if(pristine(ack)&&!pending())queue={...seedData};
    Object.assign(queue,values);journal();emit();
    if(!conflict&&(!offline||timer===null))schedule(150);
    return true;
  }
  const save=(key,value)=>saveMany({[key]:value});
  function setDraft(key,value){
    if(!active||!['tasks','notes'].includes(key)||value==null&&!Object.hasOwn(drafts,key))return false;
    if(value==null)delete drafts[key];else drafts[key]=clone(value);
    journal();emit();return true;
  }
  function label(key){
    if(!Object.hasOwn(queue,key))return Object.hasOwn(ack?.data??{},key)?'Сохранено на локальном сервере':'Локальный сервер · ещё не записано';
    if(conflict)return safe()?'Конфликт версий · изменения в журнале браузера':'Конфликт версий · изменения только в памяти. Скачайте JSON.';
    if(offline||error)return safe()?'Не записано на сервер · изменения в журнале браузера':'Не записано на сервер · изменения только в памяти. Скачайте JSON.';
    return 'Сохраняется на локальном сервере…';
  }
  const legacy=()=>active&&root.NavigatorLegacySnapshot?root.NavigatorLegacySnapshot():Promise.resolve({});
  async function migrate(selected){
    if(!active||!pristine(ack)||pending()||running||migrating)throw Error('Перенос доступен только для нового пустого хранилища без ожидающих изменений.');
    migrating=true;
    try {
      const candidates=await legacy();
      const pick=selected==null?Object.keys(candidates):selected;
      if(!Array.isArray(pick)||pick.some(key=>!keys.has(key)))throw Error('Недопустимый список наборов при переносе.');
      const changes={...seedData};
      for(const key of pick)if(Object.hasOwn(candidates,key))changes[key]=candidates[key];
      if(!Object.keys(changes).length)return {applied:false,datasets:[],state:clone(ack)};
      const latest=stateOf(await request(api));
      if(!pristine(latest)||!pristine(ack)||pending()||running)throw Error('Сервер уже содержит данные или есть несохранённые правки. Перенос их не перезаписал.');
      // Reuse the revision check and the journal: a racing initialization wins safely.
      migrationCommit=true;queue=clone(changes);journal();emit();
      const result=await flush();
      if(result.pending)throw Error(result.error||'Перенос не подтверждён. Данные остались в очереди.');
      return {applied:true,datasets:Object.keys(changes),state:clone(ack)};
    }finally{migrationCommit=false;migrating=false;emit();}
  }
  root.NavigatorStore={active,get state(){return clone(ack);},snapshot,get,save,saveMany,seed,flush,status,request,label,
    acknowledged:key=>!Object.hasOwn(queue,key)&&Object.hasOwn(ack?.data??{},key),
    setDraft,draft:key=>Object.hasOwn(drafts,key)?clone(drafts[key]):null,recovery,legacy,migrate,
    get canMigrate(){return active&&pristine(ack)&&!pending()&&!running&&!migrating;},event};
  if(!active)return;
  root.addEventListener('online',()=>{offline=false;emit();void flush();});
  root.addEventListener('offline',()=>{offline=true;emit();});
  root.addEventListener('beforeunload',e=>{if(!safe()&&(pending()||Object.keys(drafts).length)){e.preventDefault();e.returnValue='';}});
  root.addEventListener('storage',e=>{if(!e.key||e.key.startsWith(prefix))void readRecovery();});
  void readRecovery();
})();
