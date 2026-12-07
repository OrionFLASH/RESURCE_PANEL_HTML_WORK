/* One transfer panel for both local stores; the task frame owns task persistence. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id), format='relief-workspace-backup-v1';
  const taskLimit=48*1024*1024;
  const labels={tasks:'Задачи',notes:'Памятки',contacts:'Контакты'};
  const names={tasks:'tasks-data.js',notes:'notes-data.js',contacts:'contacts-data.js'};
  const globals={tasks:'RELIEF_TASKS_FILE',notes:'RELIEF_NOTES_FILE',contacts:'RELIEF_CONTACTS_FILE'};
  const diskTasks=({contacts,...data})=>({...data,contactsExternal:true});
  const pretty=value=>JSON.stringify(value,null,2);
  function mount({demo,rpc}){
    const pane=$('backup-pane'), notice=$('backup-notice'), details=$('backup-review'), input=$('backup-file');
    const key='relief-backup-checkpoint-v1', keys=Object.keys(labels);
    let stored={};
    try{if(!demo)stored=JSON.parse(localStorage.getItem(key))||{};}catch{}
    const dirty=new Set(keys.filter(k=>stored[k]===true));
    let exported=keys.some(k=>stored[k]===false), busy=false, pending=null, taskText='', notesVolatile=false;
    const revisions={tasks:0,notes:0,contacts:0};
    const sources={}, recoveryFlags=new Set();
    let dismissed=false;
    function recoverySignal(k){recoveryFlags.add(k);paint();}
    function paint(){
      $('backup-start-alert').hidden=demo||dismissed||!pane.hidden||!recoveryFlags.size;
      const diskChanges=keys.filter(k=>sources[k]?.different);
      const settings=window.ReliefDisplaySettings, settingsChanged=!demo&&settings.changed();
      const settingsMarker=$('backup-update-display-settings');
      settingsMarker.hidden=!settingsChanged;
      settingsMarker.parentElement.toggleAttribute('data-needs-update',settingsChanged);
      $('backup-source-display-settings').textContent=demo?'JS недоступен в демо':settingsChanged?'Есть настройки, которых нет в JS':settings.installed?'Совпадают с файлом на диске':'Стандартные настройки';
      for(const k of keys){
        const marker=$(`backup-update-${k}`);
        const update=!demo&&Boolean(sources[k]?.different);
        marker.hidden=!update;
        marker.parentElement.toggleAttribute('data-needs-update',update);
      }
      const warning=settingsChanged||dirty.size>0||diskChanges.length>0||recoveryFlags.size>0||notesVolatile||taskText.includes('Только в памяти')||Object.values(sources).some(s=>s.file==='invalid');
      $('backup-nav').classList.toggle('backup-warning',warning);
      $('backup-badge').hidden=!warning;
      $('backup-state').textContent=dirty.size?'Есть изменения после последней выгрузки':keys.every(k=>stored[k]===false)?'Копия выгружена':exported?'Выгружен один набор':'В этом браузере ещё не отмечена выгрузка';
      $('backup-state').classList.toggle('backup-warning',warning);
      const needsJS=[...diskChanges.map(k=>labels[k]),...(settingsChanged?['Настройки показа ссылок']:[])];
      $('backup-changed').textContent=[dirty.size?`Требуется копия: ${[...dirty].map(k=>labels[k]).join(', ')}.`:'',needsJS.length?`Рабочий JS не обновлён: ${needsJS.join(', ')}.`:''].filter(Boolean).join(' ');
      $('backup-local').textContent=[demo?'Деморежим: изменения исчезнут при обновлении.':taskText?`Задачи: ${taskText}.`:'',notesVolatile?'Памятки только в памяти: скачайте копию до закрытия страницы.':''].filter(Boolean).join(' ');
      for(const k of keys){
        const s=sources[k];
        const text=demo?'JS недоступен в демо':!s?'проверка источника…':s.error?s.error:s.different?'есть правки, которых нет в JS':s.file==='file'?'загружены из JS':s.file==='invalid'?`JS не прошёл проверку${s.browser?' · открыта копия браузера':''}`:s.browser?'открыта копия браузера':'рабочий JS ещё не установлен';
        $(`backup-source-${k}`).textContent=text+(recoveryFlags.has(k)?' · есть другая версия':'');
      }
      for(const b of pane.querySelectorAll('[data-recover],[data-discard]'))b.hidden=!recoveryFlags.has(b.dataset.recover||b.dataset.discard);
      for(const row of pane.querySelectorAll('.backup-recovery'))row.hidden=!row.querySelector('button:not([hidden])');
    }
    async function refresh(){
      if(demo)return;
      await Promise.all(keys.map(async k=>{
        try{const s=await(k==='notes'?ReliefKnowledge.source():rpc(k==='tasks'?'source':'contacts-source'));sources[k]=s;if(s.recovery)recoveryFlags.add(k);else recoveryFlags.delete(k);}
        catch(error){sources[k]={error:error.message};}
      }));paint();
    }
    function remember(){try{if(!demo)localStorage.setItem(key,JSON.stringify(stored));}catch{}}
    function changed(k){revisions[k]++;dirty.add(k);stored[k]=true;remember();paint();if(!pane.hidden)refresh();}
    function clearReview(){pending=null;if(details.open)details.close();$('backup-diff').replaceChildren();$('backup-review-warning').textContent='';}
    function showDiff(summary,knowledge,fromBrowser){
      const D=ReliefBackupDiff, groups=[];
      if(summary){
        for(const [key,label] of [['tasks','Задачи'],['contacts','Контакты']])groups.push(D.section(label,summary.before[key],summary.after[key]));
        if(summary.before.taskTypes?.length||summary.after.taskTypes?.length)groups.push(D.section('Пользовательские типы задач',summary.before.taskTypes||[],summary.after.taskTypes||[]));
        const projectRows=data=>(data.projects||[]).map(name=>({id:name,name}));
        if(summary.before.projects?.length||summary.after.projects?.length)groups.push(D.section('Справочник проектов',projectRows(summary.before),projectRows(summary.after)));
      }
      if(knowledge)groups.push(D.section('Памятки',knowledge.before,knowledge.after));
      D.render($('backup-diff'),groups,'Сейчас',fromBrowser?'Из браузера':'После загрузки');
      if(!details.open)details.showModal();
    }
    function setBusy(value){busy=value;pane.setAttribute('aria-busy',String(value));for(const control of pane.querySelectorAll('button,input'))control.disabled=value||demo&&Boolean(control.dataset.js);}
    function saveFile(raw,name,type='application/json'){
      const uri=URL.createObjectURL(new Blob([raw],{type}));
      const a=document.createElement('a');a.href=uri;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(uri),30000);
    }
    async function exportCopy(scope){
      const take=scope==='all'?keys:[scope], start={...revisions};
      const saved=take.some(k=>k!=='notes')?rpc('read').then(result=>result.data):null;
      const jobs=take.map(k=>k==='notes'?ReliefKnowledge.snapshot():saved.then(data=>k==='contacts'?ReliefContacts.archive(data.contacts):scope==='all'?diskTasks(data):data));
      const data=Object.fromEntries((await Promise.all(jobs)).map((value,i)=>[take[i],value]));
      if(data.tasks&&new Blob([JSON.stringify(data.tasks)]).size>taskLimit)throw Error('Снимок задач слишком велик для восстановления. Уменьшите объём вложений.');
      if(data.notes&&new Blob([JSON.stringify(data.notes)]).size>ReliefKnowledgeStore.backupLimit)throw Error('Снимок памяток слишком велик для восстановления. Уменьшите объём вложений.');
      const now=new Date(), stamp=now.toISOString().slice(0,19).replace(/:/g,'-');
      const raw=pretty(scope==='all'?{format,mode:demo?'demo':'work',created:now.toISOString(),...data}:data[scope])+'\n';
      const name=`relief-${scope==='all'?'backup':scope}-${stamp}.json`;
      if(new Blob([raw]).size>taskLimit+ReliefKnowledgeStore.backupLimit+1024)throw Error('Общая копия слишком велика. Выгрузите наборы отдельно.');
      saveFile(raw,name);
      for(const k of take)if(revisions[k]===start[k]){dirty.delete(k);stored[k]=false;}
      exported=true;remember();paint();notice.textContent=`Загрузка начата: ${name}. Проверьте файл в «Загрузках» и перенесите его в папку резервных копий.`;
    }
    async function exportJS(k){
      if(k==='display-settings'){
        saveFile(ReliefDisplaySettings.script(),'display-settings.js','text/javascript');
        notice.textContent='Скачан display-settings.js. Замените одноимённый файл в папке data/ и обновите страницу.';
        return;
      }
      let data;
      if(k==='notes')data=await ReliefKnowledge.snapshot();
      else {const {data:state}=await rpc('read');data=k==='tasks'?diskTasks(state):ReliefContacts.archive(state.contacts);}
      const payload=pretty(data), limit=k==='tasks'?taskLimit:ReliefKnowledgeStore.backupLimit;
      if(new Blob([payload]).size>limit) throw Error('Снимок слишком велик. Уменьшите объём вложений.');
      saveFile(`window.${globals[k]} = ${payload};\n`,names[k],'text/javascript');
      notice.textContent=`Загрузка начата: ${names[k]}. Замените одноимённый файл в папке data/ рядом с index.html и перезагрузите страницу. Скачивание само по себе файл сайта не обновляет.`;
    }
    async function inspect(file){
      if(file.size>taskLimit+ReliefKnowledgeStore.backupLimit+1024)throw Error('Файл слишком велик.');
      const raw=await file.text();
      if(/^\s*window\.RELIEF_DISPLAY_SETTINGS\s*=/.test(raw))throw Error('Настройки показа устанавливаются заменой data/display-settings.js. Затем обновите страницу.');
      let value;
      let payload=raw;
      const wrapper=/^window\.RELIEF_(?:TASKS|NOTES|CONTACTS)_FILE = ([\s\S]+);\s*$/.exec(raw);
      if(wrapper)payload=wrapper[1];
      try{value=JSON.parse(payload);}catch{if(wrapper||!/\.js$/i.test(file.name))throw Error('Это не JSON.');}
      let tasks,notes,contacts;
      if(value?.format===format){
        if(value.mode!==(demo?'demo':'work'))throw Error('Откройте соответствующий режим: рабочие и демонстрационные копии не смешиваются.');
        if(!value.tasks||!value.notes)throw Error('В общей копии отсутствует один из наборов.');
        tasks=JSON.stringify(value.tasks);notes=JSON.stringify(value.notes);if(value.contacts)contacts=JSON.stringify(value.contacts);
      }else if(value?.format==='relief-knowledge-v1')notes=payload;
      else if(value?.format==='relief-contacts-v1')contacts=payload;
      else tasks=payload;
      if(tasks&&new Blob([tasks]).size>taskLimit)throw Error('Снимок задач слишком велик.');
      if(notes&&new Blob([notes]).size>ReliefKnowledgeStore.backupLimit)throw Error('Снимок памяток слишком велик.');
      const [summary,knowledge]=await Promise.all([tasks||contacts?rpc('validate',tasks,contacts):null,notes?ReliefKnowledge.prepareRestore(notes):null]);
      if(pane.hidden)return;
      pending={tasks,notes,contacts};
      $('backup-review-name').textContent=file.name;
      $('backup-review-tasks').textContent=tasks?(contacts||!value?.contactsExternal?`Заменит текущие задачи и контакты: ${summary.tasks} задач, ${summary.contacts} контактов.`:`Заменит задачи: ${summary.tasks}. Справочник не изменится.`):contacts?`Заменит справочник: ${summary.contacts} контактов. Задачи не изменятся.`:'Задачи и контакты не изменятся.';
      $('backup-review-notes').textContent=knowledge?`Объединит памятки: в файле ${knowledge.count} записей. По одному ID останется более свежая версия. Прочие записи не удаляются.`:'Памятки не изменятся.';
      showDiff(summary,knowledge,false);
    }
    async function reviewRecovery(scope){
      const [tasks,notes,contacts]=await Promise.all([
        scope.includes('tasks')?rpc('recovery').then(r=>r.raw):null,
        scope.includes('notes')?ReliefKnowledge.recovery():null,
        scope.includes('contacts')?rpc('contacts-recovery').then(r=>r.raw):null
      ]);
      if(!tasks&&!notes&&!contacts)throw Error('Нет резервной версии.');
      const [summary,knowledge]=await Promise.all([tasks||contacts?rpc('validate',tasks,contacts):null,notes?ReliefKnowledge.prepareRestore(notes,true):null]);
      pending={tasks,notes,contacts,fromBrowser:true};
      $('backup-review-name').textContent='Резервная версия браузера';
      $('backup-review-tasks').textContent=[tasks?'Заменит текущие задачи версией из браузера.':'Задачи не изменятся.',contacts?'Заменит контакты версией из браузера.':''].join(' ');
      $('backup-review-notes').textContent=notes?'Заменит текущие памятки в сеансе версией из браузера.':'Памятки не изменятся.';
      $('backup-review-warning').textContent='Версия браузера заменит текущие данные в выбранных разделах. Чтобы обновить запуск, после восстановления замените рабочие JS.';
      showDiff(summary,knowledge,true);
    }
    async function restore(){
      const {tasks,notes,contacts,fromBrowser}=pending;clearReview();
      // Validate both before any changes; the stores cannot share one transaction.
      const knowledge=notes?await ReliefKnowledge.prepareRestore(notes,fromBrowser):null;
      let result, notesLocal=true;
      if(tasks||contacts)result=await rpc('restore',tasks,contacts);
      if(knowledge)try{notesLocal=await knowledge.apply();}catch(error){throw Error(`${tasks?'Задачи уже восстановлены. ':''}Памятки не восстановлены: ${error.message}`);}
      await refresh();
      notice.textContent=result?.local===false||!notesLocal?'Копия загружена, но часть данных осталась только в памяти. Скачайте копию до закрытия страницы.':'Восстановление завершено. Проверьте данные, затем скачайте и замените рабочие JS для обновления запуска.';
    }
    async function run(action, prefix){
      if(busy)return;
      setBusy(true);notice.textContent='Обработка файла…';
      try{await action();}catch(error){notice.textContent=`${prefix}: ${error.message}`;}
      finally{setBusy(false);if(!pane.hidden&&details.open)$('backup-cancel').focus();}
    }
    pane.addEventListener('click',e=>{
      const button=e.target.closest('button');if(!button||busy)return;
      if(button.id==='backup-help-open')$('backup-help').showModal();
      if(button.id==='backup-help-close')$('backup-help').close();
      if(button.dataset.js&&!demo)run(()=>exportJS(button.dataset.js),'Не удалось выгрузить JS');
      if(button.dataset.copy)run(()=>exportCopy(button.dataset.copy),'Не удалось выгрузить копию');
      if(button.dataset.recover){clearReview();run(()=>reviewRecovery([button.dataset.recover]),'Не удалось открыть резервную версию');}
      if(button.dataset.discard&&confirm('Оставить текущие данные и заменить отличающуюся копию в браузере? Файл на диске не изменится.')){
        const k=button.dataset.discard;clearReview();run(async()=>{const ok=k==='notes'?await ReliefKnowledge.discardRecovery():(await rpc(k==='tasks'?'discard-recovery':'contacts-discard')).local;await refresh();notice.textContent=ok?'Оставлены текущие данные. Файл на диске не изменён.':'Не удалось обновить копию в браузере.';},'Не удалось обновить резервную версию');
      }
      if(button.id==='backup-cancel')cancelReview();
      if(button.id==='backup-confirm'&&pending)run(restore,'Не удалось закончить восстановление');
    });
    function cancelReview(){clearReview();notice.textContent='Восстановление отменено. Данные не изменились.';}
    details.addEventListener('cancel',e=>{e.preventDefault();if(!busy)cancelReview();});
    input.addEventListener('change',()=>{
      const file=input.files[0];input.value='';if(!file||busy)return;
      clearReview();run(async()=>{await inspect(file);notice.textContent='';},'Не удалось прочитать копию');
    });
    document.addEventListener('relief-backup-change',e=>{notesVolatile=!e.detail.local;changed('notes');});
    document.addEventListener('relief-display-settings-change',paint);
    document.addEventListener('relief-notes-source',e=>{if(e.detail)recoverySignal('notes');});
    $('backup-dismiss').addEventListener('click',()=>{dismissed=true;paint();});
    addEventListener('beforeunload',e=>{if(!demo&&(notesVolatile||busy)){e.preventDefault();e.returnValue='';}});
    setBusy(false);paint();
    function compare(){
      clearReview();run(async()=>{await refresh();await reviewRecovery([...recoveryFlags]);},'Не удалось сравнить версии');
    }
    return {open:()=>{paint();refresh();},close:()=>{clearReview();if($('backup-help').open)$('backup-help').close();paint();},compare,changed,recoverySignal,isBusy:()=>busy,taskStatus:text=>{taskText=text;paint();}};
  }
  window.ReliefBackup={mount};
})();