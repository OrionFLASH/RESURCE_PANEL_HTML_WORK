/* Installed seed plus opt-in, read-only import from the legacy storage of this origin. */
(() => {
  'use strict';
  const root=window, store=root.NavigatorStore;
  if(!store?.active)return;
  const P=root.ReliefContacts, N=root.ReliefKnowledgeStore;
  const safely=fn=>{try{return fn();}catch{return undefined;}};
  const json=(area,key)=>safely(()=>JSON.parse(root[area].getItem(key)));
  const linkData=raw=>{
    if(!raw)return;
    const next=root.RP.core.normalize(raw);
    if(root.RP.core.validate(next).ok)return next;
  };
  const notes=raw=>JSON.parse(N.encode(N.decode(JSON.stringify(raw))));
  function taskCache(){
    return new Promise(resolve=>{
      const req=root.indexedDB?.open('routes-workspace-v1');
      if(!req){resolve(null);return;}
      req.onupgradeneeded=()=>{req.transaction.abort();resolve(null);};
      req.onerror=req.onblocked=()=>resolve(null);
      req.onsuccess=()=>{
        const db=req.result;
        try{
          const tx=db.transaction('snapshot','readonly'), read=tx.objectStore('snapshot').get('main');
          tx.oncomplete=()=>{db.close();resolve(read.result);};
          tx.onerror=tx.onabort=()=>{db.close();resolve(null);};
        }catch{db.close();resolve(null);}
      };
    });
  }
  const M=root.TaskModel;
  function tasksChecked(raw){
    const data=M.decode(raw);
    if(data.sample)throw Error('Демофайл');
    delete data.contactsExternal;
    return data;
  }
  const installed={};
  const diskTasks=root.RELIEF_TASKS_FILE??(typeof TASKS_SNAPSHOT==='undefined'?null:TASKS_SNAPSHOT);
  const diskContacts=safely(()=>P.decode(JSON.stringify(root.RELIEF_CONTACTS_FILE)));
  if(diskTasks||diskContacts){
    const value=safely(()=>tasksChecked(M.encode({...diskTasks??{version:1,sample:false,tasks:[],contacts:[]},...(diskContacts?{contacts:diskContacts}:{})})));
    if(value)installed.tasks=value;
  }
  if(root.RELIEF_NOTES_FILE!=null){const value=safely(()=>notes(root.RELIEF_NOTES_FILE));if(value)installed.notes=value;}
  const links=safely(()=>linkData(root.RP_LINKS));if(links)installed.links=links;
  const settings=root.ReliefDisplaySettings?.installedSnapshot();if(settings)installed.settings=settings;
  store.seed(installed);
  root.NavigatorLegacySnapshot=async()=>{
    const result={};
    const cachedContacts=safely(()=>P.decode(root.localStorage.getItem('relief-contacts-recovery-v1')));
    const taskRaw=safely(()=>root.localStorage.getItem('routes.workspace-v1.snapshot'));
    const taskDisk=await taskCache().catch(()=>null);
    if(taskRaw||taskDisk||cachedContacts){
      const cached=safely(()=>tasksChecked(taskRaw))||safely(()=>tasksChecked(taskDisk));
      const tasks=cached||installed.tasks||{version:1,sample:false,tasks:[],contacts:[]};
      const combined=cachedContacts&&safely(()=>tasksChecked(M.encode({...tasks,contacts:cachedContacts})));
      if(cached||combined)result.tasks=combined||cached;
    }
    const cachedNotes=await N.load();
    if(cachedNotes.found)result.notes=JSON.parse(N.encode(cachedNotes.notes));
    for(const path of new Set([location.pathname,'/index.html','/','/catalog/index.html'])){
      const cached=safely(()=>linkData(json('localStorage','relief-catalog-links-v1:'+path)?.work));
      if(cached){result.links=cached;break;}
    }
    const cachedSettings=root.ReliefDisplaySettings?.legacySnapshot();if(cachedSettings)result.settings=cachedSettings;
    const reports=root.NavigatorReadLegacyReports?.();if(reports)result.reports=reports;
    const preferences={};
    for(const key of ['rp_clicks','show_down']){
      const value=json('localStorage','workspace-v1.catalog.'+key);
      if(value!=null)preferences[key]=value;
    }
    if(Object.keys(preferences).length)result.preferences=preferences;
    return result;
  };
})();
