/* Controls for the optional loopback server. No requests in file or demo mode. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const button=$('navigator-server-toggle'), dialog=$('navigator-server-dialog');
  const status=$('navigator-server-detail'), notice=$('navigator-server-notice');
  const versions=$('navigator-server-versions'), input=$('navigator-server-import');
  const store=window.NavigatorStore, active=Boolean(store?.active);
  const fields={tasks:'Задачи и контакты',notes:'Памятки',links:'Каталог ссылок',settings:'Оформление',reports:'Замечания',preferences:'Настройки','link-clicks':'Счётчики открытий ссылок'};
  const storageFiles=$('navigator-storage-files'), saveSummary=$('navigator-save-summary');
  const taskParts=['tasks-meta','contacts','tasks-active','tasks-closed','task-order'];
  const writeLabels={saved:'Сохранено',queued:'Ожидает записи',writing:'Записывается',error:'Не сохранено',empty:'Нет данных'};
  let runtime=null, busy=false, healthFailed=false;
  let rowSignature='', refreshPending;
  function paintFiles(s,ack,saveState){
    const queued=new Set(s.queuedKeys), writing=new Set(s.writingKeys);
    const parts=runtime?.parts;
    const rows=Object.entries(fields).map(([key,label])=>{
      const dirty=queued.has(key)||writing.has(key);
      const state=dirty&&saveState==='error'?'error':queued.has(key)?'queued':writing.has(key)?'writing':Object.hasOwn(ack?.data??{},key)?'saved':'empty';
      const files=(key==='tasks'?taskParts:[key]).flatMap(part=>/^[a-f0-9]{64}$/.test(parts?.[part]??'')?[`records/${part}-${parts[part]}.json`]:[]);
      return {key,label,state,files};
    });
    const signature=JSON.stringify([rows,runtime?.revision,ack?.revision,Boolean(parts)]);
    if(signature===rowSignature)return;
    rowSignature=signature;
    storageFiles.replaceChildren(...rows.map(({key,label,state,files})=>{
      const row=document.createElement('li');row.dataset.storageDataset=key;row.dataset.writeState=state;
      const heading=document.createElement('strong');heading.textContent=`${label} — ${writeLabels[state]}`;row.append(heading);
      for(const path of files){const file=document.createElement('small');file.textContent=path;row.append(file);}
      if(!parts&&state!=='empty'){const extra=document.createElement('small');extra.textContent='Имена файлов пока не получены от сервера.';row.append(extra);}
      return row;
    }));
  }
  function paint(){
    const s=active?store.status():{}, pending=Boolean(s.pending), ack=active?store.state:null;
    const serverState=healthFailed?'offline':runtime?'online':'checking';
    const saveState=pending?(s.writingKeys?.length?'writing':s.error||s.conflict||s.offline?'error':'queued'):'saved';
    button.dataset.status=active?serverState:'file';
    button.dataset.serverState=serverState;
    button.dataset.saveState=saveState;
    const text=!active?'Без сервера':serverState==='offline'?'Сервер недоступен':runtime?'Сервер работает':'Проверка сервера';
    $('navigator-server-caption').textContent=text;
    const saveText=s.conflict?'Конфликт версий':saveState==='saved'?'Нет изменений для записи':writeLabels[saveState];
    button.title=button.ariaLabel=`${text}. Запись JSON: ${saveText}.`;
    saveSummary.textContent=`Запись JSON: ${saveText}. ${runtime?.parts?`Показаны подтверждённые файлы ревизии ${runtime.revision} из navigator-data/manifest.json. При записи имена изменившихся частей обновятся после подтверждения.`:''}`;
    if(active)paintFiles(s,ack,saveState);
    const tasks=ack?.data.tasks;
    const taskSource=active&&(tasks===undefined?'В серверном JSON нет набора задач. Для переноса используйте «Резервные копии».':`Источник задач: серверный JSON · записей: ${tasks?.tasks?.length??'—'}`);
    status.textContent=[text,active&&location.origin,runtime?.engine&&`Движок: ${runtime.engine}`,runtime?.pid&&`PID: ${runtime.pid}`,runtime?.startedAt&&`Запуск: ${new Date(runtime.startedAt).toLocaleString()}`,active&&`Подтверждённая версия: ${ack?.revision??'—'}`,ack?.updatedAt&&`Последняя запись: ${new Date(ack.updatedAt).toLocaleString()}`,s.localDrafts&&`Черновики: ${s.localDrafts}`,s.recovered&&`Найдено записей в журнале восстановления: ${s.recovered}`,s.atRisk&&'Браузер ещё не подтвердил сохранение журнала. Скачайте аварийный JSON.',s.error&&String(s.error),pending&&'Есть неподтверждённые изменения. Скачайте аварийную копию перед закрытием.'].filter(Boolean).join('\n');
    if(taskSource)status.textContent+='\n'+taskSource;
    for(const control of dialog.querySelectorAll('[data-navigator-live]'))control.disabled=!active||busy;

    $('navigator-server-download').disabled=!active;
    dialog.querySelector('[data-navigator-help]').hidden=active;
  }
  function download(data,label){
    const blob=new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}), url=URL.createObjectURL(blob);
    const a=document.createElement('a'); a.href=url; a.download=`navigator-${label}-${new Date().toISOString().replace(/[:.]/g,'-')}.json`;
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
  }
  function refresh(){
    if(!active)return;
    return refreshPending??=(async()=>{
      try{runtime=await store.request('/__navigator/status');healthFailed=false;}catch{healthFailed=true;}
      finally{refreshPending=null;paint();}
    })();
  }
  function summary(data){
    return Object.entries(data).filter(([key])=>Object.hasOwn(fields,key)).map(([key,value])=>{
      const count=key==='tasks'?value?.tasks?.length:key==='notes'?value?.notes?.length??(Array.isArray(value)?value.length:undefined):key==='reports'?value?.length:key==='links'?value?.links?.length:undefined;
      return fields[key]+(Number.isInteger(count)?`: ${count}`:'');
    }).join('\n')||'Пустой набор';
  }
  async function list(){
    const result=await store.request('/__navigator/backups');
    versions.replaceChildren();
    for(const row of result.backups){
      const item=document.createElement('li'), label=document.createElement('span');
      label.textContent=`${new Date(row.updatedAt).toLocaleString()} · версия ${row.revision}`;
      for(const action of ['download','restore']){
        const control=document.createElement('button'); control.type='button';control.className='control';control.dataset[action]=row.id;
        control.textContent=action==='download'?'Скачать':'Восстановить';
        if(action==='download')item.append(label);
        item.append(control);
      }
      versions.append(item);
    }
    if(!result.backups.length){const li=document.createElement('li');li.textContent='Серверных копий пока нет.';versions.append(li);}
  }
  async function run(operation){
    if(busy)return;
    busy=true;notice.textContent='';paint();
    try{await operation();}catch(error){notice.textContent=error.message||String(error);}
    finally{busy=false;paint();}
  }
  async function restore(source,label){
    const s=store.status();
    if(s.pending||s.conflict||s.offline||s.error||window.ReliefKnowledge?.hasDraft()||document.body.dataset.taskView==='editor'||store.draft('tasks')||store.draft('notes'))throw Error('Перед восстановлением сохраните изменения и закройте редакторы. При конфликте сначала скачайте аварийную копию.');
    const revision=store.state.revision;
    if(!source||source.version!==1||!source.data||Array.isArray(source.data)||typeof source.data!=='object')throw Error('Нужен JSON-архив серверного режима.');
    const data=source.data;
    if(Object.keys(data).some(key=>!Object.hasOwn(fields,key)))throw Error('Архив содержит неизвестный набор данных.');
    if(Object.hasOwn(data,'tasks')&&TaskModel.decode(JSON.stringify(data.tasks)).sample)throw Error('Демоархив нельзя установить как рабочие задачи.');
    if(Object.hasOwn(data,'notes'))ReliefKnowledgeStore.decode(JSON.stringify(data.notes));
    if(Object.hasOwn(data,'links')&&!RP.core.validate(data.links).ok)throw Error('Каталог ссылок в архиве повреждён.');
    const extra=source.drafts||source.recovered?.length?'\nЧерновики и записи журнала из файла автоматически не применяются. Сохраните исходный файл.':'';
    if(!confirm(`Восстановить ${label}? Все серверные наборы будут заменены. Перед заменой сервер создаст резервную копию.\n\n${summary(source.data)}${extra}`))return;
    await store.request('/__navigator/restore',{method:'POST',body:{revision,data:source.data}});
    location.reload();
  }
  button.addEventListener('click',()=>{dialog.showModal();if(active)void run(async()=>{await refresh();await list();});});
  $('navigator-server-close').addEventListener('click',()=>dialog.close());
  $('navigator-server-download').addEventListener('click',async()=>{
    const {data,revision}=store.snapshot(), drafts={};
    for(const key of ['tasks','notes']){const draft=store.draft(key);if(draft)drafts[key]=draft;}
    const recovered=await store.recovery().catch(()=>[]);
    download({version:1,revision,updatedAt:new Date().toISOString(),data,...(Object.keys(drafts).length?{drafts}:{}),...(recovered.length?{recovered}:{})},'emergency');
    notice.textContent='Копия скачана из текущей вкладки. Изменения из других вкладок, которые она ещё не получила, не входят. Черновики и записи журнала не заменяют сохранённые данные.';
  });
  $('navigator-server-refresh').addEventListener('click',()=>run(async()=>{await store.flush();await refresh();await list();}));

  $('navigator-server-backup').addEventListener('click',()=>run(async()=>{
    await store.flush();
    if(store.status().pending)throw Error('Не все изменения записаны. Скачайте аварийную копию.');
    await store.request('/__navigator/backups',{method:'POST',body:{}});await list();notice.textContent='Снимок создан.';
  }));
  versions.addEventListener('click',event=>{
    const {download:id,restore:restoreId}=event.target.dataset;
    if(!id&&!restoreId)return;
    void run(async()=>{const value=await store.request('/__navigator/backups/'+encodeURIComponent(id||restoreId));if(id)download(value,'backup');else await restore(value,'серверную копию');});
  });
  input.addEventListener('change',()=>{const file=input.files[0];input.value='';if(file)void run(async()=>{
    if(file.size>128*1024*1024)throw Error('Архив слишком большой.');
    await restore(JSON.parse(await file.text()),'файл «'+file.name+'»');
  });});
  if(active){setInterval(refresh,5000);void refresh();}
  window.addEventListener('navigator-store-status',()=>{
    paint();
    if(dialog.open&&runtime?.revision!==store.status().revision)void refresh();
  });
  paint();
})();
