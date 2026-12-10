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
  function readInstalled(){
    const stamp=`${Date.now()}-${Math.random()}`;
    const frame=document.createElement('iframe');frame.hidden=true;frame.title='Проверка рабочих файлов';
    return new Promise((resolve,reject)=>{
      const finish=(fn,result)=>{clearTimeout(timer);removeEventListener('message',receive);frame.remove();fn(result);};
      const receive=e=>{
        if(e.source!==frame.contentWindow||e.data?.kind!=='relief-installed-files'||e.data.stamp!==stamp)return;
        if(e.data.error)finish(reject,Error('Не удалось прочитать рабочие JS.'));
        else finish(resolve,e.data.files);
      };
      const timer=setTimeout(()=>finish(reject,Error('Браузер не ответил при чтении рабочих JS.')),7000);
      addEventListener('message',receive);frame.src=`backup/installed.html?check=${stamp}`;document.body.append(frame);
    });
  }
  function parseRestore(name,raw,scope,demo){
    if(!/\.json$/i.test(name))throw Error('Только JSON. Рабочий JS заменяется вручную в папке data/.');
    let value;try{value=JSON.parse(raw);}catch{throw Error('Это не JSON.');}
    let tasks,notes,contacts;
    const actual=value?.format===format?'all':value?.format==='relief-knowledge-v1'?'notes':value?.format==='relief-contacts-v1'?'contacts':value?.version===1&&Array.isArray(value.tasks)?'tasks':null;
    if(actual!==scope)throw Error('Выбран другой набор или файл неизвестного формата.');
    if(scope==='all'){
      if(value.mode!==(demo?'demo':'work'))throw Error('Откройте соответствующий режим: рабочие и демонстрационные копии не смешиваются.');
      if(!value.tasks||!value.notes)throw Error('В общей копии отсутствует один из наборов.');
      if(Object.hasOwn(value,'contacts')&&value.contacts?.format!=='relief-contacts-v1')throw Error('Контакты в общей копии повреждены.');
      tasks=JSON.stringify(value.tasks);notes=JSON.stringify(value.notes);if(value.contacts)contacts=JSON.stringify(value.contacts);
    }else if(scope==='notes')notes=raw;
    else if(scope==='contacts')contacts=raw;
    else tasks=JSON.stringify({...value,contactsExternal:true});
    return {tasks,notes,contacts};
  }
  function mount({demo,rpc}){
    const pane=$('backup-pane'), notice=$('backup-notice'), details=$('backup-review');
    const server=!demo&&window.NavigatorStore?.active?window.NavigatorStore:null;
    const keys=Object.keys(labels), instructionsKey='relief-backup-js-downloads-v1:'+location.pathname;
    const filenames=[...Object.values(names),'links.js','display-settings.js'];
    const downloaded=new Set();
    try{for(const f of JSON.parse(sessionStorage.getItem(instructionsKey)||'[]'))if(filenames.includes(f))downloaded.add(f);}catch{}
    let busy=false, pending=null, taskText='', notesVolatile=false, linksChanged=false, linksReady=false, refreshing=0;
    const sources={}, recoveryFlags=new Set();
    let dismissed=false;
    function recoverySignal(k){recoveryFlags.add(k);paint();}
    function paint(){
      if(server){
        $('backup-state').textContent='Рабочие данные хранятся на локальном сервере';
        $('backup-local').textContent=taskText;
        return;
      }
      $('backup-start-alert').hidden=demo||dismissed||!pane.hidden||!recoveryFlags.size;
      const diskChanges=keys.filter(k=>sources[k]?.different&&sources[k].file!=='invalid');
      const settings=window.ReliefDisplaySettings, settingsChanged=!demo&&settings.changed();
      const settingsMarker=$('backup-update-display-settings');
      settingsMarker.hidden=!settingsChanged;
      settingsMarker.parentElement.toggleAttribute('data-needs-update',settingsChanged);
      $('backup-source-display-settings').textContent=demo?'JS недоступен в демо':settingsChanged?'Есть настройки, которых нет в JS':settings.installed?'Совпадают с файлом на диске':'Стандартные настройки';
      for(const k of keys){
        const marker=$(`backup-update-${k}`);
        const update=!demo&&diskChanges.includes(k);
        marker.hidden=!update;
        marker.parentElement.toggleAttribute('data-needs-update',update);
      }
      const warning=!demo&&(settingsChanged||linksChanged||diskChanges.length>0||recoveryFlags.size>0);
      $('backup-nav').classList.toggle('backup-warning',warning);
      $('backup-badge').hidden=!warning;
      const unchecked=!linksReady||keys.some(k=>!sources[k]||sources[k].error||sources[k].file==='invalid');
      $('backup-state').textContent=demo?'Рабочие JS недоступны в демо':warning?'Рабочие данные и JS различаются':unchecked?'Не все рабочие JS проверены':'Нет различий с рабочими JS';
      $('backup-state').classList.toggle('backup-warning',warning);
      const needsJS=[...diskChanges.map(k=>labels[k]),...(linksChanged?['Каталог ссылок']:[]),...(settingsChanged?['Настройки показа ссылок']:[])];
      $('backup-changed').textContent=!demo&&needsJS.length?`Рабочий JS не обновлён: ${needsJS.join(', ')}.`:'';
      $('backup-local').textContent=[demo?'Деморежим: изменения исчезнут при обновлении.':taskText?`Задачи: ${taskText}.`:'',notesVolatile?'Памятки только в памяти: скачайте копию до закрытия страницы.':''].filter(Boolean).join(' ');
      for(const k of keys){
        const s=sources[k];
        const text=demo?'JS недоступен в демо':!s?'проверка источника…':s.error?s.error:s.file==='invalid'?`JS не прошёл проверку${s.browser?' · открыта копия браузера':''}`:s.different?'есть правки, которых нет в JS':s.file==='file'?'загружены из JS':s.browser?'открыта копия браузера':'рабочий JS ещё не установлен';
        $(`backup-source-${k}`).textContent=text+(recoveryFlags.has(k)?' · есть другая версия':'');
      }
      for(const b of pane.querySelectorAll('[data-recover],[data-discard]'))b.hidden=!recoveryFlags.has(b.dataset.recover||b.dataset.discard);
      for(const row of pane.querySelectorAll('.backup-recovery'))row.hidden=!row.querySelector('button:not([hidden])');
    }
    async function refresh(){
      if(demo||server)return;
      const check=++refreshing;
      await Promise.all(keys.map(async k=>{
        try{const s=await(k==='notes'?ReliefKnowledge.source():rpc(k==='tasks'?'source':'contacts-source'));if(check!==refreshing)return;sources[k]=s;if(s.recovery)recoveryFlags.add(k);else recoveryFlags.delete(k);}
        catch(error){if(check===refreshing&&!sources[k])sources[k]={error:error.message};}
      }));if(check===refreshing)paint();
    }
    function paintInstructions(){
      const host=$('backup-download-instructions');host.hidden=downloaded.size===0;
      $('backup-download-list').replaceChildren(...[...downloaded].map(name=>{
        const li=document.createElement('li'), path=document.createElement('code');
        path.textContent=`data/${name}`;li.append(path);return li;
      }));
    }
    function rememberDownload(name){
      downloaded.add(name);
      try{sessionStorage.setItem(instructionsKey,JSON.stringify([...downloaded]));}catch{}
      paintInstructions();
    }
    function clearReview(){
      pending=null;if(details.open)details.close();$('backup-diff').replaceChildren();$('backup-review-warning').textContent='';
      $('backup-review-title').textContent='Сравнение перед восстановлением';$('backup-confirm').textContent='Подтвердить восстановление';
    }
    function dataGroups(summary,knowledge,suffix=''){
      const D=ReliefBackupDiff, groups=[];
      if(summary){
        for(const [key,label] of [['tasks','Задачи'],['contacts','Контакты']])if(summary.before[key])groups.push(D.section(label+suffix,summary.before[key],summary.after[key]));
        if(summary.before.taskTypes?.length||summary.after.taskTypes?.length)groups.push(D.section('Пользовательские типы задач'+suffix,summary.before.taskTypes||[],summary.after.taskTypes||[]));
        if(summary.before.taskPriorities?.length||summary.after.taskPriorities?.length)groups.push(D.section('Пользовательские приоритеты'+suffix,summary.before.taskPriorities||[],summary.after.taskPriorities||[]));
        if(summary.before.taskChannels||summary.after.taskChannels)groups.push(D.section('Каналы задач'+suffix,summary.before.taskChannels||[],summary.after.taskChannels||[]));
        for(const [field,label] of [['taskTypeNames','Названия встроенных типов'],['taskPriorityNames','Названия встроенных приоритетов']]){
          const names=data=>Object.entries(data[field]||{}).map(([id,name])=>({id,name}));
          if(summary.before[field]||summary.after[field])groups.push(D.section(label+suffix,names(summary.before),names(summary.after)));
        }
        for(const [field,label] of [['hiddenTaskTypes','Скрытые типы задач'],['hiddenTaskPriorities','Скрытые приоритеты'],['noteTopics','Темы памяток']]){
          if(summary.before[field]||summary.after[field]){
            const rows=data=>(data[field]??(field==='noteTopics'?['Герои продаж']:[])).map(name=>({id:name,name}));
            groups.push(D.section(label+suffix,rows(summary.before),rows(summary.after)));
          }
        }
        const projectRows=data=>(data.projects||[]).map(name=>({id:name,name}));
        if(summary.before.projects?.length||summary.after.projects?.length)groups.push(D.section('Справочник проектов'+suffix,projectRows(summary.before),projectRows(summary.after)));
      }
      if(knowledge)groups.push(D.section('Памятки'+suffix,knowledge.before,knowledge.after));
      return groups;
    }
    function showDiff(summary,knowledge,fromBrowser){
      ReliefBackupDiff.render($('backup-diff'),dataGroups(summary,knowledge),'Сейчас',fromBrowser?'Из браузера':'После загрузки');
      if(!details.open)details.showModal();
    }
    function setBusy(value){busy=value;pane.setAttribute('aria-busy',String(value));for(const control of pane.querySelectorAll('button,input'))control.disabled=value||demo&&(Boolean(control.dataset.js)||control.id==='backup-reread')||control.id==='backup-links-download'&&!linksReady;}
    function saveFile(raw,name,type='application/json'){
      const uri=URL.createObjectURL(new Blob([raw],{type}));
      const a=document.createElement('a');a.href=uri;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(uri),30000);
    }
    async function exportCopy(scope){
      const take=scope==='all'?keys:[scope];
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
      notice.textContent=`Загрузка начата: ${name}. Проверьте файл в «Загрузках» и перенесите его в папку резервных копий.`;
    }
    async function exportJS(k){
      if(k==='display-settings'){
        saveFile(ReliefDisplaySettings.script(),'display-settings.js','text/javascript');
        rememberDownload('display-settings.js');notice.textContent='Загрузка начата: display-settings.js.';
        return;
      }
      let data;
      if(k==='notes')data=await ReliefKnowledge.snapshot();
      else {const {data:state}=await rpc('read');data=k==='tasks'?diskTasks(state):ReliefContacts.archive(state.contacts);}
      const payload=pretty(data), limit=k==='tasks'?taskLimit:ReliefKnowledgeStore.backupLimit;
      if(new Blob([payload]).size>limit) throw Error('Снимок слишком велик. Уменьшите объём вложений.');
      saveFile(`window.${globals[k]} = ${payload};\n`,names[k],'text/javascript');
      rememberDownload(names[k]);notice.textContent=`Загрузка начата: ${names[k]}.`;
    }
    async function inspect(file,scope){
      if(file.size>taskLimit+ReliefKnowledgeStore.backupLimit+1024)throw Error('Файл слишком велик.');
      const {tasks,notes,contacts}=parseRestore(file.name,await file.text(),scope,demo);
      if(tasks&&new Blob([tasks]).size>taskLimit)throw Error('Снимок задач слишком велик.');
      if(notes&&new Blob([notes]).size>ReliefKnowledgeStore.backupLimit)throw Error('Снимок памяток слишком велик.');
      const [summary,knowledge]=await Promise.all([tasks||contacts?rpc('validate',tasks,contacts):null,notes?ReliefKnowledge.prepareRestore(notes):null]);
      if(pane.hidden)return;
      pending={tasks,notes,contacts};
      $('backup-review-name').textContent=file.name;
      $('backup-review-tasks').textContent=tasks?(contacts||!JSON.parse(tasks).contactsExternal?`Заменит текущие задачи и контакты: ${summary.tasks} задач, ${summary.contacts} контактов.`:`Заменит задачи: ${summary.tasks}. Справочник не изменится.`):contacts?`Заменит справочник: ${summary.contacts} контактов. Задачи не изменятся.`:'Задачи и контакты не изменятся.';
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
    function localDraftCheck(){
      if(ReliefKnowledge.hasDraft())throw Error('Сначала сохраните или отмените черновик памятки.');
      if(window.RP?.admin?.hasLinksDraft?.())throw Error('Сначала сохраните или отмените черновик ссылки.');
    }
    async function rereadPreview(){
      localDraftCheck();await rpc('draft-check');
      const files=await readInstalled();
      const fixed={...names,links:'links.js',settings:'display-settings.js'};
      const failed=Object.keys(fixed).filter(k=>files[k]===undefined).map(k=>fixed[k]);
      if(failed.length)throw Error(`Не прочитаны: ${failed.join(', ')}. Данные не изменились.`);
      const tasks=files.tasks===null?null:JSON.stringify(files.tasks),contacts=files.contacts===null?null:JSON.stringify(files.contacts);
      const [summary,knowledge]=await Promise.all([tasks||contacts?rpc('reread-preview',tasks,contacts):null,files.notes===null?null:ReliefKnowledge.prepareInstalled(JSON.stringify(files.notes))]);
      const links=RP.admin.backupLinks(files.links), settings=files.settings===null?null:ReliefDisplaySettings.prepareInstalled(files.settings);
      const D=ReliefBackupDiff, groups=dataGroups(summary,knowledge);
      if(summary?.savedTasks)groups.push(...dataGroups({before:{...summary.savedTasks,contacts:null},after:summary.after},null,' · копия браузера'));
      if(summary?.savedContacts)groups.push(D.section('Контакты · копия браузера',summary.savedContacts,summary.after.contacts));
      if(knowledge?.saved)groups.push(D.section('Памятки · копия браузера',knowledge.saved,knowledge.after));
      const namedRows=(before,after,excluded)=>{
        const fields=new Set([...Object.keys(before),...Object.keys(after)]);
        return [before,after].map(data=>[...fields].filter(k=>!excluded.includes(k)).map(k=>({id:k,value:Object.hasOwn(data,k)?data[k]:undefined})));
      };
      groups.push(D.section('Каталог ссылок',links.before.links,links.after.links),D.section('Разделы ссылок',links.before.sections,links.after.sections),
        D.section('Прочие данные каталога',...namedRows(links.before,links.after,['links','sections'])));
      if(links.saved)groups.push(D.section('Каталог ссылок · копия браузера',links.saved.links,links.after.links),
        D.section('Разделы ссылок · копия браузера',links.saved.sections,links.after.sections),
        D.section('Прочие данные каталога · копия браузера',...namedRows(links.saved,links.after,['links','sections'])));
      if(settings)groups.push(D.section('Настройки показа ссылок',...namedRows(settings.before,settings.after,[])));
      return {kind:'reread',files,tasks,contacts,summary,knowledge,links,settings,groups};
    }
    async function reviewReread(){
      const review=await rereadPreview();pending=review;
      $('backup-review-title').textContent='Сравнение перед перечитыванием JS';
      $('backup-confirm').textContent='Перечитать JS и отбросить отличия';
      $('backup-review-name').textContent='Установленные файлы в data/';
      const updates=review.groups.filter(g=>g.added.length||g.removed.length||g.changed.length||g.reordered);
      $('backup-review-tasks').textContent=updates.length?`Различия: ${updates.map(g=>g.title).join(', ')}.`:'Различий в установленных снимках нет.';
      $('backup-review-notes').textContent='Наборы без установленного снимка не заменяются.';
      $('backup-review-warning').textContent=updates.length?'Перечитывание заменит отличающиеся данные и резервные версии браузера содержимым JS. Если нужны эти правки, отмените перечитывание и скачайте копию.':'';
      const host=$('backup-diff'), D=ReliefBackupDiff;
      const active=review.groups.filter(g=>!g.title.endsWith(' · копия браузера')), saved=review.groups.filter(g=>g.title.endsWith(' · копия браузера'));
      D.render(host,active,'Сейчас','Из JS');
      if(saved.length){const extra=document.createElement('div');D.render(extra,saved,'Копия браузера','Из JS');host.append(extra);}
      details.showModal();
    }
    async function applyReread(){
      const previous=pending;
      let next;try{next=await rereadPreview();}catch(error){clearReview();throw error;}
      if(!ReliefBackupDiff.equal(previous.files,next.files)||!ReliefBackupDiff.equal(previous.groups,next.groups)){
        clearReview();throw Error('Файлы или данные изменились во время сравнения. Откройте сравнение ещё раз.');
      }
      clearReview();
      const done=[];
      try{
        if(next.tasks||next.contacts){const result=await rpc('reread-apply',next.tasks,next.contacts);done.push('задачи и контакты');if(!result.local)throw Error('часть данных осталась только в памяти или в неразобранной резервной копии.');}
        if(next.knowledge){await next.knowledge.apply();done.push('памятки');}
        next.links.apply();done.push('каталог ссылок');
        if(next.settings){next.settings.apply();done.push('настройки показа');}
      }catch(error){throw Error(`${done.length?`Уже обработаны: ${done.join(', ')}. `:''}${error.message}`);}
      finally{await refresh();}
      notice.textContent='Рабочие JS перечитаны.';
      if(next.settings?.different){
        try{sessionStorage.setItem(instructionsKey+':reloaded','1');}catch{}
        location.hash='backup';setTimeout(()=>location.reload(),0);
      }
    }
    async function restore(){
      const {tasks,notes,contacts,fromBrowser}=pending;clearReview();
      // Validate both before any changes; the stores cannot share one transaction.
      const knowledge=notes?await ReliefKnowledge.prepareRestore(notes,fromBrowser):null;
      let result, notesLocal=true;
      if(tasks||contacts)result=await rpc('restore',tasks,contacts);
      if(knowledge)try{notesLocal=await knowledge.apply();}catch(error){throw Error(`${tasks?'Задачи уже восстановлены. ':''}Памятки не восстановлены: ${error.message}`);}
      await refresh();
      notice.textContent=result?.local===false||!notesLocal?'Копия загружена, но запись не подтверждена. Скачайте копию до закрытия страницы.':server?'Восстановление завершено. Данные сохранены в серверном JSON.':'Восстановление завершено.';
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
      if(button.id==='backup-reread'&&!demo){clearReview();run(async()=>{await reviewReread();notice.textContent='';},'Не удалось перечитать JS');}
      if(button.dataset.js&&!demo)run(()=>exportJS(button.dataset.js),'Не удалось выгрузить JS');
      if(button.dataset.copy)run(()=>exportCopy(button.dataset.copy),'Не удалось выгрузить копию');
      if(button.dataset.recover){clearReview();run(()=>reviewRecovery([button.dataset.recover]),'Не удалось открыть резервную версию');}
      if(button.dataset.discard&&confirm('Оставить текущие данные и заменить отличающуюся копию в браузере? Файл на диске не изменится.')){
        const k=button.dataset.discard;clearReview();run(async()=>{const ok=k==='notes'?await ReliefKnowledge.discardRecovery():(await rpc(k==='tasks'?'discard-recovery':'contacts-discard')).local;await refresh();notice.textContent=ok?'Оставлены текущие данные. Файл на диске не изменён.':'Не удалось обновить копию в браузере.';},'Не удалось обновить резервную версию');
      }
      if(button.id==='backup-cancel')cancelReview();
      if(button.id==='backup-confirm'&&pending)pending.kind==='reread'?run(applyReread,'Не удалось перечитать JS'):run(restore,'Не удалось закончить восстановление');
    });
    function cancelReview(){const reread=pending?.kind==='reread';clearReview();notice.textContent=`${reread?'Перечитывание отменено':'Восстановление отменено'}. Данные не изменились.`;}
    details.addEventListener('cancel',e=>{e.preventDefault();if(!busy)cancelReview();});
    for(const input of pane.querySelectorAll('[data-restore]'))input.addEventListener('change',()=>{
      const file=input.files[0];input.value='';if(!file||busy)return;
      clearReview();run(async()=>{await inspect(file,input.dataset.restore);notice.textContent='';},'Не удалось прочитать копию');
    });
    document.addEventListener('relief-backup-change',e=>{notesVolatile=!e.detail.local;refresh();});
    document.addEventListener('relief-display-settings-change',paint);
    document.addEventListener('relief-notes-source',e=>{if(e.detail)recoverySignal('notes');});
    $('backup-dismiss').addEventListener('click',()=>{dismissed=true;paint();});
    addEventListener('beforeunload',e=>{if(!demo&&(notesVolatile||busy)){e.preventDefault();e.returnValue='';}});
    setBusy(false);paint();paintInstructions();
    try{if(sessionStorage.getItem(instructionsKey+':reloaded')){sessionStorage.removeItem(instructionsKey+':reloaded');notice.textContent='Рабочие JS перечитаны.';}}catch{}
    function compare(){
      clearReview();run(async()=>{await refresh();await reviewRecovery([...recoveryFlags]);},'Не удалось сравнить версии');
    }
    return {open:()=>{paint();refresh();},close:()=>{clearReview();if($('backup-help').open)$('backup-help').close();paint();},compare,changed:refresh,recoverySignal,rememberDownload,linksStatus:(changed,ready)=>{linksChanged=changed;linksReady=ready;$('backup-links-download').disabled=busy||!ready;paint();},isBusy:()=>busy,taskStatus:text=>{taskText=text;paint();}};
  }
  window.ReliefBackup={mount,parseRestore};
})();