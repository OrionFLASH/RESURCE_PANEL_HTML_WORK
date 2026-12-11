(function () {
  'use strict';
  if(window.parent===window) {
    location.replace(location.hash.startsWith('#demo')?'../index.html?mode=demo'+location.hash:'../index.html#tasks');
    return;
  }
  const M = TaskModel, V = TaskViews, S = TaskStatistics, C = TaskMixed, K = WorkspaceCalendar, T = WorkspaceTimeline, { esc, opt } = V;
  const W=M.work, WV=ReliefWorkViews;
  setInterval(()=>{
    const now=Date.now();
    for(const clock of document.querySelectorAll('[data-work-anchor]')){
      const format=clock.hasAttribute('data-interval-duration')?WV.intervalDuration:WV.duration;
      clock.textContent=format(Number(clock.dataset.workBase)+Math.max(0,now-Number(clock.dataset.workAnchor))*Number(clock.dataset.workRate||1));
    }
    const dialog=document.querySelector('#work-dialog[open]');
    if(dialog)WV.refreshIntervalFields(dialog,now);
    WV.refreshStageDelays(now);
  },1000);
  const Settings=TaskSettings;
  let settingsSection='people', editingSetting=null;
  let topicUsage, settingsSaving=false;
  const definitions = [...V.definitions,['settings','⚙','Настройки задач','Справочники для задач и памяток.'],['statistics','▥','Статистика','Движение задач, проекты, сроки, зависимости и люди — в одном месте.']];
  const $ = s => document.querySelector(s);
  const memoryKey = 'routes.workspace-v1.snapshot', channel = 'routes-relief-v2';
  const demoEntries = ['#demo','#demo-statistics'];
  const initialHash = location.hash, sandbox = demoEntries.includes(initialHash);
  let server, serverDocument;
  // Portable frames can be opaque-origin; use their existing messaging and storage only.
  if(!sandbox&&/^https?:$/.test(location.protocol))try{
    const parent=window.parent;
    if(parent.location.origin===location.origin&&parent.NavigatorStore?.active){server=parent.NavigatorStore;serverDocument=parent.document;}
  }catch{}
  if(!sandbox&&!server){location.replace('../server-required.html');return;}

  addEventListener('pageshow', e=>{ if(e.persisted && sandbox) location.reload(); });
  addEventListener('hashchange', () => {
    if (location.hash !== initialHash && (location.hash === '' || demoEntries.includes(location.hash))) location.reload();
  });

  const ui = { shownLanes: new Set(), mapStages: V.defaultMapStages() }, statisticFilters = {}, dashboardOpened={};
  const laneToggles = document.querySelectorAll('[data-board-lane]');
  let origin={view:'board',scroll:0}, savedForm='', savedFiles='', awaitingView='';
  const removedDraftStages=new Set();
  let dashboardProject='';
  const selections = new Map(), statTriggers = new WeakMap();
  const blank=()=>({version:1,sample:false,tasks:[],contacts:[]});
  let state = sandbox?WorkspaceDemo.create():blank(), view = initialHash==='#demo-statistics'?'statistics':'board', draft, toastTimer, generation = 0, pendingFiles = 0;
  let db, localRaw, pendingWrites = 0, writes = Promise.resolve(), unsaved = false, confirmedModeExit = false;
  let taskFileStatus='missing', taskRecovery=null, taskFileRaw='', invalidServerTasks=false;
  const People=ReliefContacts, contactsKey='relief-contacts-recovery-v1';
  let diskContacts=null, cachedContacts=null, contactRecovery=null, contactFileStatus='missing', pendingDiskTasks=null;
  if(!sandbox) {
    try{if(window.RELIEF_CONTACTS_FILE!=null){diskContacts=People.decode(JSON.stringify(window.RELIEF_CONTACTS_FILE));contactFileStatus='file';}else if(window.RELIEF_CONTACTS_FILE===undefined)contactFileStatus='invalid';}catch{contactFileStatus='invalid';}
    if(!server)try{const raw=localStorage.getItem(contactsKey);if(raw)cachedContacts=People.decode(raw);}catch{}
  }
  const contactsJSON=rows=>JSON.stringify(People.archive(rows));
  // Compare exported datasets, not object insertion order or optional empty directories.
  const taskJSON=s=>JSON.stringify({tasks:s.tasks,taskTypes:s.taskTypes||[],projects:s.projects||[],taskPriorities:s.taskPriorities||[],hiddenTaskTypes:s.hiddenTaskTypes||[],hiddenTaskPriorities:s.hiddenTaskPriorities||[],noteTopics:s.noteTopics??null,taskChannels:s.taskChannels??null,taskTypeNames:s.taskTypeNames||{},taskPriorityNames:s.taskPriorityNames||{}},(_,v)=>
    v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  const hasTaskData=s=>Boolean(s.tasks.length||s.taskTypes?.length||s.projects?.length||s.taskPriorities?.length||s.hiddenTaskTypes?.length||s.hiddenTaskPriorities?.length||s.noteTopics||s.taskChannels||Object.keys(s.taskTypeNames||{}).length||Object.keys(s.taskPriorityNames||{}).length);
  try {
    const raw = !sandbox && !server && localStorage.getItem(memoryKey);
    if (raw) { state = M.decode(raw); localRaw = raw; }

  } catch (_) { $('#storage').textContent = 'Автосохранение недоступно'; }
  if(!sandbox)try {
    const data=window.RELIEF_TASKS_FILE ?? (typeof TASKS_SNAPSHOT==='undefined'?null:TASKS_SNAPSHOT);
    if(data!==null){
      if(data.contactsExternal)pendingDiskTasks=data;
      const candidate=M.decode(M.encode(diskContacts?{...data,contacts:diskContacts}:data.contactsExternal?{...data,contacts:cachedContacts||state.contacts}:data));
      if(candidate.sample)throw Error('Демофайл');
      delete candidate.contactsExternal;
      state=candidate;taskFileRaw=taskJSON(candidate);taskFileStatus='file';
      pendingDiskTasks=null;
    } else if(window.RELIEF_TASKS_FILE===undefined) taskFileStatus='invalid';
  }catch{taskFileStatus='invalid';}
  for(const id of ['utility','quick-dialog']) $(`#${id}`).insertAdjacentHTML('beforeend','<div class="dialog-notice" role="status"></div>');
  const alert = text => {
    const notice = $('#utility').open ? $('#utility .dialog-notice') : $('#quick-dialog').open ? $('#quick-dialog .dialog-notice') : $('#notice');
    document.querySelectorAll('#notice,.dialog-notice').forEach(x=>{ if(x!==notice)x.textContent=''; });
    notice.textContent=text; clearTimeout(toastTimer); toastTimer=setTimeout(()=>{ notice.textContent=''; },5500);
  };
  function openDatabase() {
    return new Promise((resolve,reject)=>{
      const request=indexedDB.open('routes-workspace-v1',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('snapshot');
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
      request.onblocked=()=>reject(Error('Хранилище заблокировано.'));
    });
  }
  function transact(mode, perform) {
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('snapshot',mode), op=perform(tx.objectStore('snapshot'));
      tx.oncomplete=()=>resolve(op.result); tx.onabort=()=>reject(tx.error); tx.onerror=()=>reject(tx.error);
    });
  }
  function persist(raw) {
    if(sandbox) return;
    if(server)return server.save('tasks',JSON.parse(raw));
    if(taskRecovery){unsaved=true;$('#storage').textContent='Только в памяти · сначала разберите резервную версию задач';return;}
    pendingWrites++; $('#storage').textContent='Сохраняется…';
    writes=writes.then(async()=>{
      try {
        if(!db) throw Error('IndexedDB недоступна.');
        await transact('readwrite',store=>store.put(raw,'main'));
        try { localStorage.removeItem(memoryKey); } catch (_) {}
        unsaved=false;
      } catch (_) {
        try { localStorage.setItem(memoryKey,raw); unsaved=false; }
        catch (_) { unsaved=true; }
      } finally {
        if(--pendingWrites===0) $('#storage').textContent=unsaved?'Только в памяти · выгрузите копию':'Сохранено локально';
      }
    });
  }
  addEventListener('beforeunload',e=>{
    const confirmed=confirmedModeExit;
    confirmedModeExit=false;
    if(server)journalEditor();
    if(unsaved || pendingWrites || (server?.status().atRisk) || (!confirmed && dirtyEditor())) { e.preventDefault(); e.returnValue=''; }
  });
  function commit(next,deriveStages=true,directoryWrite=null) {
    if(invalidServerTasks){alert('Снимок задач на сервере не читается. Восстановите его из резервной копии.');return false;}
    const priorFollowups=directoryWrite?null:new Map(state.tasks.filter(t=>t.meetingOrigin?.agreements).map(t=>[t.id,t]));
    if(priorFollowups)for(const t of next.tasks)if(t.meetingOrigin?.agreements&&!t.deleted){
      const prior=priorFollowups.get(t.id);
      M.syncFollowupTeam(t,prior?M.followupAgreements(prior):[]);
    }
    if(deriveStages)syncStages(next);
    let raw;
    try { raw = M.encode(next); M.decode(raw); } catch (e) { alert(e.message); return false; }
    if(server&&!(directoryWrite??persist)(raw)){alert('Сохранение недоступно до завершения переноса. Ваши изменения не приняты.');return false;}
    const peopleChanged=next.contacts!==state.contacts&&contactsJSON(next.contacts)!==contactsJSON(state.contacts);
    const tasksChanged=Boolean(directoryWrite)||taskJSON(next)!==taskJSON(state);
    state = next;
    if(peopleChanged&&!server&&!sandbox&&!contactRecovery)try{localStorage.setItem(contactsKey,contactsJSON(state.contacts));}catch{}
    if(initialized&&peopleChanged)send({backupChanged:'contacts'});
    if(initialized&&tasksChanged)send({backupChanged:'tasks',knowledgeTasks:sandbox?linkedKnowledgeTasks():undefined});
    if(!server)persist(raw);
    render();
    return true;
  }
  const linkedKnowledgeTasks=()=>state.tasks.filter(t=>t.knowledgeOrigin).map(({id,title,knowledgeOrigin})=>({id,title,knowledgeOrigin}));
  const get = (id, s = state) => s.tasks.find(t=>t.id===id);
  function change(id, mutate) {
    const next = structuredClone(state), t = get(id,next);
    if (!t || mutate(t,next) === false) return false;
    return commit(next);
  }


  const event = (kind,text) => ({at:Date.now(),kind,text});
  const assignmentKinds = {sent:'Кому отправлено',wait:'От кого ждём'};
  const assignmentStatuses = {open:'Открыто',done:'Выполнено'};
  const standaloneExpectation = t => !t.waitFor ? t.expect : '';
  function searchVisible() {
    const q = $('#search').value.trim().toLocaleLowerCase('ru'), stage = ['board','map'].includes(view)?'':$('#stage-filter').value;
    const people = q ? new Map(state.contacts.map(p=>[p.id,p.name])) : null;
    const planning=view==='calendar'||view==='timeline';
    return state.tasks.filter(t=>(!planning||!t.deleted) && (!stage || t.stage===stage) && (!q || [t.title,t.context,t.project,t.done,t.next,standaloneExpectation(t),t.notes,
      ...M.senders(t).map(id=>people.get(id)),...M.teamMembers(t).map(id=>people.get(id)),...M.assignments(t).flatMap(a=>[people.get(a.person),a.text])].join(' ').toLocaleLowerCase('ru').includes(q)));
  }
  const localDay = date => M.day(date.getTime() - date.getTimezoneOffset() * 60000);
  function syncStages(snapshot,now=Date.now()) {
    const today=W.dateKey(new Date(now));
    for(const t of snapshot.tasks)M.move(t,W.lanes(t,today,now)[0],now);
  }
  let lastStageCheck;
  function refreshStages() {
    if(!initialized)return;
    const now=Date.now(),today=W.dateKey(new Date(now));
    const previous=lastStageCheck;
    lastStageCheck=now;
    if(state.tasks.some(t=>W.lanes(t,today,now)[0]!==t.stage)){
      if(server){state=structuredClone(state);syncStages(state,now);render();}
      else commit(structuredClone(state));
    }
    else if(view==='calendar'&&(previous===undefined||W.dateKey(new Date(previous))!==today))render();
    else if(view==='board'&&(previous===undefined||W.dateKey(new Date(previous))!==today||
      state.tasks.some(t=>W.lanes(t,today,previous).join()!==W.lanes(t,today,now).join())))render();
    refreshReminder();
  }
  setInterval(refreshStages,15000);
  document.addEventListener('visibilitychange',refreshStages);
  addEventListener('focus',refreshStages);
  const boardFilters=WorkspaceBoardFilters.mount({panel:$('#task-filters'),trigger:$('#board-filter-button'),chips:$('#board-filter-chips'),
    getData:()=>({all:state.tasks,people:state.contacts,types:M.typeChoices(state),priorities:M.priorityChoices(state),channels:M.channelChoices(state),projects:state.projects||[],today:localDay(new Date())}),render,onToggle:boardFiltersOpen=>send({boardFiltersOpen})});
  function visible() {
    const base=searchVisible();
    return view==='board'?boardFilters.filter(base):base;
  }
  function makeContext(tasks=visible()) {
    const date=new Date();
    return {tasks,filterCancelled:view==='board'&&boardFilters.showsCancelled(),all:state.tasks,ui,people:state.contacts,priorities:M.priorityChoices(state),priorityNames:state.taskPriorityNames,channelMap:Object.fromEntries(M.channelEntries(state).map(row=>[row.id,row])),today:localDay(date),now:date.getTime()};
  }
  function dashboardContext(context=makeContext()) {
    if(dashboardProject && !context.all.some(t=>(t.project||'Без проекта')===dashboardProject)) dashboardProject='';
    return {...context,ui:{...ui,project:''},tasks:context.tasks.filter(t=>!dashboardProject||(t.project||'Без проекта')===dashboardProject)};
  }
  const hideHover=WorkspaceHover.mount(target=>{
    const data=target.dataset, date=new Date();
    const ctx={today:localDay(date),now:date.getTime(),ui,people:state.contacts,priorityNames:state.taskPriorityNames};
    if(data.calendarDay) return WorkspaceHover.date(data.calendarDay,ctx);
    if(data.hoverAssignment) {
      const t=get(data.task||target.closest('[data-task-key]')?.dataset.taskKey);
      const a=t&&M.assignments(t)[Number(data.hoverAssignment)-1];
      if(a) return WorkspaceHover.assignment(a,t,ctx);
    }
    if(data.task||data.taskKey) {
      const t=get(data.task||data.taskKey);
      if(t) return WorkspaceHover.task(t,ctx);
    }
    if(data.statPick!==undefined) {
      const selection=selections.get(target.closest('[data-stat-view]')?.dataset.statView)?.[Number(data.statPick)];
      if(selection) return WorkspaceHover.detail(target.getAttribute('aria-label')||selection.title,`<p>Задач в выборке: ${selection.items.length}</p><small>Нажмите, чтобы открыть список</small>`);
    }
    if(data.drill?.startsWith('edge|')) {
      const [,before,after]=data.drill.split('|');
      const source=get(before), dependent=get(after);
      if(source&&dependent) return WorkspaceHover.detail('Зависимость задач',`<p>${esc(source.title)} → ${esc(dependent.title)}</p><div class="hover-meta">${V.badge(source.stage)} <small>${source.stage==='done'?'Предшественник выполнен':'Ожидается завершение предшественника'}</small></div>`);
    }
    if(data.hoverHint) return WorkspaceHover.detail(data.hoverHint,'');
    return '';
  });
  function render() {
    hideHover();
    queueMicrotask(refreshReminder);
    const openWork=$('#work-report')?.open;
    if(openWork!==undefined)ui.workReportOpen=openWork;
    const activeWork=$('#work-active'), activeScroll=activeWork.scrollTop;
    activeWork.innerHTML=WV.active(state.tasks);
    activeWork.scrollTop=activeScroll;
    activeWork.tabIndex=activeWork.children.length>3?0:-1;
    for(const item of document.querySelectorAll('.dashboard-report')) dashboardOpened[item.dataset.statView]=item.open;

    document.body.dataset.view=view;
    const board=view==='board';
    const now=Date.now(),today=W.dateKey(new Date(now));
    if(!board) boardFilters.close(false,{refresh:false,focus:false});
    $('#board-filter-button').hidden=!board;
    for(const toggle of laneToggles) {
      const stage=toggle.dataset.boardLane;
      toggle.hidden=!board;
      if(!board) continue;
      toggle.setAttribute('aria-pressed',String(ui.shownLanes.has(stage)));
      toggle.textContent=`${M.stages[stage]} · ${state.tasks.filter(t=>W.lanes(t,today,now).includes(stage)).length}`;
    }
    $('#stage-control').hidden=board||view==='map';
    mapStageFilter.hidden=view!=='map';
    if(!board) $('#board-filter-chips').hidden=true;
    const editing=view==='editor';
    $('#editor').hidden=!editing;
    for(const selector of ['#view-title','.workspace-controls','#surface']) $(selector).hidden=editing;
    $('#drill').hidden=true;
    if(editing) {
      $('#quick').hidden=true;
      if(draft&&$('#editor-work')){
        const item=editorWorkItem();
        $('#editor-work').innerHTML=WV.panel({...item,type:$('#task-type').value},'editor',false,'',state.contacts,Boolean(get(item.id)),new Map(M.typeChoices(state)));
        const stage=$('[data-editor-stage]');if(stage)stage.innerHTML=W.lanes(item,W.dateKey(new Date())).map(V.badge).join(' ');
      }
      return;
    }
    if(view==='settings'){
      $('#quick').hidden=true; $('.workspace-controls').hidden=true;
      $('#surface').innerHTML=(window.LocalVoice?.settings()||'')+Settings.render(state,settingsSection,editingSetting,topicUsage);
      $('#surface .task-settings-panel').inert=settingsSaving;
      return;
    }
    const def = definitions.find(([id])=>id===view), base=searchVisible(), tasks=board?boardFilters.filter(base):base;
    if(board) boardFilters.update(base,tasks);
    $('#view-title').textContent=def[2];



    const dashboard=view==='statistics';
    $('#quick').hidden=dashboard;

    $('#count').hidden=dashboard;

    const context=makeContext(tasks);
    const count=view==='map'?tasks.filter(t=>V.mapStageMatches(t,context)).length:tasks.length;
    $('#count').textContent=`Задач: ${count} из ${state.tasks.length}`;
    const calendarNav=$('#calendar-nav');
    calendarNav.hidden=view!=='calendar';
    if(!calendarNav.hidden) {
      const control=document.activeElement?.closest('#calendar-nav button, #calendar-nav select');
      calendarNav.innerHTML=K.nav(context);
      if(control) {
        const [key,value]=Object.entries(control.dataset)[0];
        [...calendarNav.querySelectorAll('button,select')].find(x=>x.dataset[key]===value)?.focus({preventScroll:true});
      }
    }
    selections.clear();
    if(dashboard) {
      const analytics=dashboardContext(context);
      $('#surface').innerHTML=C.dashboard(analytics,dashboardProject,dashboardOpened,id=>statReport(id,analytics));
      $('.dashboard').insertAdjacentHTML('beforeend',WV.report(analytics,ui.workPeriod,ui.workBucket,ui.workReportOpen));
    }
    else {
      const surface=$('#surface'), scroll=view==='timeline'?T.captureScroll(surface):null;
      const backlog=surface.querySelector('[data-timeline-backlog]')?.open;
      const weekStep=document.activeElement?.closest('.calendar-week-pager [data-calendar-step]')?.dataset.calendarStep;
      const laneScroll=board?new Map([...surface.querySelectorAll('.lane-cards')].map(list=>[list.closest('.lane').dataset.stage,list.scrollTop])):null;
      surface.innerHTML=V.render(view,context);
      if(board){
        for(const list of surface.querySelectorAll('.lane-cards'))list.scrollTop=laneScroll.get(list.closest('.lane').dataset.stage)||0;
        paintBoardSelection();
      }else delete ui.boardSelection;
      if(view==='calendar') {
        K.mountMonth(surface);
        if(weekStep!==undefined) surface.querySelector(`.calendar-week-pager [data-calendar-step="${weekStep}"]`)?.focus({preventScroll:true});
      }
      if(view==='timeline') {
        T.mountScroll(surface,context,scroll);
        if(backlog!==undefined) surface.querySelector('[data-timeline-backlog]').open=backlog;
      }
    }
    $('#drill').hidden=true;
  }
  function statReport(id,context) {
    const report=S.render(id,{...context,filter:statisticFilters[id] || {}});
    selections.set(id,report.selection);
    return report;
  }
  function renderStatistics(root,context=view==='statistics'?dashboardContext():makeContext()) {
    root.querySelector('[data-report-body]').innerHTML=statReport(root.dataset.statView,context).html;
    root.querySelector('[data-stat-drill]').hidden=true;
    statTriggers.delete(root);
  }
  function statDrill(index, trigger) {
    const root=trigger.closest('[data-stat-view]'), selection=selections.get(root.dataset.statView)?.[index]; if(!selection) return;
    const drill=root.querySelector('[data-stat-drill]'), title=drill.querySelector('[data-stat-title]');
    statTriggers.set(root,trigger);
    title.textContent=selection.title;
    drill.querySelector('[data-stat-list]').innerHTML=V.list(selection.items,t=>`<p>${M.taskDue(t) ? `${V.short(M.taskDue(t))} · ` : ''}${esc(t.next || t.project)}</p>`,makeContext(selection.items));
    drill.hidden=false;
    title.focus();
  }
  $('#stage-filter').innerHTML=opt('','Все стадии')+Object.entries(M.stages).map(([id,label])=>opt(id,label)).join('');
  const mapStageFilter=document.createElement('fieldset');
  mapStageFilter.id='map-stage-filter';
  mapStageFilter.hidden=true;
  mapStageFilter.innerHTML=`<legend>Стадии задач</legend><div>${Object.entries(M.stages).map(([id,label])=>`<label><input type="checkbox" value="${id}"${ui.mapStages.has(id)?' checked':''}>${esc(label)}</label>`).join('')}</div>`;
  $('.workspace-controls .filters').after(mapStageFilter);
  mapStageFilter.addEventListener('change',e=>{
    const {value,checked}=e.target;
    if(!Object.hasOwn(M.stages,value))return;
    if(checked) ui.mapStages.add(value); else ui.mapStages.delete(value);
    render();
  });
  let initialized=false;
  const send=message=>window.parent.postMessage({channel,...message},'*');
  const status=()=>$('#storage').textContent;
  function serverStatus(){
    $('#storage').textContent=invalidServerTasks?'Не удалось прочитать задачи на локальном сервере':server.label('tasks');
  }
  if(server)serverDocument.addEventListener(server.event,serverStatus);
  addEventListener('pagehide',()=>{if(server){journalEditor();serverDocument.removeEventListener(server.event,serverStatus);}});
  addEventListener('pageshow',e=>{if(server&&e.persisted){serverDocument.addEventListener(server.event,serverStatus);serverStatus();}});
  const tokens=['canvas','surface','paper','type','sub','stroke','accent','wash','bad','good'];
  let restoringRoute=false;
  let utilityRoute=false, workFormRoute=null;
  const taskRoute=(...route)=>{if(!restoringRoute)send({routeView:view,route});};
  $('#utility').addEventListener('close',()=>{
    if($('#utility').open||!utilityRoute)return;
    utilityRoute=false;
    send({routeClosed:true,routeView:view});
  });
  function applyRoute(parts){
    if(!Array.isArray(parts))return;
    const [kind,id,stage,stageId,form]=parts;
    restoringRoute=true;
    try{
      utilityRoute=false;workFormRoute=null;
      for(const dialog of ['#work-dialog','#utility','#quick-dialog'])if($(dialog).open)$(dialog).close();
      if(kind!=='filters')boardFilters.close(false,{focus:false});
      if(kind==='task'&&get(id)){
        if(view==='editor')openTask(id,false);
        else{
          previewTask(id);
          if(stage==='stage'){
            const t=get(id),item=W.items(t).find(s=>s.id===stageId);
            if(item&&form==='edit'&&!t.deleted&&item.status!=='deleted')openWorkForm(t,'edit',item);
          }
        }
      }else if(view==='settings'&&kind==='section'&&Object.hasOwn(Settings.sections,id)){settingsSection=id;editingSetting=stage==='edit'?stageId:null;render();}
      else if(view==='people'&&kind==='person'&&state.contacts.some(p=>p.id===id)){ui.person=id;render();}
      else if(view==='board'&&kind==='lane'&&Object.hasOwn(M.stages,id)){ui.shownLanes.add(id);render();}
      else if(view==='timeline'&&kind==='date'&&M.validDay(id)){ui.timelineDate=id;render();}
      else if(view==='calendar'&&kind==='date'&&M.validDay(id)){
        ui.calendarAnchor=id;
        if(['week','month','quarter','year'].includes(stage))ui.calendarScale=stage;
        render();
        if(stage==='agenda'){utilityRoute=true;openUtility(K.dateTitle(id),K.agenda(id,makeContext()));}
      }
      else if(kind==='filters'&&view==='board'&&!$('#task-filters').open)boardFilters.open();
      else if(kind==='quick')quickTask();
      else if(kind==='help')taskHelp();
      else if(kind==='legend')cardLegend();
      else if(kind==='contacts')contacts(state.contacts.some(p=>p.id===id)?id:'');
      else if(view==='settings'){settingsSection='people';editingSetting=null;render();}
      else if(view==='people'){ui.person='';render();}
    }finally{restoringRoute=false;}
  }
  function checkBackupDrafts(){
    if(dirtyEditor()||pendingFiles||$('#quick-dialog').open||serverDocument?.getElementById('workspace-quick-dialog')?.open||$('#work-dialog').open||$('#utility:modal :is(#contact-form,#mail-form)'))
      throw Error('Сначала сохраните или отмените черновики задачи, этапа или контакта.');
  }
  window.addEventListener('message',e=>{
    if(e.source!==window.parent || e.data?.channel!==channel) return;
    if(Array.isArray(e.data.topicUsage)){
      topicUsage=e.data.topicUsage;
      if(initialized&&view==='settings'&&settingsSection==='topics'&&!settingsSaving){
        // Do not replace an in-progress settings form on an unrelated note refresh.
        const form=$('[data-settings-name]');
        if(!editingSetting&&!form?.elements.name.value)render();
      }
    }
    const {theme,palette,glass,view:next,command}=e.data;
    if(initialized && command) {
      if(command==='backup') {
        const {request,operation,raw,contactsRaw}=e.data;
        (async()=>{
          try {
            await writes;
            let result;
            if(operation==='read') {
              if(invalidServerTasks)throw Error(status());
              result={data:state,local:server?server.acknowledged('tasks'):!unsaved,status:status()};
            }
            else if(operation==='source') result={file:taskFileStatus,recovery:Boolean(taskRecovery),browser:Boolean(localRaw||taskFileStatus!=='file'&&hasTaskData(state)||taskRecovery),different:taskFileRaw?taskJSON(state)!==taskFileRaw:hasTaskData(state)};
            else if(operation==='contacts-source')result={file:contactFileStatus,recovery:!!contactRecovery,browser:!diskContacts&&state.contacts.length>0,different:diskContacts?contactsJSON(diskContacts)!==contactsJSON(state.contacts):state.contacts.length>0};
            else if(operation==='contacts-recovery')result={raw:contactRecovery&&contactsJSON(contactRecovery)};
            else if(operation==='contacts-discard') {if(!server)localStorage.setItem(contactsKey,contactsJSON(state.contacts));contactRecovery=null;result={local:true};}
            else if(operation==='recovery') result={raw:taskRecovery};
            else if(operation==='draft-check') {
              checkBackupDrafts();
              result={};
            }
            else if(['validate','restore','reread-preview','reread-apply'].includes(operation)) {
              const installed=operation.startsWith('reread-');
              const preview=operation==='validate'||operation==='reread-preview';
              const book=contactsRaw?People.decode(contactsRaw):null;
              let next;
              if(!raw) {
                try{next=M.decode(M.encode({...state,contacts:book}));}
                catch{throw Error('Справочник не содержит всех людей, указанных в текущих задачах. Импортируйте согласованную общую копию или добавьте недостающие контакты.');}
              }
              else {
                let parsed;
                try{parsed=JSON.parse(raw);}catch{}
                if(installed||parsed?.contactsExternal||book) {
                  const data=parsed||M.decode(raw);
                  try{next=M.decode(M.encode({...data,contacts:book||state.contacts}));}
                  catch(error){if(parsed?.contactsExternal&&!book)throw Error(`${error.message} Проверьте, что необходимые контакты уже есть в справочнике, или используйте общую копию.`);throw error;}
                  delete next.contactsExternal;
                }else if(raw===taskRecovery&&diskContacts){const data=M.decode(raw);next=M.decode(M.encode({...data,contacts:state.contacts}));}
                else next=M.decode(raw);
              }
              if(next.sample!==sandbox) throw Error('Рабочие и демонстрационные копии задач не смешиваются.');
              if(preview) M.decode(M.encode(next));
              if(operation==='restore') {
                checkBackupDrafts();
                if(raw===taskRecovery)taskRecovery=null;
                if(book)contactRecovery=null;
                if(!commit(next)) throw Error('Не удалось применить снимок задач.');
                if(book&&!sandbox&&!server)try{localStorage.setItem(contactsKey,contactsJSON(next.contacts));}catch{}
                await writes;
              }
              if(operation==='reread-apply') {
                checkBackupDrafts();
                const changedPeople=contactsJSON(next.contacts)!==contactsJSON(state.contacts);
                const useBook=Boolean(book)||changedPeople;
                if(!server&&useBook&&(contactRecovery||changedPeople))localStorage.setItem(contactsKey,contactsJSON(next.contacts));
                const save=raw&&(taskRecovery||taskJSON(next)!==taskJSON(state)||changedPeople)||server&&changedPeople;
                if(raw){taskRecovery=null;taskFileRaw=taskJSON(next);taskFileStatus='file';}
                if(useBook)contactRecovery=null;
                if(book){diskContacts=book;contactFileStatus='file';}
                if(save&&!commit(next,false))throw Error('Не удалось применить рабочие JS задач и контактов.');
                if(!server&&!raw&&changedPeople){state=next;render();send({backupChanged:'contacts'});}
                await writes;
                if(server)serverStatus();
                else if(raw&&!unsaved)$('#storage').textContent='Загружен tasks-data.js';
                send({status:status()});
              }
              result={tasks:next.tasks.length,contacts:next.contacts.length,local:server?server.acknowledged('tasks'):installed?(!raw||!unsaved):!unsaved&&!contactRecovery,
                ...(preview?{before:state,after:next}:{}),
                ...(installed&&preview?{savedTasks:raw&&taskRecovery?M.decode(taskRecovery):null,savedContacts:book&&contactRecovery?contactRecovery:null}:{})};
            } else if(operation==='discard-recovery') {
              taskRecovery=null;persist(M.encode(state));await writes;
              result={local:server?server.acknowledged('tasks'):!unsaved};
            } else throw Error('Неизвестная операция резервного копирования.');
            send({backupReply:request,result});
          } catch(error) {send({backupReply:request,error:error.message});}
        })();
      }
      else if(command==='quick-create') {
        const {title,request}=e.data;
        send({quickReply:request,ok:createQuickTask(title)});
      }
      else if(command==='note-to-task') {
        const {title,context,origin:noteOrigin}=e.data.note||{};
        if(dirtyEditor()||typeof title!=='string'||typeof context!=='string'||!M.knowledgeOriginValid(noteOrigin)){send({noteTask:'blocked'});return;}
        openTask(undefined,false);
        draft.knowledgeOrigin=noteOrigin;
        draft.source=M.automaticChannel(state,'knowledge');
        $('#task-form [name=source]').value=draft.source;
        $('#task-form [name=source]').disabled=true;
        $('#task-form [name=title]').value=title.slice(0,180);
        $('#task-form [name=context]').value=context.slice(0,100000);
        scheduleJournal();
        send({noteTask:'opened'});
      }
      else if(command==='apply-route')applyRoute(e.data.parts);
      else if(command==='knowledge-links'&&sandbox)send({knowledgeTasks:linkedKnowledgeTasks()});
      else if(command==='preview-linked-task'){
        if(view==='editor'||!get(e.data.id))return;
        previewTask(e.data.id);
      }
      else if(command==='hide-hover') { hideHover(); boardFilters.close(false,{focus:false}); }
      else if(command==='clear-card-selection') clearBoardSelection();
      else if(command==='close-board-filters') boardFilters.close(false,{focus:false});
      else if(command==='open-board-filters'&&view==='board'&&!$('#task-filters').open) boardFilters.open();
      else if(command==='leave'&&view==='editor') leaveEditor(e.data.destination,e.data.section,false,true);
      else if(command==='leave'&&view==='timeline') void (async()=>{
        const {destination,section}=e.data;
        if(destination==='mode') {
          await writes;
          if(unsaved||server?.status().atRisk) { alert('Данные только в памяти. Перед переключением выгрузите копию.'); return; }
          confirmedModeExit=true; send({switchMode:true});
        }
        else send({navigate:destination,section});
      })();
      else ({contacts,help:taskHelp,legend:cardLegend,quick:quickTask})[command]?.();
      return;
    }
    if((next!=='editor'&&!definitions.some(([id])=>id===next)) || !['light','dark'].includes(theme) ||
       !tokens.every(t=>typeof palette?.[t]==='string'&&CSS.supports('color',palette[t]))) return;
    document.documentElement.dataset.theme=theme;
    document.documentElement.toggleAttribute('data-glass',glass===true);
    for(const token of tokens) document.documentElement.style.setProperty(`--relief-${token}`,palette[token]);
    if(awaitingView&&awaitingView!==next) return;
    awaitingView='';
    if(next!==view) {
      if(next==='editor') openTask(undefined,false);
      else { view=next; render(); window.scrollTo(0,0); }
    }
    if(initialized) send({rendered:view,status:status(),hint:definitions.find(([id])=>id===view)?.[3]||'Заполните карточку и сохраните задачу.'});
  });
  new MutationObserver(()=>send({status:status()})).observe($('#storage'),{childList:true,subtree:true,characterData:true});
  function quickTask() { if(!$('#quick-dialog').open){$('#quick-dialog').showModal();taskRoute('quick');} }
  $('#quick-dialog').addEventListener('close',()=>{$('#quick-form').reset();send({quickClosed:true,routeView:view});});
  function createQuickTask(value){
    const title=typeof value==='string'?value.trim():'';
    if(!title||title.length>180)return false;
    const next=structuredClone(state);next.tasks.unshift(M.task({title,stageWorkflow:true}));
    return commit(next);
  }
  $('#quick-form').addEventListener('submit', e=>{
    e.preventDefault(); const title=e.currentTarget.elements.title.value.trim(); if(!title) { alert('Введите текст задачи.'); return; }
    if (createQuickTask(title)) { $('#quick-dialog').close(); alert('Задача добавлена во входящие.'); }
  });
  $('#search').addEventListener('input', render);
  for(const toggle of laneToggles) toggle.addEventListener('click',()=>{
    const stage=toggle.dataset.boardLane;
    if(!ui.shownLanes.delete(stage)) ui.shownLanes.add(stage);
    render();
    if(view==='board')taskRoute(...(ui.shownLanes.has(stage)?['lane',stage]:[]));
  });
  $('#stage-filter').addEventListener('change', render);
  $('#surface').addEventListener('change',e=>{
    const {laneSort}=e.target.dataset;
    if(!laneSort) return;
    (ui.laneSort ||= {})[laneSort]=e.target.value;
    render();
    $(`[data-lane-sort="${laneSort}"]`).focus({preventScroll:true});
  });
  function moveBoardTask(id,stage,{notify=true}={}) {
    const task=get(id);
    if(view!=='board'||!task||stage==='cancelled'||!Object.hasOwn(M.stages,stage)||task.stage===stage)return false;
    if(W.managed(task)){alert('Стадия меняется по плану начала и действиям с этапами.');return false;}
    if(draft?.id===id&&dirtyEditor()){alert('У этой задачи есть черновик. Сначала сохраните или отмените его.');return;}
    if(stage==='done'&&task.type==='meeting'){openWorkForm(task,'finish-meeting',undefined,undefined,true);return false;}
    const moved=change(id,(item,next)=>{
      M.move(item,stage);
      next.tasks.splice(next.tasks.indexOf(item),1);
      next.tasks.unshift(item);
    });
    if(moved&&notify)alert(`Задача перемещена: ${M.stages[stage]}.`);
    return moved;
  }
  const boardSurface=$('#surface');
  let boardDrag, blockBoardClick=false;
  function paintBoardSelection(reveal=false){
    const selected=ui.boardSelection;
    if(!selected)return;
    const copies=[...$('#surface').querySelectorAll('.board .ticket')].filter(card=>card.dataset.taskKey===selected?.id);
    const active=copies.find(card=>card.closest('.lane').dataset.stage===selected.stage);
    if(!active){clearBoardSelection();return;}
    for(const card of copies){
      card.dataset.cardSelection=card===active?'active':'related';
      if(reveal&&card!==active){
        const list=card.closest('.lane-cards'), box=list.getBoundingClientRect(), item=card.getBoundingClientRect();
        if(item.top<box.top||item.bottom>box.bottom)list.scrollTop+=item.top-box.top-Math.max(2,(box.height-item.height)/2);
      }
    }
    if(!active.querySelector('.selection-actions')){
      const t=get(selected.id), id=esc(t.id);
      const actions=[['view','Просмотр','data-selection-preview','<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg>']];
      if(!t.deleted)actions.push(['edit','Редактировать задачу',`data-edit-task="${id}"`,WV.controlIcon('edit')]);
      const archive=active.closest('.lane').dataset.stage==='cancelled';
      actions.push(['delete',archive?'Удалить задачу окончательно':'Удалить задачу',`data-${archive?'purge':'delete'}-task="${id}"`,WV.controlIcon('delete-stage')]);
      active.querySelector('.task-title').insertAdjacentHTML('afterend',`<span class="selection-actions" role="group" aria-label="Действия с задачей">${actions.map(([key,label,attr,icon])=>`<button type="button" data-selection-action="${key}" ${attr} aria-label="${label}" title="${label}">${icon}</button>`).join('')}</span>`);
    }
  }
  function clearBoardSelection(keepId){
    if(!ui.boardSelection)return;
    delete ui.boardSelection;
    $('#surface').querySelectorAll('[data-card-selection]').forEach(card=>{delete card.dataset.cardSelection;card.querySelector('.selection-actions')?.remove();});
    $('#surface').querySelectorAll('[data-selection-extra]').forEach(extra=>{if(extra.firstElementChild.dataset.taskKey!==keepId)extra.remove();});
  }
  function selectBoardCard(card){
    const id=card.dataset.taskKey, stage=card.closest('.lane').dataset.stage;
    if(ui.boardSelection?.id===id&&ui.boardSelection.stage===stage)return;
    clearBoardSelection(id);
    ui.boardSelection={id,stage};
    const lanes=W.lanes(get(id),W.dateKey(new Date()));
    const missing=[...$('#surface').querySelectorAll('.board .lane')].filter(lane=>lanes.includes(lane.dataset.stage)&&![...lane.querySelectorAll('.ticket')].some(card=>card.dataset.taskKey===id));
    if(missing.length){
      // Only append the missing copies: replacing the clicked card would break double-click editing.
      const template=document.createElement('template');
      template.innerHTML=V.render('board',makeContext(boardFilters.filter(searchVisible())));
      for(const lane of missing){
        const extra=template.content.querySelector(`.lane[data-stage="${lane.dataset.stage}"] [data-selection-extra]`);
        if(extra)lane.querySelector('.lane-cards').append(extra);
      }
    }
    hideHover();paintBoardSelection(true);
  }
  const boardCardAt=node=>{
    if(view!=='board'||node.closest('a,select,input,textarea,summary,label,button:not(.task-title)'))return null;
    return node.closest('.board .ticket');
  };
  boardSurface.addEventListener('mousedown',e=>{
    if(e.button===0&&e.detail===2&&boardCardAt(e.target))e.preventDefault();
  });
  boardSurface.addEventListener('dblclick',e=>{
    const card=boardCardAt(e.target);
    if(e.button!==0||blockBoardClick||!card)return;
    e.preventDefault();
    openTask(card.dataset.taskKey);
  });
  const laneAt=e=>document.elementFromPoint(e.clientX,e.clientY)?.closest('.lane');
  boardSurface.addEventListener('pointerdown',e=>{
    if(view!=='board'||e.button!==0||!e.isPrimary||e.target.closest('select,input,a,summary,button:not(.task-title)'))return;
    const card=e.target.closest('.lane .ticket');
    if(card&&!W.managed(get(card.dataset.taskKey)))boardDrag={card,pointer:e.pointerId,x:e.clientX,y:e.clientY,source:card.closest('.lane')};
  });
  boardSurface.addEventListener('dragstart',e=>{if(e.target.closest('.lane .ticket'))e.preventDefault();});
  document.addEventListener('pointermove',e=>{
    const d=boardDrag;if(!d||d.pointer!==e.pointerId)return;
    if(view!=='board'||!d.card.isConnected){endBoardDrag();return;}
    if(!d.ghost){
      if(Math.hypot(e.clientX-d.x,e.clientY-d.y)<6)return;
      hideHover();boardSurface.setPointerCapture(e.pointerId);
      d.card.classList.add('ticket-dragging');
      d.ghost=document.createElement('div');d.ghost.className='ticket-drag-ghost';
      d.ghost.textContent=d.card.querySelector('.task-title').textContent;document.body.append(d.ghost);
    }
    d.lane?.classList.remove('lane-drop-active');
    d.lane=laneAt(e);if(d.lane!==d.source)d.lane?.classList.add('lane-drop-active');
    d.ghost.style.transform=`translate(${e.clientX+12}px,${e.clientY+12}px)`;
  });
  function endBoardDrag(e,drop=false){
    const d=boardDrag;if(!d||(e?.pointerId!==undefined&&d.pointer!==e.pointerId))return;
    boardDrag=null;
    if(!d.ghost)return;
    if(boardSurface.hasPointerCapture(d.pointer))boardSurface.releasePointerCapture(d.pointer);
    d.card.classList.remove('ticket-dragging');d.lane?.classList.remove('lane-drop-active');d.ghost.remove();
    if(drop){
      blockBoardClick=true;setTimeout(()=>{blockBoardClick=false;},0);
      const lane=laneAt(e);if(lane&&d.card.isConnected)moveBoardTask(d.card.dataset.taskKey,lane.dataset.stage);
    }
  }
  document.addEventListener('pointerup',e=>endBoardDrag(e,true));
  document.addEventListener('pointercancel',endBoardDrag);
  boardSurface.addEventListener('lostpointercapture',endBoardDrag);
  window.addEventListener('blur',endBoardDrag);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'){
      endBoardDrag();
      const focused=document.activeElement;
      const card=focused?.closest('.board .ticket[data-card-selection=active]');
      if(card&&focused.closest('.work-actions,.selection-actions')){
        const anchor=focused.closest('.work-disclosure')?.querySelector('summary')||card.querySelector('.task-title');
        anchor?.focus({preventScroll:true});
      }
      clearBoardSelection();return;
    }
    if(e.key!==' '||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||!e.target.closest('.task-title'))return;
    const card=boardCardAt(e.target);
    if(card){e.preventDefault();selectBoardCard(card);}
  });
  document.addEventListener('click',e=>{
    if(blockBoardClick){e.preventDefault();e.stopImmediatePropagation();return;}
    if(view!=='board')return;
    const disclosureCard=e.target.closest('.work-disclosure > summary')?.closest('.board .ticket');
    if(e.detail===0&&!disclosureCard)return;
    const card=disclosureCard||boardCardAt(e.target);
    if(card){selectBoardCard(card);return;}
    if(!e.target.closest('.board .ticket'))clearBoardSelection();
  },true);
  const editorIcons={
    add:'M12 5v14M5 12h14',
    personAdd:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M20 8v6m-3-3h6M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    contact:'M4 4h16v16H4zM15 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM7 18a5 5 0 0 1 10 0',
    remove:'m6 6 12 12M18 6 6 18',
    mail:'M3 5h18v14H3zM3 6l9 7 9-7'
  };
  function editorIcon(action,label,icon,attrs=''){
    return `<button type="button" class="editor-icon" ${action} aria-label="${label}" title="${label}" ${attrs}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${editorIcons[icon]}"/></svg></button>`;
  }
  const pendingTeamContacts=new Map(), pendingAgreementContacts=new Map(), importedTeamIds=new Map();
  const stagedContacts=field=>field?.closest('#work-dialog')?pendingAgreementContacts:pendingTeamContacts;
  function contactOptions(selected,team=false,pending=pendingTeamContacts) {
    const people=team?[...state.contacts,...pending.values()]:state.contacts;
    return opt('','Не выбрано',selected)+people.map(p=>{
      const label=team?[p.name,...People.addresses(p)].join(' · '):p.name;
      return opt(p.id,label,selected);
    }).join('');
  }
  const teamFields=()=>[...document.querySelectorAll('#task-form [data-team-picker]')];
  function teamRow(person='',pending=pendingTeamContacts){
    return `<div class="sender-row" data-team-row><select data-contact-picker data-team-picker aria-label="Участник">${contactOptions(person,true,pending)}</select>
      <div class="editor-row-actions">${editorIcon('data-person-create','Новый контакт','personAdd')}${editorIcon('data-team-contact','Проверить контакт','contact',person?'':'disabled')}${editorIcon('data-remove-team','Убрать из команды','remove')}</div>
      <small data-team-new-label${pending.has(person)?'':' hidden'}>Новый контакт · сохранится вместе с ${pending===pendingAgreementContacts?'протоколом':'задачей'}</small></div>`;
  }
  function updateTeamRow(field){
    const row=field.closest('[data-team-row]');
    row.querySelector('[data-team-contact]').disabled=!field.value;
    row.querySelector('[data-team-new-label]').hidden=!stagedContacts(field).has(field.value);
  }
  function addTeamMember(person=''){
    const fields=teamFields();
    if(person&&fields.some(field=>field.value===person))return;
    const empty=person&&fields.find(field=>!field.value);
    if(empty){empty.value=person;updateTeamRow(empty);return empty;}
    const list=$('#task-team');
    list.insertAdjacentHTML('beforeend',teamRow(person));
    return list.lastElementChild.querySelector('select');
  }
  const addressKeys=contact=>People.addresses(contact).map(address=>address.toLowerCase());
  function importTeam(people){
    const members=new Set();
    const directory=new Map();
    for(const person of state.contacts)for(const key of addressKeys(person)){
      directory.set(key,directory.has(key)?null:person);
    }
    for(const {role,identity,...contact} of people){
      const key=contact.email.toLowerCase();
      const known=directory.get(key);
      if(known){
        if(role==='from')addSender(known.id);
        members.add(known.id);
        continue;
      }
      const pending=importedTeamIds.get(identity)|| (key&&[...pendingTeamContacts.values()].find(p=>addressKeys(p).includes(key))?.id);
      if(pending){members.add(pending);continue;}
      const id=M.uid();
      const {email,middleName,...details}=contact;
      importedTeamIds.set(identity,id);
      pendingTeamContacts.set(id,People.migrateMail({id,sigma:'',alpha:'',...details,...(middleName?{middleName}:{}),...(email?{email}:{})}));
      members.add(id);
    }
    refreshContactPickers();
    for(const id of members)addTeamMember(id);
  }
  function senderRow(person=''){
    return `<div class="sender-row"><select data-contact-picker aria-label="Отправитель">${contactOptions(person)}</select>
      <div class="editor-row-actions">${editorIcon('data-person-create','Новый отправитель','personAdd')}${editorIcon('data-remove-sender','Убрать строку','remove')}</div></div>`;
  }
  const senderFields=()=>[...document.querySelectorAll('#task-senders select')];
  function addSender(person=''){
    const fields=senderFields();
    if(person&&fields.some(field=>field.value===person))return;
    const empty=person&&fields.find(field=>!field.value);
    if(empty){empty.value=person;return empty;}
    $('#task-senders').insertAdjacentHTML('beforeend',senderRow(person));
    return $('#task-senders').lastElementChild.querySelector('select');
  }
  function assignmentRow({person='',text='',due='',status='open'}={}) {
    return `<div class="assignment-editor">
      <div class="assignment-person">
        <label>Ответственный<select data-contact-picker data-assignment-field="person" aria-label="Ответственный" required>${contactOptions(person)}</select></label>
        ${editorIcon('data-person-create','Новый сотрудник','personAdd')}
      </div>
      <label>Срок<input data-assignment-field="due" type="date" value="${esc(due)}"></label>
      <label>Статус<select data-assignment-field="status" aria-label="Статус">${Object.entries(assignmentStatuses).map(([id,label])=>opt(id,label,status)).join('')}</select></label>
      <div class="assignment-description">
        <label class="assignment-text">Что нужно сделать<textarea data-assignment-field="text" aria-label="Что нужно сделать" maxlength="100000" rows="2">\n${esc(text)}</textarea></label>
        <div class="editor-row-actions">${editorIcon('data-assignment-mail','Письмо по поручению','mail')}${editorIcon('data-remove-assignment','Убрать строку','remove')}</div>
      </div>
    </div>`;
  }
  function setupProjectSuggestions(){
    const input=$('#task-project'), list=$('#task-project-list');
    let matches=[], active=-1;
    function highlight(index){
      active=index;
      [...list.children].forEach((option,i)=>option.setAttribute('aria-selected',String(i===index)));
      const option=list.children[index];
      if(option){input.setAttribute('aria-activedescendant',option.id);option.scrollIntoView({block:'nearest'});}
      else input.removeAttribute('aria-activedescendant');
    }
    function close(){list.hidden=true;input.setAttribute('aria-expanded','false');highlight(-1);}
    function suggest(){
      const query=M.nameKey(input.value),projects=new Map();
      for(const name of [...(state.projects||[]),...state.tasks.map(t=>t.project.trim())]){
        const key=M.nameKey(name);if(key&&!projects.has(key))projects.set(key,name);
      }
      matches=[...projects].filter(([key])=>key.includes(query)).sort(([a],[b])=>Number(b.startsWith(query))-Number(a.startsWith(query))||a.localeCompare(b,'ru')).slice(0,30).map(([,name])=>name);
      list.replaceChildren(...matches.map((name,i)=>{
        const option=document.createElement('li');option.id=`task-project-option-${i}`;option.setAttribute('role','option');option.textContent=name;return option;
      }));
      list.hidden=!matches.length;input.setAttribute('aria-expanded',String(!list.hidden));highlight(-1);
    }
    function choose(index){if(index<0)return;input.value=matches[index];close();}
    input.addEventListener('input',suggest);
    input.addEventListener('focus',suggest);
    input.addEventListener('blur',close);
    list.addEventListener('mousedown',e=>e.preventDefault());
    list.addEventListener('click',e=>choose([...list.children].indexOf(e.target.closest('[role=option]'))));
    input.addEventListener('keydown',e=>{
      if(e.isComposing)return;
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        if(list.hidden)suggest();
        if(list.hidden)return;
        e.preventDefault();
        highlight(active<0?(e.key==='ArrowDown'?0:matches.length-1):Math.max(0,Math.min(matches.length-1,active+(e.key==='ArrowDown'?1:-1))));
      }else if(!list.hidden&&e.key==='Enter'&&active>=0){e.preventDefault();choose(active);}
      else if(!list.hidden&&e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}
    });
  }
  const createdLabel=at=>new Date(at).toLocaleString('ru-RU');
  const createdTime=at=>`<time data-task-created datetime="${new Date(at).toISOString()}">${esc(createdLabel(at))}</time>`;
  function openTask(id, navigate=true) {
    const savedTask=id?get(id):null;
    if(id&&(!savedTask||savedTask.deleted))return;
    if(draft&&dirtyEditor()&&id&&id!==draft.id) {
      if(!confirm('Отменить несохранённый черновик и открыть выбранную задачу?'))return;
      server?.setDraft('tasks',null);
    }else if(draft&&dirtyEditor()) {
      view='editor';render();window.scrollTo(0,editorScroll);
      if(navigate){awaitingView='editor';send({navigate:'editor'});}
      return;
    }
    const item=savedTask||M.task();
    if(view!=='editor') origin={view,scroll:window.scrollY};
    send({editorDraft:false});
    draft=structuredClone(item);
    removedDraftStages.clear();
    pendingTeamContacts.clear();
    importedTeamIds.clear();
    view='editor';

    generation++; pendingFiles=0;
    $('#task-key').textContent=id ? `#${id.slice(0,8).toUpperCase()} · ${M.stages[draft.stage]}` : '';
    $('#editor-title').textContent=id ? 'Редактирование задачи' : 'Новая задача';
    $('#editor-return').textContent=`Вернёт в раздел «${definitions.find(([key])=>key===origin.view)?.[2]||'Канбан'}»`;
    const select=(key,label,choices)=>`<label>${label}<select name="${key}">${choices.map(([a,b])=>opt(a,b,draft[key])).join('')}</select></label>`;
    const input=(key,label,attrs='')=>`<label>${label}<input name="${key}" value="${esc(draft[key])}" ${attrs}></label>`;
    const area=(key,label,attrs='')=>`<label>${label}<textarea name="${key}" aria-label="${label}" maxlength="100000" ${attrs}>\n${esc(draft[key])}</textarea></label>`;
    const rows=M.manualAssignments(draft);
    const directoryButton=(key,label)=>`<button type="button" class="directory-add" data-directory="${key}" aria-label="${label}" title="${label}"><span aria-hidden="true">+</span></button>`;
    const projectField=`<div class="directory-field project-field"><div class="directory-caption"><label for="task-project">Проект</label>${directoryButton('project','Добавить проект')}</div><input id="task-project" name="project" maxlength="150" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="task-project-list" value="${esc(draft.project)}"><ul id="task-project-list" role="listbox" aria-label="Проекты из справочника и задач" hidden></ul></div>`;
    const typeField=`<div class="directory-field"><div class="directory-caption"><label for="task-type">Тип задачи</label>${directoryButton('type','Добавить тип')}</div><select id="task-type" name="type">${[['','Не указан'],...Settings.choices(state,'types',draft.type)].map(([value,label])=>opt(value,label,draft.type)).join('')}</select></div>`;
    const stageField=id&&!W.managed(draft)?select('stage','Стадия',Object.entries(M.stages).filter(([key])=>key!=='cancelled')):`<div class="editor-stage-field"><span>${id?'Стадия по этапам':'Стадия новой задачи'}</span><div data-editor-stage>${V.badge(draft.stage)}</div></div>`;
    const roleGroup=(attrs,label,add,content)=>`<fieldset ${attrs}><legend class="sr">${label}</legend>
      <div class="editor-block-heading"><span aria-hidden="true">${label}</span>${editorIcon(add,'Добавить строку','add')}</div>
      ${content}</fieldset>`;
    $('#editor-body').innerHTML=`
      <section class="form-block" id="editor-basics"><h3>Основное и сроки</h3>
        ${id?`<small>Создана: ${createdTime(draft.created)}</small>`:''}
        ${input('title','Название','required maxlength="180"')}
        <div class="fields">${stageField}${select('source','Канал',M.channelChoices(state))}${select('priority','Приоритет',Settings.choices(state,'priorities',draft.priority))}${typeField}${projectField}${input('startDate','Дата начала','type="date"')}${input('due','Срок','type="date"')}</div>
        ${reminderFields(draft)}
      </section>
      <div class="editor-column">
        <section class="form-block" id="editor-context"><h3>Контекст и следующий шаг</h3>
          <div class="context-fields">${area('context','Контекст / текст письма или чата','placeholder="Вставьте исходное сообщение"')}${area('next','Следующий шаг')}${area('done','Что сделано')}${area('notes','Рабочие заметки')}${standaloneExpectation(draft)?area('expect','Что ждём без ответственного'):''}</div>
        </section>
        <section class="form-block" id="editor-team" aria-labelledby="task-team-title">
          <div class="editor-block-heading"><h3 id="task-team-title" tabindex="-1">Команда задачи</h3>${editorIcon('data-add-team','Добавить участника','add')}</div>
          <div id="task-team">${M.teamMembers(draft).map(teamRow).join('')}</div>
        </section>
        <section class="form-block" id="editor-materials"><h3>Материалы</h3>
          ${WV.linkEditor(draft.links,'Ссылки задачи')}
          <label class="file-zone" id="file-zone">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m8 12 6-6a4 4 0 0 1 6 6l-9 9a5 5 0 0 1-7-7l9-9m-5 7a2 2 0 0 0 3 3l6-6"/></svg>
            <span>Прикрепить файлы</span><small>или перетащите сюда</small><input class="sr" id="add-files" type="file" aria-label="Прикрепить файлы" multiple>
          </label>
          <small>Скриншоты: Ctrl/⌘+V. Outlook .msg и .eml: текст и оригинал письма. До 5 МБ на файл.</small><div id="files"></div>
        </section>
      </div>
      <div class="editor-column">
        <section class="form-block assignment-block">
          <div class="editor-block-heading"><h3>Кто за что отвечает</h3>${editorIcon('data-action="contacts"','Добавить или изменить контакт','contact')}</div>
          ${roleGroup('data-sender-group','Кто прислал','data-add-sender',`<div id="task-senders">${M.senders(draft).map(senderRow).join('')}</div>`)}
          ${Object.entries(assignmentKinds).map(([kind,label])=>roleGroup(`data-assignment-kind="${kind}"`,label,`data-add-assignment="${kind}"`,`<div class="assignment-rows">${rows.filter(a=>a.kind===kind).map(assignmentRow).join('')}</div>`)).join('')}
          ${select('depends','Зависит от задачи',[['','Нет зависимости'],...state.tasks.filter(t=>t.id!==draft.id).map(t=>[t.id,t.title])])}
        </section>
        <section class="form-block" id="editor-work"></section>
      </div>
      <details class="form-block" id="editor-history"><summary>История задачи (${draft.events.length})</summary><ol class="task-history">${[...draft.events].reverse().map(e=>`<li><time>${esc(new Date(e.at).toLocaleString('ru-RU'))}</time> · ${e.from ? `${M.stages[e.from]} → ${M.stages[e.to]}` : esc(e.text || 'Создана')}</li>`).join('')}</ol></details>`;
    if(draft.knowledgeOrigin)$('#task-form [name=source]').disabled=true;
    setupProjectSuggestions();
    updateReminderFields();
    savedForm=editorSignature(); savedFiles=fileSignature();
    showFiles(); render(); window.scrollTo(0,0); $('#editor [name="title"]').focus({preventScroll:true});
    if(navigate) { awaitingView='editor'; send({navigate:'editor',route:id?['task',id]:[]}); }
  }
  function formValues() {
    const values=Object.fromEntries(new FormData($('#task-form')));
    const days=values.reminderDays===undefined?null:Number(values.reminderDays);
    values.reminder=values.reminderEnabled&&M.reminderDays.includes(days)?{days}:null;
    if(values.reminder&&draft.reminder?.days===days&&draft.reminder.seen&&M.taskDue(values)===M.taskDue(draft))values.reminder.seen=draft.reminder.seen;
    delete values.reminderDays;
    delete values.reminderEnabled;
    values.links=WV.linkValues($('#task-form'));
    values.senders=[...new Set(senderFields().map(field=>field.value).filter(Boolean))];
    values.teamMembers=[...new Set(teamFields().map(field=>field.value).filter(Boolean))];
    values.assignments=[...document.querySelectorAll('#editor .assignment-editor')].map(row=>({
      kind:row.closest('fieldset').dataset.assignmentKind,
      ...Object.fromEntries([...row.querySelectorAll('[data-assignment-field]')].map(el=>[el.dataset.assignmentField,el.value]))
    }));
    return values;
  }
  const reminderLabels={0:'В день срока',1:'За 1 день',3:'За 3 дня',7:'За неделю',14:'За 2 недели'};
  const reminderShort={0:'В срок',1:'−1',3:'−3',7:'−7',14:'−14'};
  function reminderFields(task){
    return `<div class="task-reminder-fields"><label><input type="checkbox" name="reminderEnabled"${task.reminder?' checked':''}> Напоминать о задаче</label><fieldset aria-label="Когда напомнить"${task.reminder?'':' disabled'}>${M.reminderDays.map(days=>`<label class="reminder-chip"><input type="radio" name="reminderDays" value="${days}" aria-label="${reminderLabels[days]}"${task.reminder?.days===days?' checked':''}><span title="${reminderLabels[days]}">${reminderShort[days]}</span></label>`).join('')}</fieldset><small data-reminder-date></small></div>`;
  }
  function updateReminderFields(){
    const fields=$('.task-reminder-fields');if(!fields)return;
    const form=fields.closest('form'), enabled=form.elements.reminderEnabled.checked;
    fields.querySelector('fieldset').disabled=!enabled;
    const values=formValues(), due=M.taskDue(values), date=M.reminderDate(values);
    fields.querySelector('[data-reminder-date]').textContent=date?`Напоминание: ${V.short(date)}`:due&&!form.elements.due.value?'Срок совпадает с датой начала.':enabled&&!due?'Укажите срок или дату начала.':'';
  }
  $('#task-form').addEventListener('change',e=>{
    if(e.target.name==='type'&&view==='editor')render();
    if(!['reminderEnabled','reminderDays','due','startDate'].includes(e.target.name))return;
    if(e.target.name==='reminderEnabled'&&!e.target.checked)for(const radio of e.target.form.elements.reminderDays)radio.checked=false;
    updateReminderFields();
  });
  let reminderPopup, reminderKey='';
  function refreshReminder(){
    if(!server||!initialized)return;
    const doc=serverDocument, now=Date.now(), today=W.dateKey(new Date(now));
    const status=server.status();
    const task=!doc.hidden&&(view!=='editor'||window.frameElement?.hidden)&&!doc.querySelector('dialog[open]')&&!document.querySelector('dialog[open]')&&
      !status.conflict&&!status.offline&&state.tasks.filter(t=>M.reminderPending(t,today,now)).sort((a,b)=>M.taskDue(a).localeCompare(M.taskDue(b)))[0];
    const lanes=task?W.lanes(task,today,now).map(lane=>M.stages[lane]).join(' · '):'';
    const key=task?JSON.stringify([task.id,task.title,task.next,lanes,task.workStages?.map(s=>[s.title,s.status]),M.taskDue(task),task.reminder,today]):'';
    if(key===reminderKey)return;
    reminderKey=key;
    reminderPopup?.remove();
    if(!task)return;
    reminderPopup=doc.createElement('aside');
    reminderPopup.className='navigator-task-reminder';reminderPopup.setAttribute('role','region');reminderPopup.setAttribute('aria-label','Напоминание о задаче');
    reminderPopup.innerHTML=`<div role="status"><strong>${M.reminderIcon} Напоминание о задаче</strong><h2>${esc(task.title)}</h2><p>${esc(lanes)} · Срок: ${esc(V.short(M.taskDue(task)))}</p>${task.next?`<p>${esc(task.next.slice(0,240))}</p>`:''}${task.workStages?.length?`<ul>${task.workStages.slice(0,5).map(s=>`<li>${esc(s.title)} — ${esc(W.statuses[s.status])}</li>`).join('')}${task.workStages.length>5?`<li>Ещё этапов: ${task.workStages.length-5}</li>`:''}</ul>`:''}</div><div class="navigator-reminder-actions"><button type="button" class="control" data-reminder-ack>Понятно</button>${M.reminderOptions(task,today).map(days=>`<button type="button" class="control" data-reminder-later="${days}">${days===0?'Напомнить в день срока':`Напомнить ${reminderLabels[days].toLowerCase()}`}</button>`).join('')}</div>`;
    reminderPopup.addEventListener('click',e=>{
      const button=e.target.closest('button');if(!button)return;
      const currentToday=W.dateKey(new Date());
      change(task.id,t=>{
        if(!M.reminderPending(t,currentToday))return false;
        if(button.hasAttribute('data-reminder-ack'))t.reminder.seen=M.reminderDate(t);
        else{
          const days=Number(button.dataset.reminderLater);
          if(!M.reminderOptions(t,currentToday).includes(days))return false;
          t.reminder={days};
        }
      });
      refreshReminder();
    });
    doc.body.append(reminderPopup);
  }
  function fileSignature() { return draft.files.map(f=>f.id).join('|'); }
  function editorWorkItem(item=get(draft.id)||draft){
    if(!removedDraftStages.size)return item;
    const preview={...item,workStages:item.workStages?.map(s=>({...s}))};
    for(const id of removedDraftStages)W.remove(preview,id);
    return preview;
  }
  function editorSignature(){return JSON.stringify([formValues(),senderFields().map(field=>field.value),teamFields().map(field=>field.value),get(draft.id)?null:draft.workStages,[...removedDraftStages]]);}
  let editorScroll=0;
  function dirtyEditor() {
    return draft && (pendingFiles || editorSignature()!==savedForm || fileSignature()!==savedFiles);
  }
  let journalTimer;
  function journalEditor(){
    if(!server)return;
    clearTimeout(journalTimer);
    server.setDraft('tasks',dirtyEditor()?{task:{...draft,...formValues()},removedStages:[...removedDraftStages],
      pendingContacts:[...pendingTeamContacts.values()],importedTeamIds:[...importedTeamIds],pendingFiles}:null);
  }
  function scheduleJournal(){
    if(!server||!draft)return;
    clearTimeout(journalTimer);journalTimer=setTimeout(journalEditor,250);
  }
  if(server){
    for(const event of ['input','change','click'])$('#task-form').addEventListener(event,scheduleJournal);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)journalEditor();});
  }
  function leaveEditor(destination=origin.view,section,saved=false,suspend=false) {
    if((!suspend||destination==='mode')&&!saved&&dirtyEditor()&&!confirm('Выйти без сохранения изменений?')) return;
    if(destination==='mode') {
      // Do not drop the draft until navigation actually succeeds.
      journalEditor();
      confirmedModeExit=true;
      setTimeout(()=>{ confirmedModeExit=false; },1000);
      send({switchMode:true}); return;
    }
    const keep=suspend&&Boolean(dirtyEditor());
    editorScroll=window.scrollY;
    if($('#utility').open)$('#utility').close();
    if(!keep){generation++; draft=null; pendingFiles=0;pendingTeamContacts.clear();importedTeamIds.clear();$('#editor-body').replaceChildren();}
    journalEditor();
    send({editorDraft:keep});
    const external=['links','knowledge','backup','backup-compare'].includes(destination);
    view=external?'board':destination;
    render(); window.scrollTo(0,destination===origin.view?origin.scroll:0);
    awaitingView=external?'':destination;
    send({navigate:destination,section});
  }
  $('#task-form').addEventListener('submit', e=>{
    e.preventDefault();
    if(pendingFiles) { alert('Дождитесь завершения импорта.'); return; }
    const values=formValues(), title=values.title.trim(); if(!title) { alert('Введите название.'); return; }
    const next=structuredClone(state), old=get(draft.id,next), ts=old?values.stage:'inbox';
    let dependency=values.depends;
    const seen=new Set([draft.id]);
    while(dependency) { if(seen.has(dependency)) { alert('Зависимости образуют цикл.'); return; } seen.add(dependency); dependency=get(dependency,next)?.depends; }
    delete values.stage;
    if(!M.validLinks(values.links)) { alert('Укажите полный адрес каждой ссылки: https:// или http://.'); return; }
    const item={...draft,...values,title};
    if(item.knowledgeOrigin)item.source=M.automaticChannel(state,'knowledge');
    const enabled=$('#task-form [name=reminderEnabled]').checked;
    if(enabled&&!item.reminder){alert('Выберите, когда напомнить о задаче.');return;}
    if(enabled&&!M.taskDue(item)){alert('Для напоминания укажите срок или дату начала.');return;}
    if(!item.reminder)delete item.reminder;
    const usedAddresses=new Set(next.contacts.flatMap(addressKeys));
    for(const id of item.teamMembers){
      const person=pendingTeamContacts.get(id);
      if(!person)continue;
      const addresses=addressKeys(person);
      if(addresses.some(address=>usedAddresses.has(address))){
        alert(`Адрес контакта «${person.name}» уже используется. Выберите существующий контакт или поправьте адрес в команде задачи.`);
        teamFields().find(field=>field.value===id)?.focus();
        return;
      }
      addresses.forEach(address=>usedAddresses.add(address));
      next.contacts.push(person);
    }
    if(!item.teamMembers.length)delete item.teamMembers;
    if(!item.links.length)delete item.links;
    if(!old||item.startDate||W.managed(old))item.stageWorkflow=true;
    if(!item.startDate)delete item.startDate;
    const project=M.cleanName(item.project);
    if(project){
      const known=next.projects?.find(name=>M.nameKey(name)===M.nameKey(project));
      item.project=known||project;
    }else item.project='';
    if(old?.workStages)item.workStages=editorWorkItem(old).workStages;
    else if(old)delete item.workStages;
    if(!item.type) delete item.type;
    item.created=old?.created??Date.now();
    item.events=old?[...old.events]:draft.events.map(e=>e.kind==='create'?{...e,at:item.created}:e);
    if(old)item.stage=old.stage;
    if(!W.managed(item))M.move(item,ts);
    if(old) { item.events.push(event('edit','Карточка обновлена')); next.tasks[next.tasks.indexOf(old)]=item; }
    else next.tasks.unshift(item);
    const saved=()=>{leaveEditor(!old&&item.knowledgeOrigin?'knowledge':origin.view,undefined,true);alert('Задача сохранена.');};
    if(old&&old.stage!=='done'&&item.type==='meeting'&&W.lanes(item,W.dateKey(new Date()))[0]==='done'){
      openWorkForm(item,'save-meeting-editor',undefined,undefined,true);
      pendingWork.editorSave={next,saved,base:state};
      return;
    }
    if(commit(next))saved();
  });
  const raster=new Set(['image/png','image/jpeg','image/gif','image/webp','image/bmp']);
  const b64=bytes=>{ let out=''; for(let i=0;i<bytes.length;i+=16384) out+=String.fromCharCode(...bytes.subarray(i,i+16384)); return btoa(out); };
  const rawFile=(name,type,bytes,role)=>({id:M.uid(),name:name.slice(0,512),type:type.slice(0,255),data:b64(bytes),at:Date.now(),...(role?{role}:{})});
  function showFiles() {
    scheduleJournal();
    $('#files').innerHTML=draft.files.map(f=>`<article class="file-item">${raster.has(f.type)?`<img src="data:${f.type};base64,${esc(f.data)}" alt="Скриншот">`:''}<div><strong>${esc(f.name)}</strong><small>${f.role==='attachment'?'Из письма · ':''}${Math.round(f.data.length*0.75/1024)} КБ</small>${f.mail ? `<details><summary>${esc(f.mail.subject || 'Просмотр письма')}</summary><p>${esc([f.mail.sender,f.mail.recipients,f.mail.date].filter(Boolean).join(' · '))}</p><p class="mail-body">${esc(f.mail.body || f.mail.error || 'Текст недоступен. Оригинал сохранён.')}</p>${f.mail.error && f.mail.body ? `<p>${esc(f.mail.error)}</p>`:''}${f.mail.body ? `<button type="button" data-file-context="${esc(f.id)}">Добавить текст в контекст</button>`:''}</details>`:''}<div class="pills"><button type="button" data-file-open="${esc(f.id)}">Скачать</button><button type="button" data-file-remove="${esc(f.id)}">Убрать</button></div>${get(draft.id) && state.tasks.length>1 ? `<label>Перенести в задачу <select data-file-transfer="${esc(f.id)}">${opt('','Выбрать задачу')}${state.tasks.filter(t=>t.id!==draft.id).map(t=>opt(t.id,t.title)).join('')}</select></label>`:''}</div></article>`).join('') || '<p class="empty">Вложений пока нет.</p>';
  }
  async function parseMail(bytes) {
    const mail={subject:'',sender:'',recipients:'',date:'',body:'',error:''}, extracted=[];
    let people=[];
    const tidy=(v,max=100000)=>String(v || '').slice(0,max);
    try {
      const {reader,data,html}=ReliefMsg.read(bytes);
      if(data.error) throw Error(data.error);
      people=ReliefMsg.participants(data);
      const from=people.find(person=>person.role==='from');
      mail.subject=tidy(data.subject,180); mail.sender=tidy([data.senderName,from?.email||data.senderEmail].filter(Boolean).join(' · '),500);
      mail.recipients=tidy((data.recipients||[]).map(p=>p.email || p.name).filter(Boolean).join(', '),1000);
      mail.date=tidy(data.messageDeliveryTime || data.clientSubmitTime,200); mail.body=tidy(data.body);
      const markup=mail.body?'':html();
      if(markup) {
        // Template contents never activate HTML or load its external images.
        const tpl=document.createElement('template'); tpl.innerHTML=markup.slice(0,500000);
        tpl.content.querySelectorAll('script,style,template').forEach(x=>x.remove());
        tpl.content.querySelectorAll('br,p,li,div').forEach(x=>x.append('\n'));
        mail.body=tidy(tpl.content.textContent).trim();
      }
      let skipped=0, total=0;
      for(const [i,item] of (data.attachments||[]).entries()) {
        if(i>=30) { skipped+=data.attachments.length-i; break; }
        try {
          const f=reader.getAttachment(item);
          if(!f?.content?.byteLength || f.content.byteLength>5*1024*1024 || total+f.content.byteLength>15*1024*1024) { skipped++; continue; }
          const name=String(f.fileName || item.fileName || `attachment-${i+1}`);
          extracted.push(rawFile(name,'application/octet-stream',f.content,'attachment')); total+=f.content.byteLength;
        } catch (_) { skipped++; }
      }
      if(skipped) mail.error=`Не извлечено вложений: ${skipped}. Скачайте оригинал для просмотра в Outlook.`;
    } catch (_) { mail.error='Формат письма не удалось прочитать. Оригинал сохранён для Outlook.'; }
    return {mail,extracted,people};
  }
  async function addFiles(files,{quickImport=false}={}) {
    const token=generation;
    pendingFiles++;
    try {
      for(const f of files) {
        if(token!==generation) return;
        if(f.size>5*1024*1024 || draft.files.length>=120) { alert('Превышен лимит файла или количества вложений.'); continue; }
        try {
          const bytes=new Uint8Array(await f.arrayBuffer()); if(token!==generation) return;
          const isMail=/\.(?:msg|eml)$/i.test(f.name), item=rawFile(f.name,f.type,bytes,isMail?'mail':undefined);
          const imported=isMail ? await parseMail(bytes) : null;
          if(token!==generation) return;
          if(imported) {
            item.mail=imported.mail;
            const source=$('#task-form [name="source"]'); source.value=M.automaticChannel(state,'mail');
            const title=$('#task-form [name="title"]');
            if(!title.value) title.value=item.mail.subject || (quickImport?f.name.replace(/\.(?:msg|eml)$/i,'').slice(0,180):'');
            importTeam(imported.people);
            const available=Math.max(0,119-draft.files.length);
            draft.files.push(item,...imported.extracted.slice(0,available));
            if(imported.extracted.length>available) item.mail.error+= ' Достигнут лимит числа вложений.';
            if(quickImport||imported.people.length) {
              const context=$('#task-form [name="context"]');
              if(quickImport&&!context.value && item.mail.body) context.value=item.mail.body;
              let summary=$('#mail-import-summary');
              if(!summary) {
                summary=document.createElement('p'); summary.id='mail-import-summary'; summary.className='mail-import-summary'; summary.setAttribute('role','status');
                $('#editor-body').prepend(summary);
              }
              const message=document.createElement('span');
              message.textContent=item.mail.error || (!item.mail.body?'Текст письма не извлечён. Проверьте сохранённый оригинал и заполните контекст вручную.':'Письмо прочитано. Проверьте заголовок, отправителя и материалы перед сохранением.');
              summary.replaceChildren(message);
              if(imported.people.length)summary.insertAdjacentHTML('beforeend',' <button type="button" id="review-team">Проверить команду задачи</button>');
            }
          } else draft.files.push(item);
          draft.events.push(event('file',`Добавлено: ${item.name}`)); showFiles();
        } catch (_) { alert('Файл не удалось прочитать.'); }
      }
    } finally { if(token===generation) pendingFiles--; }
  }
  function download(name, blob) {
    const uri=URL.createObjectURL(blob), a=document.createElement('a'); a.href=uri; a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(uri),60000);
  }
  function openUtility(title,content,footer='') {
    hideHover();
    $('#utility-title').textContent=title; $('#utility-body').innerHTML=content;
    $('#utility-footer').innerHTML=footer;
    $('#utility-footer').hidden=!footer;
    if(!$('#utility').open) $('#utility').showModal();
  }
  async function saveSetting(command,id,text,look){
    if(settingsSaving)return;
    if(command==='delete'&&!window.confirm('Удалить запись из справочника?'))return;
    const section=settingsSection, before=state, next={...before};
    const knowledge=server&&section==='topics'?window.parent.ReliefKnowledge:null;
    settingsSaving=true;
    const panel=$('#surface .task-settings-panel');if(panel)panel.inert=true;
    const progress=(count,total)=>{clearTimeout(toastTimer);$('#notice').textContent=`Применение изменений: ${count} из ${total}`;};
    try{
      const notes=knowledge?await knowledge.directoryNotes():null;
      const topics=notes?notes.map(n=>n.topic):topicUsage;
      if(section==='topics'&&!topics)throw Error('Темы памяток ещё не загружены. Повторите после загрузки.');
      const error=Settings.change(next,section,command,id,text,look,topics);
      if(error)throw Error(error);
      const name=text===undefined?'':M.cleanName(text);
      let updatedNotes, count=0;
      if(command==='rename'&&section==='projects'){
        const result=await Settings.renameReferences(before.tasks,'project',id,name,progress);
        next.tasks=result.rows;count=result.count;
      }else if(command==='rename'&&notes){
        const result=await Settings.renameReferences(notes,'topic',id,name,progress);
        if(result.count)updatedNotes=result.rows;
        count=result.count;
      }
      if(before!==state||view!=='settings'||settingsSection!==section)throw Error('Данные или раздел изменились. Повторите операцию.');
      if(count>=200)progress(count,count);
      const previous=editingSetting;editingSetting=null;
      const write=updatedNotes?raw=>knowledge.applyDirectoryNotes(notes,updatedNotes,value=>server.saveMany({tasks:JSON.parse(raw),notes:value})):persist;
      try{if(!commit(next,false,write)){editingSetting=previous;return;}}
      catch(error){editingSetting=previous;throw error;}
      if(updatedNotes){topicUsage=[...new Set(updatedNotes.map(n=>n.topic).filter(Boolean))];render();}
      if(section==='topics'&&sandbox)send({noteTopics:next.noteTopics,topicRename:command==='rename'?{from:id,to:name}:null});
      if(command==='rename'&&section==='projects'&&dashboardProject&&M.nameKey(dashboardProject)===M.nameKey(id))dashboardProject=name;
      taskRoute('section',section);
      if(server){
        const prefix=count?`Применено: ${count} из ${count}. `:'';
        clearTimeout(toastTimer);$('#notice').textContent=`${prefix}Сохранение на локальном сервере…`;
        const saved=await server.flush();
        alert(saved.pending?`${prefix}Сервер пока не подтвердил сохранение. Проверьте состояние хранилища.`:`${prefix}Справочник сохранён.`);
      }else alert(count?`Применено: ${count} из ${count}. Справочник обновлён.`:'Справочник обновлён.');
    }catch(error){alert(error.message);}
    finally{
      settingsSaving=false;
      const current=$('#surface .task-settings-panel');if(current)current.inert=false;
      if(current&&!editingSetting)current.querySelector('[data-settings-name] input')?.focus();
    }
  }
  function openTaskDirectory(kind){
    const project=kind==='project', field=$(`#task-form [name=${project?'project':'type'}]`);
    openUtility('Справочник задач',`<form id="task-directory-form"><p>${project?'Новый проект':'Новый тип задачи'}. Запись сохраняется отдельно от черновика задачи и входит в tasks-data.js.</p><label>Название<input name="name" maxlength="150" required value="${project?esc(field.value):''}"></label><p data-directory-error role="alert" hidden></p><button class="primary">Сохранить в справочник</button></form>`);
    const form=$('#task-directory-form');
    form.elements.name.select();
    form.addEventListener('submit',e=>{
      e.preventDefault();
      const name=M.cleanName(form.elements.name.value), key=M.nameKey(name);
      if(!key){const error=form.querySelector('[data-directory-error]');error.textContent='Введите название.';error.hidden=false;return;}
      const next=structuredClone(state);
      if(project){
        const projects=next.projects||=[];
        const existing=projects.find(x=>M.nameKey(x)===key);
        if(!existing){projects.push(name);if(!commit(next))return;}
        field.value=existing||name;
      }else{
        const existing=M.typeChoices(next).find(([,label])=>M.nameKey(label)===key);
        let id=existing?.[0];
        if(id&&next.hiddenTaskTypes?.includes(id)){alert('Тип скрыт. Включите его в настройках задач.');return;}
        if(!id){id=M.uid();(next.taskTypes||=[]).push({id,name});if(!commit(next))return;}
        field.innerHTML=opt('','Не указан')+Settings.choices(state,'types',id).map(([value,label])=>opt(value,label,id)).join('');
      }
      $('#utility').close();
      field.dispatchEvent(new Event('input',{bubbles:true}));
      field.focus();
    });
  }
  function taskHelp() {
    utilityRoute=true;taskRoute('help');
    const [, , title, hint]=definitions.find(([id])=>id===view)||['editor','','Создание и редактирование задач','После сохранения вы вернётесь в исходный раздел.'];
    const example=sandbox&&state.sample&&!['statistics','editor'].includes(view)?`<aside class="example">${V.example(view,sandbox,state.tasks)}</aside>`:'';
    const timelineHelp=view==='timeline'?'<p>Слева выбранный день, справа следующий. Прокрутка общая. Перетаскивайте карточки между днями или меняйте время за края; сохраняйте черновики кнопкой над лентой.</p>':'';
    openUtility(`Подсказки · ${title}`,`<div id="task-help"><p>${esc(hint)}</p>${timelineHelp}${sandbox?'<p class="empty">Деморежим: правки не затрагивают рабочие данные и сбрасываются при обновлении.</p>':''}${example}${V.legend(makeContext())}</div>`);
  }
  function cardLegend() {
    utilityRoute=true;taskRoute('legend');
    const row=(mark,label,action,stage)=>`<li><span class="legend-mark${stage?` ${stage}`:''}"${stage?` data-legend-stage="${stage}"`:''}>${mark}</span><div><strong>${label}</strong>${action?`<p>${action}</p>`:''}</div></li>`;
    const group=(title,rows,className='')=>`<section${className?` class="${className}"`:''}><h3>${title}</h3><ul>${rows.join('')}</ul></section>`;
    const stages={inbox:'Новую задачу ещё нужно разобрать.',ready:'Можно начинать работу.',active:'Работа начата.',waiting:'Ожидается ответ или результат.',done:'Работа завершена.',cancelled:'Задача или этап отменены либо удалены.'};
    const deadlines=[['!','overdue','Просрочено'],['◷','today','Срок сегодня'],['◷','soon','Срок близко'],['◷','normal','Срок не наступил'],['✓','normal','Задача завершена']];
    openUtility('Легенда карточек',`<p>Стадии, сроки, приоритеты и кнопки управления этапами.</p><div class="card-legend">
      ${group('Стадии',Object.entries(M.stages).map(([key,label])=>row(V.stageIcon(key),label,stages[key],key)))}
      ${group('Срок и срочность',deadlines.map(([icon,key,label])=>row(`<span class="task-deadline" data-deadline="${key}">${icon}</span>`,label,'')).concat(row('<span class="task-urgent">↑</span>','Высокий приоритет','Справочный признак. Приоритет меняется в редакторе.')))}
      ${group('Управление этапами',WV.controlLegend.map(([op,label,description])=>row(WV.controlIcon(op),label,description)),'legend-stage-controls')}
      ${group('Источник и возраст',[row('· ✉ ≡ ◇','Источник','Ручной ввод, почта, чат или встреча соответственно. Отдельного действия нет.'),row('▂▃▅▇','Возраст','Время от создания до текущего дня или последнего завершения. Шкала справочная.')])}</div>`);
  }
  let previewOrigin;
  function previewTask(id,lane) {
    const t=get(id); if(!t) return;
    const lanes=W.lanes(t,W.dateKey(new Date()));
    const projection=lanes.includes(lane)?lane:lanes[0];
    previewOrigin={id,lane:projection};
    utilityRoute=true;taskRoute('task',id);
    const stages=view==='board'&&!W.managed(t)?`<div class="stage-strip preview-stages" role="group" aria-label="Стадия задачи">${Object.entries(M.stages).filter(([stage])=>stage!=='cancelled').map(([stage,label])=>`<button type="button" class="${stage}" aria-pressed="${t.stage===stage}" data-preview-task="${esc(id)}" data-preview-stage="${stage}"><i></i>${label}</button>`).join('')}</div>`:'';
    const people=new Map(state.contacts.map(p=>[p.id,p.name]));
    const originButton=t.knowledgeOrigin?`<button type="button" data-open-note="${esc(id)}">Открыть памятку: ${esc(t.knowledgeOrigin.noteTitle)}${t.knowledgeOrigin.stepTitle?` · ${esc(t.knowledgeOrigin.stepTitle)}`:''}</button>`:'';
    const details=[['Проект',t.project],['Приоритет',M.priorityChoices(state).find(([id])=>id===t.priority)?.[1]],['Тип задачи',M.typeChoices(state).find(([id])=>id===t.type)?.[1]],['Дата начала',t.startDate&&V.short(t.startDate)],['Срок',M.taskDue(t)&&V.short(M.taskDue(t))],['Напоминание',M.reminderDate(t)&&V.short(M.reminderDate(t))],['Кто прислал',M.senders(t).map(id=>people.get(id)).join(', ')],['Команда задачи',M.teamMembers(t).map(id=>people.get(id)).join(', ')],['Что ждём',standaloneExpectation(t)],['Следующий шаг',t.next],['Что сделано',t.done],['Контекст',t.context],['Заметки',t.notes],['Зависит от',get(t.depends)?.title],['Материалы',t.files.map(f=>f.name).join(', ')]];
    const prose=new Set(['Что ждём','Следующий шаг','Что сделано','Контекст','Заметки']);
    const factRows=entries=>entries.filter(([,v])=>v).map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('');
    const facts=factRows(details.filter(([label])=>!prose.has(label))), summary=factRows(details.filter(([label])=>prose.has(label)));
    const rows=M.assignments(t);
    const assignments=Object.entries(assignmentKinds).map(([kind,label])=>{
      const group=rows.filter(a=>a.kind===kind);
      return group.length?`<h4>${label}</h4><ul class="assignment-preview-list">${group.map(a=>`<li class="assignment-preview"><strong>${esc(people.get(a.person))}</strong>${a.text?`<p>${esc(a.text)}</p>`:''}<small><span>${assignmentStatuses[a.status]}</span>${a.due?` · <time datetime="${esc(a.due)}">${esc(V.short(a.due))}</time>`:''}</small>${People.addresses(state.contacts.find(p=>p.id===a.person)).length?`<button type="button" data-mail-task="${esc(id)}" data-mail-row="${rows.indexOf(a)}">${WV.controlIcon('request')}Письмо по поручению</button>`:''}</li>`).join('')}</ul>`:'';
    }).join('');
    const parent=t.meetingOrigin&&get(t.meetingOrigin.taskId);
    const sourceStage=parent&&W.items(parent).find(s=>s.id===t.meetingOrigin.stageId);
    const agreements=M.meetingAgreements(state.tasks,id);
    const stageSources=new Set(state.tasks.filter(child=>!child.deleted&&child.meetingOrigin?.taskId===id).map(child=>child.meetingOrigin.stageId));
    const stageProtocols=W.items(t).flatMap(stage=>{
      const editable=!t.deleted&&stage.status==='done'&&M.stageMeeting(t,stage);
      const rows=stageSources.has(stage.id)?M.meetingAgreements(state.tasks,id,stage.id):[];
      return rows.length||editable?[`<details class="meeting-agreements"><summary>Протокол этапа: ${esc(stage.title)}</summary>${WV.protocol(rows,state.contacts)}${editable?`<button type="button" data-edit-protocol="${esc(id)}" data-edit-protocol-stage="${esc(stage.id)}">Изменить протокол этапа</button>`:''}</details>`]:[];
    }).join('');
    const protocol=(parent?V.open(parent,sourceStage?`Открыть исходную задачу · этап «${sourceStage.title}»`:'Открыть исходную встречу'):'')+((agreements.length||t.type==='meeting'&&t.stage==='done')?WV.protocol(agreements,state.contacts)+(t.type==='meeting'&&!t.deleted?`<button type="button" data-edit-protocol="${esc(id)}">Изменить протокол</button>`:''):'')+stageProtocols;
    const archive=projection==='cancelled';
    const remove=`<button class="task-delete-button" type="button" data-${archive?'purge':'delete'}-task="${esc(id)}">${WV.controlIcon('delete-stage')}${archive?'Удалить задачу окончательно':'Удалить задачу'}</button>`;
    const footer=t.deleted?remove:`<div class="pills"><button class="primary" type="button" data-edit-task="${esc(id)}">${WV.controlIcon('edit')}Редактировать задачу</button><button type="button" data-mail-task="${esc(id)}">${WV.controlIcon('request')}Письмо по задаче</button></div>${remove}`;
    openUtility('Просмотр задачи',`<section class="task-preview"><div>${W.lanes(t,W.dateKey(new Date())).map(V.badge).join(' ')} ${V.source(t,makeContext())}</div><h3>${esc(t.title)}</h3>${t.deleted?'<p class="empty">Задача удалена</p>':''}${stages}${t.stage==='inbox'?'<p class="empty">Входящая задача · можно уточнить детали перед началом работы.</p>':''}<div class="task-preview-layout"><section aria-label="Сведения о задаче"><dl class="task-preview-facts"><div><dt>Создана</dt><dd>${createdTime(t.created)}</dd></div>${facts}</dl>${summary?`<dl class="task-preview-summary">${summary}</dl>`:''}${WV.linkList(t.links,'Ссылки задачи')}${originButton}${protocol}${assignments}</section>${WV.panel(t,'detail',false,'',state.contacts,true,new Map(M.typeChoices(state)))}</div></section>`,footer);
  }
  function purgeArchived(id,stageId){
    const t=get(id), stage=stageId&&t&&W.items(t).find(s=>s.id===stageId);
    if(!t||stageId&&!stage)return;
    if(draft?.id===id&&dirtyEditor()){alert('Сначала сохраните или отмените черновик задачи.');return;}
    const next=structuredClone(state);
    if(!M.purgeArchive(next,id,stageId)){alert('Можно окончательно удалить только отменённую или удалённую запись.');return;}
    if(!confirm(`Окончательно удалить ${stage?`этап «${stage.title}»`:`задачу «${t.title}» и все её этапы, включая активные` } из активной базы? В приложении это действие нельзя отменить.`))return;
    if(!commit(next))return;
    if(!stage){clearBoardSelection();$('#utility').close();}
    else refreshWorkDetail(id);
  }
  function deleteTask(id){
    const t=get(id);
    if(!t||t.deleted)return;
    if(draft?.id===id&&dirtyEditor()){alert('Сначала сохраните или отмените черновик задачи.');return;}
    if(!confirm(`Удалить задачу «${t.title}» со всеми её этапами? Фактическое время этапов будет удалено. Карточка останется в «Отменено/Удалено».`))return;
    if(applyWork(id,(_tasks,item)=>{
      const from=item.stage;
      if(!W.deleteTask(item))return false;
      if(from!==item.stage)item.events.push({at:Date.now(),kind:'move',from,to:item.stage});
      item.events.push(event('edit','Задача удалена'));
      return true;
    })) {
      ui.shownLanes.add('cancelled');
      $('#utility').close();render();
    }
  }
  let newPersonPicker=null;
  $('#utility').addEventListener('close',()=>{if(!$('#utility').open)newPersonPicker=null;});
  function removeContact(id){
    const person=state.contacts.find(p=>p.id===id);
    if(!person)return;
    const used=t=>M.senders(t).includes(id)||M.teamMembers(t).includes(id)||t.meetingOrigin?.people?.includes(id)||t.meetingOrigin?.agreements?.some(a=>a.people.includes(id))||M.assignments(t).some(row=>row.person===id)||W.items(t).some(s=>s.request?.person===id)||[t.from,t.sent,t.waitFor].includes(id);
    if(state.tasks.some(used)||[...document.querySelectorAll('#task-form [data-contact-picker]')].some(field=>field.value===id)){
      alert('Сотрудник используется в задачах или черновике. Сначала измените связанные задачи.');return;
    }
    if(!window.confirm(`Удалить сотрудника «${person.name}» из справочника?`))return;
    if(commit({...state,contacts:state.contacts.filter(p=>p.id!==id)})){
      refreshContactPickers();
      $('[data-action="add-contact"]')?.focus();
    }
  }
  function refreshContactPickers(){
    for(const field of document.querySelectorAll('#task-form [data-contact-picker],#work-dialog [data-team-picker]')){
      const team=field.hasAttribute('data-team-picker');
      field.innerHTML=contactOptions(field.value,team,stagedContacts(field));
      if(team) updateTeamRow(field);
    }
  }
  function selectSavedContact(id){
    const picker=newPersonPicker;
    newPersonPicker=null;
    picker.value=id;
    if(picker.hasAttribute('data-team-picker'))updateTeamRow(picker);
    $('#utility').close();picker.focus();
  }
  function contacts(edit='',direct=false) {
    if(!newPersonPicker){utilityRoute=true;taskRoute('contacts',...(edit?[edit]:[]));}
    const pending=stagedContacts(newPersonPicker);
    const p=People.normalize(pending.get(edit)||state.contacts.find(row=>row.id===edit)||{id:'',name:'',team:'',sigma:'',alpha:''});
    const staged=newPersonPicker?.hasAttribute('data-team-picker')&&(!edit||pending.has(edit));
    const field=(key,label,attrs='')=>`<label>${label}<input name="${key}" value="${esc(key==='personnelNumber'?People.displayPersonnelNumber(p[key]):p[key])}" ${attrs}></label>`;
    const mail=[['Сигма',p.sigma],['Альфа',p.alpha],['Прежний адрес',p.email]].flatMap(([label,address])=>[address].filter(People.isEmail).map(a=>`<a href="${esc(People.mailto(a,'',''))}">${label}: ${esc(a)}</a>`)).join(' · ');
    openUtility('Справочник людей',`${!newPersonPicker?`<div class="contact-list">${state.contacts.map(row=>`<button data-contact-edit="${esc(row.id)}"><strong>${esc(row.name)}</strong><small>${esc([row.position||row.team,People.displayPersonnelNumber(row.personnelNumber)].filter(Boolean).join(' · ')||'Без должности')}</small></button>`).join('')||'<p>Контактов пока нет.</p>'}</div>`:''}<form id="contact-form" data-edit="${esc(p.id)}"><h3>${p.id?'Редактирование':'Новый сотрудник'}</h3><div class="fields two">${field('firstName','Имя','required maxlength="150"')}${field('lastName','Фамилия','maxlength="150"')}${field('personnelNumber','Табельный номер','inputmode="numeric" pattern="[0-9]{1,20}" maxlength="20" aria-describedby="personnel-help"')}${field('position','Должность','maxlength="150"')}${field('team','Команда','maxlength="150"')}${field('sigma','Сигма-адрес','type="email" maxlength="254"')}${field('alpha','Альфа-адрес','type="email" maxlength="254"')}${field('mobile','Мобильный телефон','type="tel" maxlength="80"')}${field('sberChat','СберЧат','maxlength="500"')}</div><small id="personnel-help">До 20 цифр. Необязательно, но номер не может повторяться.</small><p id="personnel-error" role="alert" hidden></p><label>По каким вопросам обращаться<textarea name="comment" maxlength="2000">\n${esc(p.comment)}</textarea></label>${mail?`<p>${mail}</p>`:''}<div class="pills"><button class="primary">${staged?'Сохранить в черновике':'Сохранить контакт'}</button>${p.id?'<button data-action="contacts" type="button">Новый контакт</button>':''}</div></form>`);
    const form=$('#contact-form');
    const list=$('#utility .contact-list');
    form.querySelector('[data-action=contacts]')?.remove();
    if(direct){
      list?.remove();
      form.dataset.direct='true';
      form.elements.firstName.focus();
    }else if(list){
      list.insertAdjacentHTML('beforebegin','<div class="pills contact-directory-actions"><button type="button" class="primary" data-action="new-contact">Добавить сотрудника</button></div>');
    }
    const mobile=form.elements.mobile;
    mobile.placeholder='9107100456';
    mobile.value=People.formatMobile(mobile.value);
    mobile.addEventListener('input',e=>{
      if(e.inputType?.startsWith('delete')||e.isComposing)return;
      if(mobile.selectionEnd===mobile.value.length){
        const formatted=People.formatMobile(mobile.value);
        if(formatted!==mobile.value)mobile.value=formatted;
      }
    });
    mobile.addEventListener('blur',()=>{mobile.value=People.formatMobile(mobile.value);});
    form.elements.lastName.closest('label').insertAdjacentHTML('afterend',field('middleName','Отчество','maxlength="150"'));
  }
  function draftMail(t,{assignment}={}) {
    const assignments=M.assignments(t);
    const participants=[...new Set([...M.senders(t),...assignments.map(a=>a.person),...(assignment?[assignment.person]:[])])];
    const directory=new Map(state.contacts.map(p=>[p.id,p]));
    const sent=new Set([...assignments,...(assignment?[assignment]:[])].filter(a=>a.kind==='sent').map(a=>a.person));
    const selected=People.addressList(participants.flatMap(id=>People.addresses(directory.get(id)).slice(0,sent.has(id)?2:1)).join(',')).join(', ');
    const missing=participants.filter(id=>!People.addresses(directory.get(id)).length).map(id=>directory.get(id)?.name||'Неизвестный участник');
    const rows=assignments.filter(a=>a.status==='open');
    const row=assignment||rows.find(a=>a.kind==='wait')||rows.find(a=>a.kind==='sent');
    const options=state.contacts.flatMap(p=>{
      const values=People.addresses(p);
      return [...values.map(a=>[a,`${p.name} · ${a}`]),...(values.length>1?[[values.join(', '),`${p.name} · ${values.length===2?'оба адреса':'все адреса'}`]]:[])];
    });
    const focus=row?.text?`${row.kind==='wait'?'Ожидаю':'Что нужно сделать'}: ${row.text.slice(0,650)}`:standaloneExpectation(t)&&`Ожидаю: ${standaloneExpectation(t).slice(0,650)}`;
    const subject=(assignment&&row.kind==='sent'?`Поручение: ${t.title}`:t.title).slice(0,180);
    const instruction=[focus,row?.due&&`Срок поручения: ${row.due}`,row&&`Статус поручения: ${assignmentStatuses[row.status]||row.status}`].filter(Boolean).join('\n');
    const context=[`Задача: ${t.title}`,`Стадия: ${M.stages[t.stage]||M.stages.inbox}`,t.project&&`Проект: ${t.project}`,M.taskDue(t)&&`Срок задачи: ${M.taskDue(t)}`,t.done&&`Что сделано: ${t.done.slice(0,280)}`,t.next&&t.next!==row?.text&&`Следующий шаг: ${t.next.slice(0,280)}`,t.context&&`Краткое описание: ${t.context.slice(0,420)}`].filter(Boolean).join('\n');
    const body=['Здравствуйте!',instruction,context].filter(Boolean).join('\n\n');
    const picker=(field,label)=>`<label>${label}<select data-mail-add="${field}">${opt('','Выбрать человека и адрес')}${options.map(([a,text])=>opt(a,text)).join('')}</select></label>`;
    openUtility('Черновик письма',`<form id="mail-form"><label>Кому<input name="to" required value="${esc(selected)}" placeholder="Адреса через запятую"></label>${missing.length?`<p class="empty">Нет адреса в справочнике: ${esc(missing.join(', '))}.</p>`:''}<div class="fields two"><label>Копия (Cc)<input name="cc" placeholder="Адреса через запятую"></label>${picker('cc','Добавить в копию из справочника')}</div><label>Тема<input name="subject" value="${esc(subject)}" maxlength="180"></label><label>Текст / выбранный фрагмент<textarea name="body" rows="9" maxlength="3000">${esc(body.slice(0,3000))}</textarea></label><p class="empty">Откроется почтовое приложение по умолчанию. Проверьте адресатов и текст; вложения добавляются вручную.</p><button class="primary">Открыть в почте ↗</button></form>`);
  }

  function drill(code,trigger) {
    const [,a,b]=code.split('|'), subset=state.tasks.filter(t=>[a,b].includes(t.id));
    const local=trigger.closest('[data-stat-view]')?.querySelector('[data-stat-drill]');
    if(local) {
      statTriggers.set(trigger.closest('[data-stat-view]'),trigger);
      local.querySelector('[data-stat-title]').textContent='Связанные задачи';
      local.querySelector('[data-stat-list]').innerHTML=V.list(subset,t=>`<p>${esc(t.next || t.project)}</p>`,makeContext(subset));
      local.hidden=false; local.querySelector('[data-stat-title]').focus(); return;
    }
    $('#drill-title').textContent='Связанные задачи'; $('#drill-list').innerHTML=V.list(subset,t=>`<p>${esc(t.next || t.project)}</p>`,makeContext(subset)); $('#drill').hidden=false;
    $('#drill').scrollIntoView({block:'nearest'});
  }
  const workDialog=$('#work-dialog');
  let pendingWork;
  workDialog.addEventListener('close',()=>{
    if(workDialog.open)return;
    if(workFormRoute){const id=workFormRoute;workFormRoute=null;if($('#utility').open)taskRoute('task',id);else send({routeClosed:true,routeView:view});}
    const restore=pendingWork?.restorePreview;
    pendingWork=null;pendingAgreementContacts.clear();
    if(restore)previewTask(restore);
  });
  const editorStartField=id=>draft?.id===id?$('#task-form').elements.startDate:null;
  function syncEditorStart(id,date,saved=false){
    const field=editorStartField(id);
    if(!field||field.value||!date)return;
    draft.startDate=field.value=date;
    if(saved){
      // This field was committed with the stage; other editor edits remain unsaved.
      const baseline=JSON.parse(savedForm);
      baseline[0].startDate=date;
      savedForm=JSON.stringify(baseline);
      scheduleJournal();
    }
    updateReminderFields();
  }
  function applyWork(id,mutate){
    const item=get(id);
    if(item){
      const next=structuredClone(state), t=get(id,next);
      if(!mutate(next.tasks,t,next)||!W.valid(next.tasks)||!commit(next))return false;
      if(t.startDate!==item.startDate)syncEditorStart(id,t.startDate,true);
      return true;
    }
    if(draft?.id!==id)return false;
    const t=structuredClone(draft);
    if(!mutate([t],t)||!W.valid([t]))return false;
    if(t.startDate!==draft.startDate)syncEditorStart(id,t.startDate);
    draft.workStages=t.workStages;render();scheduleJournal();send({editorDraft:Boolean(dirtyEditor())});return true;
  }
  function refreshWorkDetail(id){
    const panel=$('#utility .work-panel');
    if($('#utility').open&&panel){
      const taskId=panel.dataset.workTask||id;
      previewTask(taskId,previewOrigin?.id===taskId?previewOrigin.lane:undefined);
    }
  }
  function openWorkForm(t,op,s,index,meeting=false,protocolStage){
    if(op==='edit'&&s&&view!=='editor'){workFormRoute=t.id;taskRoute('task',t.id,'stage',s.id,'edit');}
    pendingWork={id:t.id,key:s?.id,index,op,meeting,protocolStage,clicked:Date.now()};
    $('#work-error').hidden=true;
    $('#work-dialog-title').textContent=meeting?(protocolStage?'Протокол встречи по этапу':'Протокол встречи'): (['begin','add'].includes(op)?'Добавить этап':op==='request'?'Запросить данные':op==='correct'?'Уточнить фактическое время':op==='finish'?'Завершить этап':op==='comment'?'Комментарии этапа':'Настроить этап');
    let typeOptions='';
    if(['add','begin','edit'].includes(op)){
      const parentType=view==='editor'&&draft?.id===t.id?$('#task-form [name=type]').value:t.type;
      const name=M.typeChoices(state).find(([id])=>id===parentType)?.[1];
      const current=s?.type??'';
      typeOptions=opt('',`Как у задачи${name?` — ${name}`:''}`,current)+Settings.choices(state,'types',current).map(([id,label])=>opt(id,label,current)).join('');
    }
    $('#work-dialog-body').innerHTML=WV.form(op,s,op==='finish-meeting'?t.done:s?.sessions[index],state.contacts,meeting?M.meetingAgreements(state.tasks,t.id,protocolStage):undefined,typeOptions);
    if(meeting&&!protocolStage){
      const outcomes=W.items(t).filter(stage=>stage.id!==s?.id&&stage.status!=='deleted'&&stage.outcome);
      if(outcomes.length)$('#work-stage-form .meeting-protocol').insertAdjacentHTML('beforebegin',`<details class="meeting-agreements"><summary>Итоги других этапов</summary><ul>${outcomes.map(stage=>`<li><strong>${esc(stage.title)}:</strong> ${esc(stage.outcome)}</li>`).join('')}</ul></details>`);
    }
    workDialog.showModal();($('#work-stage-form :is(textarea,input:not([type=checkbox]),select)')||$('#work-stage-form [data-agreement-add]:enabled'))?.focus();
  }
  function workAction(b){
    const parent=b.closest('[data-work-task]'), {workTask:id,workMode:mode}=parent.dataset;
    const t=get(id)||(draft?.id===id?draft:null);if(!t||t.deleted)return;
    const key=b.dataset.workStage||b.closest('[data-work-stage]')?.dataset.workStage, op=b.dataset.workOp;
    const s=W.items(t).find(x=>x.id===key), index=Number(b.dataset.workIndex);
    if(mode==='board')(ui.workOpen||=new Set()).add(id);
    if(op==='delete-stage'){
      if(!s||s.status==='deleted')return;
      const loss=s.sessions.length?' Фактическое время этапа будет удалено.':'';
      const timer=s.status==='running'?' Таймер остановится.':'';
      const when=mode==='editor'&&get(id)?' Удаление применится после сохранения задачи.':'';
      if(!window.confirm(`Удалить этап «${s.title}»?${loss}${timer}${when}`))return;
      if(mode!=='editor'&&M.meetingFinishes(t,key,op)){openWorkForm(t,op,s,index,true);return;}
      if(mode==='editor'&&get(id)){
        removedDraftStages.add(key);render();scheduleJournal();send({editorDraft:Boolean(dirtyEditor())});
      }else if(!applyWork(id,(_tasks,item)=>W.remove(item,key)))alert('Не удалось удалить этап.');
      else refreshWorkDetail(id);
      return;
    }
    if(op==='comment'&&(!s||s.status==='deleted'||mode==='editor'&&removedDraftStages.has(key)))return;
    if(!get(id)&&['begin','request','finish','comment'].includes(op)){alert('Сначала сохраните задачу.');return;}
    if(['add','begin','edit','correct','request','finish','comment'].includes(op)){
      const protocolStage=op==='finish'&&M.stageMeeting(t,s)?key:undefined;
      openWorkForm(t,op,s,index,Boolean(protocolStage)||op==='finish'&&M.meetingFinishes(t,key),protocolStage);return;
    }
    if(!get(id)){alert('Сначала сохраните задачу, затем запустите или завершите этап.');return;}
    if(op==='reset-stage'||op==='reset-task'){
      const stage=op==='reset-stage';
      const prompt=stage?`Вернуть этап «${s.title}» в начало? Его фактическое время и ожидание будут сброшены.`:
        `Вернуть задачу «${t.title}» в начало? Фактическое время и ожидания всех этапов будут сброшены.`;
      if(window.confirm(prompt)&&applyWork(id,(_tasks,item)=>W.reset(item,stage?key:undefined)))refreshWorkDetail(id);
      return;
    }
    if(op==='cancel'&&M.meetingFinishes(t,key,op)){openWorkForm(t,op,s,index,true);return;}
    if(op==='cancel'&&!window.confirm(`Отменить этап «${s.title}»? Уже учтённое время сохранится.`))return;
    if(applyWork(id,(tasks,item)=>W.action(tasks,item,key,op)))refreshWorkDetail(id);
    else alert('Не удалось изменить этап. Проверьте время последних интервалов.');
  }
  workDialog.addEventListener('input',e=>{
    if(e.target.type==='datetime-local')WV.refreshIntervalFields(workDialog);
  });
  workDialog.addEventListener('click',e=>{
    const button=e.target.closest('button'),protocol=button?.closest('.meeting-protocol');if(!protocol)return;
    const add=protocol.querySelector('[data-agreement-add]');
    if(button.hasAttribute('data-agreement-add')){
      if(protocol.querySelectorAll('[data-agreement-new],[data-agreement-saved]:not([hidden])').length>=M.maxAgreements){alert(`Не более ${M.maxAgreements} договорённостей.`);return;}
      const rows=protocol.querySelector('[data-agreement-rows]');rows.insertAdjacentHTML('beforeend',WV.agreementRow(teamRow('',pendingAgreementContacts)));rows.lastElementChild.querySelector('textarea').focus();
    }else if(button.hasAttribute('data-agreement-person')){
      const list=button.closest('[data-agreement-new]').querySelector('.agreement-people');
      const empty=[...list.querySelectorAll('select')].find(field=>!field.value);
      if(empty){empty.focus();return;}
      list.insertAdjacentHTML('beforeend',teamRow('',pendingAgreementContacts));list.lastElementChild.querySelector('select').focus();
    }else if(button.hasAttribute('data-agreement-remove')){
      const saved=button.closest('[data-agreement-saved]');
      if(saved){if(!confirm(`Удалить договорённость и ${saved.hasAttribute('data-agreement-stage')?'связанный этап':'связанную задачу'} при сохранении протокола?`))return;saved.hidden=true;}
      else button.closest('[data-agreement-new]').remove();
      add.focus();
    }
  });
  workDialog.addEventListener('submit',e=>{
    if(e.target.id!=='work-stage-form'||!pendingWork)return;
    e.preventDefault();
    const {id,key,index,op,clicked,meeting,protocolStage,editorSave}=pendingWork, values=new FormData(e.target);
    if(meeting){
      const rows=[...e.target.querySelectorAll('[data-agreement-new]')].map(row=>({text:row.querySelector('textarea').value.trim(),people:[...row.querySelectorAll('[data-team-picker]')].map(x=>x.value).filter(Boolean)}));
      const removed=[...e.target.querySelectorAll('[data-agreement-saved][hidden]')].map(row=>row.dataset.agreementSaved);
      const error=$('#work-error');
      if(rows.some(row=>!row.text||!row.people.length)){error.textContent='Укажите текст и хотя бы одного исполнителя для каждого пункта.';error.hidden=false;return;}
      const outcome=(values.get('outcome')||'').trim();
      if(editorSave&&editorSave.base!==state){error.textContent='Данные изменились. Закройте протокол и снова сохраните задачу.';error.hidden=false;return;}
      const edited=editorSave&&structuredClone(editorSave.next);
      const saveProtocol=(next,task,now)=>{
        for(const person of new Set(rows.flatMap(row=>row.people))){
          const entry=pendingAgreementContacts.get(person);
          if(entry&&!next.contacts.some(p=>p.id===person))next.contacts.push(entry);
        }
        return M.saveMeetingProtocol(next,task,rows,removed,now,protocolStage);
      };
      const ok=edited?saveProtocol(edited,get(id,edited))&&commit(edited):applyWork(id,(tasks,t,next)=>{
        const now=Date.now();
        if(op==='finish-meeting'){
          if(W.managed(t)||outcome.length>W.maxOutcome||!M.move(t,'done',now))return false;
          t.done=outcome;
        }else if(op!=='edit-protocol'){
          if(!protocolStage&&!M.meetingFinishes(t,key,op,now))return false;
          if(!(op==='delete-stage'?W.remove(t,key):W.action(tasks,t,key,op,now,outcome)))return false;
        }
        return saveProtocol(next,t,now);
      });
      if(!ok){error.textContent='Не удалось сохранить протокол. Проверьте состояние встречи и исполнителей.';error.hidden=false;return;}
      const restore=pendingWork.restorePreview;
      workDialog.close();pendingWork=null;pendingAgreementContacts.clear();
      if(editorSave)editorSave.saved();else if(restore)previewTask(restore);else refreshWorkDetail(id);
      return;
    }
    if(op==='comment'){
      const text=values.get('comment').trim();
      if(!text||!applyWork(id,(_tasks,t)=>W.comment(t,key,text))){
        $('#work-error').textContent=text?'Не удалось сохранить комментарий. Проверьте, что этап не удалён, а лимит записей не исчерпан.':'Введите текст комментария.';
        $('#work-error').hidden=false;return;
      }
      workDialog.close();pendingWork=null;refreshWorkDetail(id);return;
    }
    const at=k=>values.get(k)?new Date(values.get(k)).getTime():undefined;
    const ok=applyWork(id,(tasks,t)=>{
      if(op==='finish')return W.action(tasks,t,key,'finish',Date.now(),values.get('outcome'));
      if(op==='correct')return W.correct(tasks,t,key,index,at('start'),at('end')??null);
      if(op==='request'){
        const s=W.items(t).find(stage=>stage.id===key),person=values.get('person'),text=values.get('text').trim();
        if(!s||!text||!state.contacts.some(p=>p.id===person))return false;
        if(s.status==='running'&&!W.action(tasks,t,key,'pause',clicked))return false;
        if(s.status!=='paused')return false;
        s.request={person,text};return true;
      }
      const title=values.get('title').trim(),plan=at('plan'),description=values.get('description').trim(),type=values.get('type');
      const links=WV.linkValues(e.target);
      if(!M.validLinks(links))return false;
      if(!title||description.length>W.maxDescription||(plan!==undefined&&!Number.isFinite(plan))||(type&&!M.typeChoices(state).some(([id])=>id===type)))return false;
      if(op==='add'||op==='begin'){
        const added=W.add(t,title,plan,description,{inheritStartDate:!editorStartField(id)?.value});
        if(!added)return false;
        if(type)added.type=type;
        if(links.length)added.links=links;
        return true;
      }
      const stages=W.items(t),s=stages.find(x=>x.id===key);if(!s)return false;
      const now=Date.now(), sessions=s.sessions.map((period,i)=>({start:at(`sessionStart${i}`),end:period.end===null?null:at(`sessionEnd${i}`)}));
      if(sessions.some(({start,end})=>!Number.isFinite(start)||start>now||(end!==null&&(!Number.isFinite(end)||end>now||end<start))))return false;
      t.workStages=stages;s.title=title;s.sessions=sessions;
      if(type)s.type=type;else delete s.type;
      if(links.length)s.links=links;else delete s.links;
      if(plan===undefined)delete s.plan;else s.plan=plan;
      if(description) s.description=description;else delete s.description;
      delete s.due;
      return true;
    });
    if(!ok){const error=$('#work-error');error.hidden=false;error.textContent='Не удалось сохранить этап. Проверьте название, адреса ссылок (https:// или http://), последовательность дат и пересечения фактического времени.';return;}
    workDialog.close();pendingWork=null;refreshWorkDetail(id);
  });
  $('#surface').addEventListener('toggle',e=>{
    const details=e.target;
    if(!details.matches('.work-disclosure')||!details.isConnected)return;
    const key=details.closest('[data-task-key]').dataset.taskKey;
    const opened=ui.workOpen||=new Set();
    if(details.open)opened.add(key);else opened.delete(key);
  },true);
  document.addEventListener('click',e=>{
    if(view==='timeline') {
      const mini=$('[data-timeline-mini][open]');
      if(mini&&!e.composedPath().includes(mini)) mini.open=false;
    }
    const b=e.target.closest('button'); if(!b) return; const d=b.dataset;
    if(d.linkAdd!==undefined||d.linkRemove!==undefined){
      const editor=b.closest('[data-link-editor]'), rows=editor.querySelector('[data-link-rows]'), form=b.closest('form');
      if(d.linkRemove!==undefined){b.closest('[data-link-row]').remove();editor.querySelector('[data-link-add]').focus();}
      else if(rows.children.length<M.maxLinks){rows.insertAdjacentHTML('beforeend',WV.linkRow());rows.lastElementChild.querySelector('[data-link-url]').focus();}
      else alert(`Можно добавить не более ${M.maxLinks} ссылок.`);
      form.dispatchEvent(new Event('input',{bubbles:true}));
      return;
    }
    if(d.directory){openTaskDirectory(d.directory);return;}
    if(d.workClose!==undefined){workDialog.close();return;}
    if(d.workOp){workAction(b);return;}
    if(d.editProtocol){
      const task=get(d.editProtocol);
      const stage=task&&d.editProtocolStage&&W.items(task).find(s=>s.id===d.editProtocolStage);
      if(task&&!task.deleted&&(d.editProtocolStage?stage?.status==='done'&&M.stageMeeting(task,stage):task.type==='meeting'))openWorkForm(task,'edit-protocol',stage||undefined,undefined,true,stage?.id);
      return;
    }
    if(d.workBucket){ui.workBucket=d.workBucket;render();$(`[data-work-bucket="${d.workBucket}"]`)?.focus();return;}
    if(b.closest('#task-help .example')) $('#utility').close();
    if(d.dashboardJump) {
      const report=$(`.dashboard-report[data-stat-view="${d.dashboardJump}"]`);
      report.open=true; report.querySelector('summary').focus(); report.scrollIntoView({block:'start'});
    }
    else if(d.dashboardAll) for(const report of document.querySelectorAll('.dashboard-report')) report.open=d.dashboardAll==='open';


    else if(d.statPick!==undefined) statDrill(Number(d.statPick),b);
    else if(d.statReset!==undefined) {
      const root=b.closest('[data-stat-view]'); delete statisticFilters[root.dataset.statView];
      renderStatistics(root); root.querySelector('[data-stat-reset]').focus({preventScroll:true});
    }
    else if(d.selectionPreview!==undefined)previewTask(b.closest('.ticket').dataset.taskKey,b.closest('.lane').dataset.stage);
    else if(d.task) {
      const card=boardCardAt(b);
      if(card&&e.detail>0)return;
      if(b.closest('#calendar-day-tasks')) $('#utility').close();
      previewTask(d.task,card?.closest('.lane')?.dataset.stage);
    }
    else if(d.deleteTask) deleteTask(d.deleteTask);
    else if(d.purgeTask) purgeArchived(d.purgeTask);
    else if(d.purgeStage){const task=b.closest('[data-work-task]');if(task)purgeArchived(task.dataset.workTask,d.purgeStage);}
    else if(d.editTask) { utilityRoute=false;$('#utility').close(); openTask(d.editTask); }
    else if(d.addStage==='inbox') openTask();
    else if(d.moreLane) {
      const limits=ui.laneLimits ||= {}, stage=d.moreLane, previous=limits[stage]||12;
      limits[stage]=previous+12; render();
      $(`[data-stage="${stage}"] .ticket:nth-of-type(${previous+1}) button`)?.focus({preventScroll:true});
    }
    else if(d.filterStage) { $('#stage-filter').value=$('#stage-filter').value===d.filterStage?'':d.filterStage; render(); }

    else if(d.week!==undefined) { ui.week=Number(d.week)?(ui.week||0)+Number(d.week):0; render(); }
    else if(d.timelineStep!==undefined) {
      const context=makeContext(), step=Number(d.timelineStep);
      ui.timelineDate=step?T.shift(T.dateFor(context),step):context.today;
      taskRoute('date',ui.timelineDate);
      render(); $(`[data-timeline-step="${step}"]`).focus({preventScroll:true});
    }
    else if(d.timelineSelect||d.timelineTarget) {
      const date=d.timelineSelect||d.timelineTarget;
      if(view!=='timeline'||!M.validDay(date)) return;
      ui.timelineDate=date; render();
      taskRoute('date',date);
      const target=d.timelineSelect?$('[data-timeline-mini] summary'):$(`[data-timeline-busy="${d.timelineBusy}"]:not(:disabled)`);
      (target||$('[data-timeline-picker]')).focus({preventScroll:true});
    }
    else if(d.calendarScale) { ui.calendarScale=d.calendarScale; render(); taskRoute('date',ui.calendarAnchor||makeContext().today,d.calendarScale); }
    else if(d.calendarStep!==undefined) { ui.calendarAnchor=K.shift(makeContext(),Number(d.calendarStep)); render(); taskRoute('date',ui.calendarAnchor,ui.calendarScale||'week'); }
    else if(d.calendarMonthOpen) {
      ui.calendarAnchor=d.calendarMonthOpen; ui.calendarScale='month'; render();
      taskRoute('date',ui.calendarAnchor,'month');
      $('[data-calendar-scale="month"]').focus({preventScroll:true});
    }
    else if(d.timelineOpen) {
      $('#utility').close();
      ui.timelineDate=d.timelineOpen; view='timeline'; render(); window.scrollTo(0,0);
      awaitingView='timeline'; send({navigate:'timeline',route:['date',d.timelineOpen]});
      $('[data-timeline-picker]').focus({preventScroll:true});
    }
    else if(d.calendarDay) {
      utilityRoute=true;taskRoute('date',d.calendarDay,'agenda');
      openUtility(K.dateTitle(d.calendarDay),K.agenda(d.calendarDay,makeContext()));
    }
    else if(d.settingsSection&&view==='settings'&&Object.hasOwn(Settings.sections,d.settingsSection)){
      settingsSection=d.settingsSection;editingSetting=null;render();$(`[data-settings-section="${settingsSection}"]`)?.focus();
      taskRoute('section',settingsSection);
    }
    else if(d.settingsCancel!==undefined&&view==='settings'){editingSetting=null;render();taskRoute('section',settingsSection);}
    else if(d.settingsOp&&view==='settings'){
      if(d.settingsOp==='rename'){editingSetting=d.entry;render();taskRoute('section',settingsSection,'edit',d.entry);$('[data-settings-name][data-entry]:not([data-entry=""]) input')?.focus();}
      else saveSetting(d.settingsOp,d.entry);
    }
    else if(d.openNote){const t=get(d.openNote);if(t?.knowledgeOrigin){$('#utility').close();send({navigate:'knowledge',knowledgeOrigin:t.knowledgeOrigin});}}
    else if(d.person) { ui.person=d.person; render(); taskRoute('person',d.person); }
    else if(d.drill) drill(d.drill,b);


    else if(d.addSender!==undefined){addSender()?.focus();}
    else if(d.removeSender!==undefined){b.closest('.sender-row').remove();$('[data-add-sender]').focus();}
    else if(d.addTeam!==undefined){addTeamMember()?.focus();}
    else if(d.removeTeam!==undefined){const add=b.closest('[data-agreement-new]')?.querySelector('[data-agreement-person]')||$('[data-add-team]');b.closest('[data-team-row]').remove();add?.focus();}
    else if(d.personCreate!==undefined||d.teamContact!==undefined) {
      newPersonPicker=b.closest('.assignment-editor,.sender-row').querySelector('[data-contact-picker]');
      if(b.closest('#work-dialog')&&$('#utility').open){
        pendingWork.restorePreview=$('#utility .work-panel')?.dataset.workTask||pendingWork.id;
        $('#utility').close();
      }
      contacts(d.teamContact!==undefined?newPersonPicker.value:''); $('#contact-form [name=firstName]').focus();
    }
    else if(b.id==='review-team'){
      $('#task-team-title').focus();
      $('#task-team-title').scrollIntoView({block:'start'});
    }
    else if(d.contactEdit) contacts(d.contactEdit,view==='settings');
    else if(d.contactDelete) removeContact(d.contactDelete);
    else if(d.previewStage){
      if(moveBoardTask(d.previewTask,d.previewStage,{notify:false})){
        previewTask(d.previewTask);
        $(`[data-preview-stage="${d.previewStage}"]`).focus({preventScroll:true});
      }
    }
    else if(d.addAssignment) {
      const rows=b.closest('fieldset').querySelector('.assignment-rows');
      if(document.querySelectorAll('#editor .assignment-editor').length>=1000) { alert('Достигнут лимит числа поручений.'); return; }
      rows.insertAdjacentHTML('beforeend',assignmentRow());
      rows.lastElementChild.querySelector('select').focus();
    }
    else if(d.mailTask) {
      const t=get(d.mailTask);if(!t)return;
      if(d.mailRow!==undefined){const assignment=M.assignments(t)[Number(d.mailRow)];if(assignment)draftMail(t,{assignment});}
      else draftMail(t);
    }
    else if(d.assignmentMail!==undefined) {
      const element=b.closest('.assignment-editor'), fieldset=element.closest('fieldset');
      const assignment={kind:fieldset.dataset.assignmentKind,...Object.fromEntries([...element.querySelectorAll('[data-assignment-field]')].map(el=>[el.dataset.assignmentField,el.value]))};
      if(!assignment.person||!assignment.text.trim()){alert('Выберите ответственного и введите текст поручения.');return;}
      draftMail({...draft,...formValues()},{assignment});
    }
    else if(d.removeAssignment!==undefined) {
      const row=b.closest('.assignment-editor');
      (row.nextElementSibling?.querySelector('select') || row.closest('fieldset').querySelector('[data-add-assignment]')).focus();
      row.remove();
    }
    else if(d.fileOpen) { const f=draft.files.find(f=>f.id===d.fileOpen); download(f.name,new Blob([Uint8Array.from(atob(f.data),c=>c.charCodeAt(0))],{type:'application/octet-stream'})); }
    else if(d.fileRemove) { const f=draft.files.find(f=>f.id===d.fileRemove); draft.files=draft.files.filter(x=>x!==f); draft.events.push(event('file',`Убрано: ${f.name}`)); showFiles(); }
    else if(d.fileContext) { const body=draft.files.find(x=>x.id===d.fileContext).mail.body, input=$('#task-form [name="context"]'); input.value=[input.value,body].filter(Boolean).join('\n\n').slice(0,100000); alert('Текст добавлен в контекст карточки.'); }
    else if(d.action) ({
      new:()=>openTask(), close:()=>leaveEditor(), 'close-quick':()=>$('#quick-dialog').close(), 'close-utility':()=>$('#utility').close(),
      clear:()=>{ $('#search').value=''; $('#stage-filter').value=''; if(view==='board') boardFilters.reset(); if(view==='map'){
        ui.mapStages=V.defaultMapStages();
        for(const box of mapStageFilter.querySelectorAll('input'))box.checked=ui.mapStages.has(box.value);
      } render(); },
      'close-drill':()=>{ $('#drill').hidden=true; }, contacts:()=>contacts(), 'add-contact':()=>contacts('',true), 'new-contact':()=>{contacts();$('#contact-form [name=firstName]').focus();}, outlook:()=>$('#outlook-file').click(),
      'close-stat-drill':()=>{ const root=b.closest('[data-stat-view]'); root.querySelector('[data-stat-drill]').hidden=true; statTriggers.get(root)?.focus({preventScroll:true}); },
      draft:()=>draftMail({...draft,...formValues()})
    }[d.action])?.();
  });

  document.addEventListener('change', async e=>{
    const x=e.target;
    if(x.dataset.mailAdd==='cc'&&x.value){
      const field=x.form.elements.cc;
      field.value=People.addressList(`${field.value}, ${x.value}`).join(', ');
      x.value='';return;
    }
    if(x.hasAttribute('data-team-picker')) updateTeamRow(x);
    if(x.id==='work-period'){ui.workPeriod=x.value;render();$('#work-period')?.focus();return;}
    if(x.hasAttribute('data-timeline-picker')) {
      if(M.validDay(x.value)) { ui.timelineDate=x.value; render(); $('[data-timeline-picker]').focus({preventScroll:true}); }
      else x.value=T.dateFor(makeContext());
    }
    if(x.id==='outlook-file' && x.files[0]) {
      const file=x.files[0]; x.value='';
      if(!/\.(?:msg|eml)$/i.test(file.name)) { alert('Выберите сообщение Outlook с расширением .msg или .eml.'); return; }
      if(view!=='editor'&&dirtyEditor()) {openTask();alert('Открыт черновик. Импортируйте письмо повторно, чтобы добавить его в эту задачу.');return;}
      if(view!=='editor') openTask();
      await addFiles([file],{quickImport:true});
    }
    if(x.id==='dashboard-project') { dashboardProject=x.value; render(); $('#dashboard-project').focus({preventScroll:true}); }
    if(x.dataset.statFilter) {
      const key=x.dataset.statFilter, root=x.closest('[data-stat-view]');
      (statisticFilters[root.dataset.statView] ||= {})[key]=x.value;
      renderStatistics(root); root.querySelector(`[data-stat-filter="${key}"]`).focus({preventScroll:true});
    }
    if(x.dataset.ui) { ui[x.dataset.ui]=x.value; render(); }
    if(x.id==='add-files') { const files=[...x.files]; x.value=''; await addFiles(files); }

    if(x.dataset.fileTransfer && x.value) {
      const dest=x.value, file=draft.files.find(f=>f.id===x.dataset.fileTransfer), start=get(draft.id);
      const valid=start?.files.some(f=>f.id===file.id);
      if(!valid) { x.value=''; alert('Сначала сохраните карточку с новым вложением.'); return; }
      if(change(draft.id,(item,next)=>{ const target=get(dest,next); if(!target) return false; item.files=item.files.filter(f=>f.id!==file.id); target.files.push(file); item.events.push(event('transfer',`Перенесено в «${target.title}»: ${file.name}`)); target.events.push(event('transfer',`Получено из «${item.title}»: ${file.name}`)); })) {
        draft.files=draft.files.filter(f=>f.id!==file.id); draft.events.push(get(draft.id).events.at(-1)); showFiles(); alert('Материал перенесён в другую задачу.');
      }
    }
  });
  document.addEventListener('submit',e=>{
    if(e.target.matches('[data-settings-name]')&&view==='settings'){
      e.preventDefault();
      const fields=e.target.elements;
      saveSetting(e.target.dataset.entry?'rename':'add',e.target.dataset.entry,fields.name.value,{icon:fields.icon?.value,color:fields.color?.value});
    } else if(e.target.id==='contact-form') {
      e.preventDefault(); const values=Object.fromEntries(new FormData(e.target)), id=e.target.dataset.edit || M.uid();
      for(const key of Object.keys(values))values[key]=values[key].trim();
      values.mobile=People.formatMobile(values.mobile);
      values.name=[values.firstName,values.middleName,values.lastName].filter(Boolean).join(' ');
      if(!values.firstName||values.name.length>150) { alert('Введите имя. Имя, отчество и фамилия вместе — до 150 символов.'); return; }
      const next=structuredClone(state), p=next.contacts.find(p=>p.id===id);
      const pending=stagedContacts(newPersonPicker);
      const staged=!p&&newPersonPicker?.hasAttribute('data-team-picker');
      const number=People.personnelNumber(values.personnelNumber);
      const duplicate=number&&[...next.contacts,...pendingTeamContacts.values(),...pendingAgreementContacts.values()].some(row=>row.id!==id&&row.personnelNumber===number);
      if(number===null||duplicate) {
        const error=$('#personnel-error');error.hidden=false;
        error.textContent=number===null?'Введите от 1 до 20 цифр.':'Этот табельный номер уже используется.';
        e.target.elements.personnelNumber.focus();return;
      }
      delete values.personnelNumber;
      const previous=p||pending.get(id)||{id};
      const entry=People.migrateMail({...previous,...values});
      if(!entry.middleName)delete entry.middleName;
      if(number)entry.personnelNumber=number;else delete entry.personnelNumber;
      if(staged){
        pending.set(id,entry);
        refreshContactPickers();
        selectSavedContact(id);
        return;
      }
      if(p)next.contacts[next.contacts.indexOf(p)]=entry;
      else next.contacts.push(entry);
      if(commit(next)) {
        refreshContactPickers();
        if(newPersonPicker?.isConnected){
          selectSavedContact(id);
        }else if(e.target.dataset.direct){
          $('#utility').close();
          ui.person=id;render();
          $(`[data-person="${id}"]`)?.focus({preventScroll:true});
        }else contacts(id);
        alert('Контакт сохранён.');
      }
    } else if(e.target.id==='mail-form') {
      e.preventDefault(); const {to,cc,subject,body}=Object.fromEntries(new FormData(e.target));
      const uri=People.mailto(to,subject,body,cc);
      if(!uri) { alert('Проверьте адреса в полях «Кому» и «Копия».'); return; }
      location.href=uri;
    }
  });
  document.addEventListener('paste',e=>{
    if(view==='editor' && !$('#utility').open && !$('#quick-dialog').open && e.clipboardData?.files.length) { e.preventDefault(); addFiles([...e.clipboardData.files]); }
  });
  document.addEventListener('dragover',e=>{
    const target=e.target.closest('#file-zone'); if(!target) return;
    e.preventDefault(); document.querySelectorAll('.drop-target').forEach(n=>{if(n!==target)n.classList.remove('drop-target');}); target.classList.add('drop-target');
  });
  document.addEventListener('dragleave',e=>{const t=e.target.closest('.drop-target'); if(t && !t.contains(e.relatedTarget))t.classList.remove('drop-target');});
  document.addEventListener('drop',e=>{
    const target=e.target.closest('#file-zone'); if(!target) return; e.preventDefault();
    target.classList.remove('drop-target'); addFiles([...e.dataTransfer.files]);
  });
  document.body.inert=true;
  (async()=>{
    try {
      if(sandbox) {
        $('#storage').textContent='Демо · изменения до обновления';

        return;
      }
      if(server){
        const data=server.get('tasks');
        if(data!==undefined){
          try{
            const next=M.decode(JSON.stringify(data));
            if(next.sample||next.contactsExternal)throw Error('Нужен полный рабочий снимок.');
            state=next;
          }catch{invalidServerTasks=true;state=blank();}
        }
        return;
      }
      let timeout;
      try { db=await Promise.race([openDatabase(),new Promise((_,reject)=>{ timeout=setTimeout(reject,1800); })]); }
      finally { clearTimeout(timeout); }
      const raw=await transact('readonly',store=>store.get('main'));
      if(raw && !localRaw) {
        const cached=M.decode(raw);
        if(taskFileStatus==='file') {if(taskJSON(cached)!==taskFileRaw)taskRecovery=M.encode(cached);}
        else state=cached;
      }
      $('#storage').textContent=raw||localRaw?'Сохранено локально':'Локально · IndexedDB';
    } catch (_) { $('#storage').textContent=localRaw?'Сохранено локально':'Локально · доступен экспорт'; }
    finally {
      if(server)serverStatus();
      else if(taskFileStatus==='file'){
        if(localRaw&&taskJSON(M.decode(localRaw))!==taskFileRaw)taskRecovery=M.encode(M.decode(localRaw));
        $('#storage').textContent=taskRecovery?'Загружен tasks-data.js · есть резервная версия':'Загружен tasks-data.js';
      }
      if(!sandbox&&!server){
        if(pendingDiskTasks)try {
          const next=M.decode(M.encode({...pendingDiskTasks,contacts:diskContacts||cachedContacts||state.contacts}));
          if(next.sample)throw Error('Демофайл');
          delete next.contactsExternal;
          if(taskJSON(state)!==taskJSON(next)&&(localRaw||hasTaskData(state)))taskRecovery=M.encode(state);
          state=next;taskFileRaw=taskJSON(next);taskFileStatus='file';
          $('#storage').textContent=taskRecovery?'Загружен tasks-data.js · есть резервная версия':'Загружен tasks-data.js';
        }catch{}
        const people=cachedContacts||state.contacts;
        if(diskContacts&&cachedContacts&&contactsJSON(people)!==contactsJSON(diskContacts))contactRecovery=people;
        const selected=diskContacts||cachedContacts;
        if(selected)try{state=M.decode(M.encode({...state,contacts:selected}));}catch{contactFileStatus='invalid';diskContacts=null;$('#storage').textContent='Справочник несовместим со ссылками на людей в задачах';}
      }
      render(); document.body.inert=false; initialized=true; send({ready:true,status:status(),backupRecovery:!!taskRecovery,contactRecovery:!!contactRecovery});
      refreshStages();
    }
  })();
})();
