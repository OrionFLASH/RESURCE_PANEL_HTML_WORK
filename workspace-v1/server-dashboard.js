/* Controls for the optional loopback server. No requests in file or demo mode. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const button=$('navigator-server-toggle'), dialog=$('navigator-server-dialog');
  const status=$('navigator-server-detail'), notice=$('navigator-server-notice');
  const versions=$('navigator-server-versions'), input=$('navigator-server-import');
  const store=window.NavigatorStore, active=Boolean(store?.active);
  const fields={tasks:'Задачи и контакты',notes:'Памятки',links:'Каталог ссылок',settings:'Оформление',reports:'Замечания',preferences:'Настройки'};
  let runtime=null, busy=false, healthFailed=false;
  function paint(){
    const s=active?store.status():{}, pending=Boolean(s.pending), degraded=s.offline||healthFailed||s.conflict||s.error;
    button.dataset.status=!active?'file':degraded?'error':pending||!runtime?'pending':'online';
    const text=!active?'Без сервера':s.conflict?'Конфликт версий':s.offline||healthFailed?'Сервер недоступен':s.error?'Ошибка сохранения':pending?'Ожидает записи':runtime?'Сервер работает':'Проверка сервера';
    $('navigator-server-caption').textContent=text;
    status.textContent=[text,active&&location.origin,runtime?.engine&&`Движок: ${runtime.engine}`,runtime?.pid&&`PID: ${runtime.pid}`,runtime?.startedAt&&`Запуск: ${new Date(runtime.startedAt).toLocaleString()}`,active&&`Подтверждённая версия: ${store.state?.revision??'—'}`,store?.state?.updatedAt&&`Последняя запись: ${new Date(store.state.updatedAt).toLocaleString()}`,s.localDrafts&&`Черновики: ${s.localDrafts}`,s.recovered&&`Найдено записей в журнале восстановления: ${s.recovered}`,s.atRisk&&'Браузер ещё не подтвердил сохранение журнала. Скачайте аварийный JSON.',s.error&&String(s.error),pending&&'Есть неподтверждённые изменения. Скачайте аварийную копию перед закрытием.'].filter(Boolean).join('\n');
    for(const control of dialog.querySelectorAll('[data-navigator-live]'))control.disabled=!active||busy;
    const migration=$('navigator-server-migrate');
    migration.disabled=!active||busy||Boolean(store.state?.revision)||pending;
    $('navigator-server-download').disabled=!active;
    dialog.querySelector('[data-navigator-help]').hidden=active;
  }
  function download(data,label){
    const blob=new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}), url=URL.createObjectURL(blob);
    const a=document.createElement('a'); a.href=url; a.download=`navigator-${label}-${new Date().toISOString().replace(/[:.]/g,'-')}.json`;
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
  }
  async function refresh(){
    if(!active)return;
    try{runtime=await store.request('/__navigator/status');healthFailed=false;}catch{healthFailed=true;}
    paint();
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
    if(!confirm(`Восстановить ${label}? Все серверные наборы будут заменены. Перед заменой сервер создаст резервную копию.\n\n${summary(source.data)}`))return;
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
    notice.textContent='Копия скачана из текущей вкладки. Черновики, если есть, входят отдельно и не заменяют сохранённые данные.';
  });
  $('navigator-server-refresh').addEventListener('click',()=>run(async()=>{await store.flush();await refresh();await list();}));
  $('navigator-server-migrate').addEventListener('click',()=>run(async()=>{
    if(window.ReliefKnowledge?.hasDraft()||store.draft('tasks')||store.draft('notes'))throw Error('Сначала сохраните или закройте редакторы.');
    if(!confirm('Однократно перенести установленные рабочие JS в JSON? Файлы JS останутся без изменений.'))return;
    if(!store.migrate)throw Error('Перенос в этой сборке недоступен.');
    const result=await store.migrate();
    if(result.applied)location.reload();else notice.textContent='Нет данных для переноса.';
  }));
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
  window.addEventListener('navigator-store-status',paint);
  paint();
})();
