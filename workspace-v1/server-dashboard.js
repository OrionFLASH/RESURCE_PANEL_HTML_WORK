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
  const taskParts={'tasks-active':'Активные задачи','tasks-closed':'Завершённые и отменённые задачи',contacts:'Контакты'};
  const labels={...taskParts,...Object.fromEntries(Object.entries(fields).filter(([key])=>key!=='tasks'))};
  const writeLabels={saved:'Сохранено',queued:'Ожидает записи',writing:'Записывается',error:'Не сохранено',empty:'Нет данных'};
  let runtime=null, busy=false, healthFailed=false, overview=null, backupRows=[], voiceCheck;
  let rowSignature='', refreshPending;
  function paintFiles(s,ack,saveState){
    const queued=new Set(s.queuedKeys), writing=new Set(s.writingKeys);
    const parts=runtime?.parts;
    const rows=Object.entries(labels).map(([part,label])=>{
      const key=Object.hasOwn(taskParts,part)?'tasks':part;
      const file=overview?.revision===runtime?.revision?overview?.files?.[part]:null;
      const current=file?.current??(parts?.[part]?{path:`records/${part}-${parts[part]}.json`}:null);
      const dirty=queued.has(key)||writing.has(key);
      const state=dirty&&saveState==='error'?'error':writing.has(key)?'writing':queued.has(key)?'queued':current?'saved':'empty';
      return {key,part,label,state,current,previous:file?.previous};
    });
    const signature=JSON.stringify([rows,runtime?.revision,ack?.revision,Boolean(parts)]);
    if(signature===rowSignature)return;
    rowSignature=signature;
    storageFiles.replaceChildren(...rows.map(({key,part,label,state,current,previous})=>{
      const row=document.createElement('li');row.dataset.storageDataset=key;row.dataset.storagePart=part;row.dataset.writeState=state;
      const heading=document.createElement('strong'), mark=document.createElement('span'); heading.textContent=label; mark.className='navigator-health'; mark.dataset.tone=state;
      mark.textContent=`${{saved:'✓',queued:'…',writing:'↻',error:'!',empty:'–'}[state]} ${writeLabels[state]}`;heading.append(mark);row.append(heading);
      for(const [caption,file] of [['Текущий',current],['Предыдущий',previous]]){
        const line=document.createElement('div'), tag=document.createElement('span'), path=document.createElement('code'), count=document.createElement('span');
        line.className='navigator-file-line';tag.textContent=caption;path.textContent=file?.path??'—';if(file?.path)path.title=file.path;
        count.textContent=Number.isInteger(file?.count)?`${file.count} зап.`:'—';line.append(tag,path,count);row.append(line);
      }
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
    const web=$('navigator-web-state');web.textContent=`${serverState==='online'?'✓':serverState==='offline'?'!':'…'} ${text}`;web.dataset.tone=serverState==='online'?'saved':serverState==='offline'?'error':'queued';
    const format=value=>value?new Date(value).toLocaleString():'—';
    $('navigator-server-facts').replaceChildren(...[['Адрес',active?location.origin:'—'],['Движок · PID',runtime?`${runtime.engine} · ${runtime.pid}`:'—'],['Запуск',format(runtime?.startedAt)],['Ревизия данных',runtime?.revision??'—'],['Последняя запись',format(runtime?.updatedAt)]].map(([label,value])=>{
      const cell=document.createElement('div'), term=document.createElement('dt'), detail=document.createElement('dd');term.textContent=label;detail.textContent=value;cell.append(term,detail);return cell;
    }));
    status.textContent=[s.localDrafts&&`Черновики: ${s.localDrafts}`,s.recovered&&`Найдено записей в журнале восстановления: ${s.recovered}`,s.atRisk&&'Браузер ещё не подтвердил сохранение журнала. Скачайте аварийный JSON.',s.error&&String(s.error),pending&&'Есть неподтверждённые изменения. Скачайте аварийную копию перед закрытием.',taskSource].filter(Boolean).join('\n');
    for(const control of dialog.querySelectorAll('[data-navigator-live]'))control.disabled=!active||busy;
    paintBackup();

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
      try{runtime=await store.request('/__navigator/status');healthFailed=false;
        if(dialog.open&&!busy&&overview?.revision!==runtime.revision)await list().catch(()=>{});
      }catch{healthFailed=true;}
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
    const result=await store.request('/__navigator/storage-overview').catch(error=>{
      if(runtime?.backendVersion==='1.0.1')return store.request('/__navigator/backups');throw error;
    });
    overview=result;const selected=versions.value;backupRows=result.backups;
    versions.replaceChildren(...backupRows.map(row=>{
      const values=Object.values(row.counts??{}), total=row.counts&&values.every(Number.isInteger)?values.reduce((sum,n)=>sum+n,0):null;
      return new Option(`${row.updatedAt?new Date(row.updatedAt).toLocaleString():'Без даты'} · версия ${row.revision} · ${total===null?'число записей неизвестно':`${total} зап.`}`,row.id);
    }));
    if(!backupRows.length)versions.add(new Option('Серверных копий пока нет',''));
    if(backupRows.some(row=>row.id===selected))versions.value=selected;
    paintBackup();
  }
  function paintBackup(){
    const selected=backupRows.find(row=>row.id===versions.value);
    const counts=Object.entries(selected?.counts??{}).map(([key,n])=>`${labels[key]??key}: ${n??'—'}`);
    $('navigator-backup-counts').textContent=counts.join(' · ');
    versions.disabled=!active||busy||!backupRows.length;
    for(const id of ['navigator-backup-download','navigator-backup-restore'])$(id).disabled=!active||busy||!selected;
  }
  async function refreshVoice(){
    voiceCheck?.abort();voiceCheck=null;
    const voice=window.LocalVoice, on=Boolean(voice?.enabled());
    const show=(key,text,tone)=>{const el=$('navigator-voice-'+key);el.className='navigator-health';el.dataset.tone=tone;el.textContent=`${{saved:'✓',queued:'…',error:'!',empty:'–'}[tone]} ${text}`;};
    show('enabled',on?'Включён':'Выключен',on?'saved':'empty');
    for(const key of ['llama','gigaam'])show(key,on?'Проверка…':'Не проверяется',on?'queued':'empty');
    if(!on||!dialog.open)return;
    const run=voiceCheck=new AbortController();const timer=setTimeout(()=>run.abort(),5000);
    try{
      const value=await voice.diagnostics(run.signal);
      if(!value||run!==voiceCheck||!voice.enabled()||!dialog.open)return;
      const llama={ready:['Отвечает','saved'],loading:['Загрузка модели','queued'],unavailable:['Не отвечает','error'],incompatible:['Несовместимый ответ','error'],unconfigured:['Не настроен','empty']};
      const model={available:['Готова к распознаванию','saved'],unavailable:['Адаптер недоступен','error'],unconfigured:['Не настроен','empty']};
      const [text,tone]=llama[value.llama]??['Статус неизвестен','empty'];
      show('llama',value.llamaPort?`${text} · порт ${value.llamaPort}`:text,tone);
      show('gigaam',...(model[value.gigaam]??['Статус неизвестен','empty']));
    }catch{if(run===voiceCheck&&voice.enabled()&&dialog.open)for(const key of ['llama','gigaam'])show(key,'Не удалось проверить','error');}
    finally{clearTimeout(timer);}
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
  button.addEventListener('click',()=>{dialog.showModal();void refreshVoice();if(active)void run(async()=>{await refresh();await list();});});
  $('navigator-server-close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{voiceCheck?.abort();voiceCheck=null;dialog.querySelector('.navigator-storage-maintenance').open=false;});
  window.addEventListener('storage',event=>{if(dialog.open&&(!event.key||event.key.startsWith('navigator.voice.')))void refreshVoice();});
  $('navigator-server-download').addEventListener('click',async()=>{
    const {data,revision}=store.snapshot(), drafts={};
    for(const key of ['tasks','notes']){const draft=store.draft(key);if(draft)drafts[key]=draft;}
    const recovered=await store.recovery().catch(()=>[]);
    download({version:1,revision,updatedAt:new Date().toISOString(),data,...(Object.keys(drafts).length?{drafts}:{}),...(recovered.length?{recovered}:{})},'emergency');
    notice.textContent='Копия скачана из текущей вкладки. Изменения из других вкладок, которые она ещё не получила, не входят. Черновики и записи журнала не заменяют сохранённые данные.';
  });
  $('navigator-server-refresh').addEventListener('click',()=>run(async()=>{await store.flush();await refresh();await list();void refreshVoice();}));

  $('navigator-server-backup').addEventListener('click',()=>run(async()=>{
    await store.flush();
    if(store.status().pending)throw Error('Не все изменения записаны. Скачайте аварийную копию.');
    await store.request('/__navigator/backups',{method:'POST',body:{}});await list();notice.textContent='Снимок создан.';
  }));
  versions.addEventListener('change',paintBackup);
  for(const [id,save] of [['navigator-backup-download',true],['navigator-backup-restore',false]])$(id).addEventListener('click',()=>{
    const row=backupRows.find(row=>row.id===versions.value);if(!row)return;
    void run(async()=>{const value=await store.request('/__navigator/backups/'+encodeURIComponent(row.id));if(save)download(value,'backup');else await restore(value,`серверную копию (версия ${row.revision})`);});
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
