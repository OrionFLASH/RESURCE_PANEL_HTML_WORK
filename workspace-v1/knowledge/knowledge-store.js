/* Independent, versioned backup and browser storage for the knowledge library. */
(() => {
  'use strict';
  const key='relief-knowledge-v1', limit=5*1024*1024, backupLimit=64*1024*1024;
  const maxLinks=30, maxSteps=50;
  const kinds={note:'Заметки',guide:'Инструкции',bug:'Известные баги',link:'Ссылки'};
  const imageTypes=new Set(['image/png','image/jpeg','image/gif','image/webp','image/avif','image/bmp']);
  const str=(v,max)=>typeof v==='string'&&v.length<=max;
  const url=v=>{if(!v)return '';try{const u=new URL(v);return ['https:','http:'].includes(u.protocol)?u.href:null;}catch{return null;}};
  const uid=()=>crypto.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const stepId=(step,index)=>step.id??`legacy-step-${index+1}`;
  function decode(raw){
    if(raw.length>backupLimit)throw new Error('Копия слишком велика.');
    const value=JSON.parse(raw), ids=new Set();
    if(value?.format!==key||!Array.isArray(value.notes)||value.notes.length>5000)throw new Error('Это не резервная копия памяток.');
    return value.notes.map(n=>{
      if(!n||!str(n.id,80)||!n.id||ids.has(n.id)||!Object.hasOwn(kinds,n.kind)||!str(n.title,160)||!n.title.trim()||!str(n.topic,80)||!str(n.text,100000)||!Number.isSafeInteger(n.updated)||n.updated<0||n.updated>8640000000000000||!Array.isArray(n.files)||n.files.length>15)throw new Error('Некорректная запись в копии.');
      ids.add(n.id);
      const links=Object.hasOwn(n,'links')?n.links:n.link===''?[]:[{label:'',url:n.link}];
      const steps=Object.hasOwn(n,'steps')?n.steps:[];
      if(!Array.isArray(links)||links.length>maxLinks||links.some(l=>!l||!str(l.label,160)||!str(l.url,2048)||!url(l.url)||url(l.url).length>2048))throw new Error('Некорректная ссылка в копии.');
      if(!Array.isArray(steps)||steps.length>maxSteps||steps.some(s=>!s||!str(s.title,160)||!str(s.text,100000)||!(s.title.trim()||s.text.trim())))throw new Error('Некорректный пункт в копии.');
      const stepIds=steps.map(stepId);
      if(new Set(stepIds).size!==stepIds.length||stepIds.some(id=>typeof id!=='string'||!/^[\w-]{1,80}$/.test(id)))throw Error('Некорректный идентификатор пункта.');
      const files=n.files.map(f=>{
        if(!f||!str(f.name,255)||!f.name||!str(f.type,100)||!str(f.data,Math.ceil(limit/3)*4)||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(f.data)||f.data.length*3/4-(f.data.endsWith('==')?2:f.data.endsWith('=')?1:0)>limit)throw new Error('Некорректное вложение в копии.');
        return {name:f.name,type:f.type,data:f.data};
      });
      return {id:n.id,kind:n.kind,title:n.title,topic:n.topic,text:n.text,links:links.map(l=>({label:l.label,url:url(l.url)})),steps:steps.map((s,i)=>({id:stepIds[i],title:s.title,text:s.text})),updated:n.updated,files};
    });
  }
  const encode=notes=>JSON.stringify({format:key,notes});
  let database;
  function db(){return database??=new Promise((resolve,reject)=>{
    const req=indexedDB.open(key,1);
    req.onupgradeneeded=()=>req.result.createObjectStore('snapshots');
    req.onsuccess=()=>resolve(req.result);req.onerror=req.onblocked=()=>reject(req.error);
  });}
  async function tx(mode,operation){
    const connection=await db();
    return new Promise((resolve,reject)=>{
      const transaction=connection.transaction('snapshots',mode), req=operation(transaction.objectStore('snapshots'));
      transaction.oncomplete=()=>resolve(req.result);
      transaction.onerror=transaction.onabort=()=>reject(transaction.error);
    });
  }
  async function load(){
    let primary='',fallback='',readable=false;
    try{primary=await tx('readonly',store=>store.get('main'));readable=true;}catch{}
    try{fallback=localStorage.getItem(key);readable=true;}catch{}
    for(const raw of [fallback,primary])if(raw)try{return {notes:decode(raw),ok:true,found:true};}catch{}
    return {notes:[],ok:readable&&!fallback&&!primary};
  }
  async function save(notes){
    const raw=encode(notes);
    if(raw.length>backupLimit)throw new Error('Хранилище заполнено. Сохраните копию и уменьшите объём вложений.');
    try{await tx('readwrite',store=>store.put(raw,'main'));try{localStorage.removeItem(key);}catch{}return true;}
    catch{try{localStorage.setItem(key,raw);return true;}catch{return false;}}
  }
  function fileData(file){return new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onerror=()=>reject(reader.error);
    reader.onload=()=>resolve({name:file.name||'Скриншот.png',type:file.type,data:reader.result.split(',')[1]});
    reader.readAsDataURL(file);
  });}
  window.ReliefKnowledgeStore={kinds,imageTypes,uid,stepId,url,decode,encode,save,load,fileData,limit,backupLimit,maxLinks,maxSteps};
})();