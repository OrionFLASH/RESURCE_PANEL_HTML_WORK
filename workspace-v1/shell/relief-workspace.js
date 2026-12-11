/* Relief owns the document and navigation. The local task view is a content pane. */
(function () {
  'use strict';
  const $=id=>document.getElementById(id);
  const releaseFormat=new Intl.DateTimeFormat('ru-RU',{year:'2-digit',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  function showVersion(id,version,releasedAt){
    if(typeof version!=='string'||!/^\d+\.\d+\.\d+$/.test(version))return;
    $(`${id}-version`).textContent=version;
    if(typeof releasedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(releasedAt))return;
    const date=new Date(releasedAt);
    if(!Number.isFinite(date.getTime()))return;
    const time=$(`${id}-release`);
    time.dateTime=releasedAt;
    time.textContent=releaseFormat.format(date).replace(',','');
    time.title=`Выпуск: ${date.toLocaleString('ru-RU')} (местное время)`;
    time.hidden=false;
  }
  showVersion('frontend',window.RP_VERSION?.version,window.RP_VERSION?.releasedAt);
  showVersion('backend',window.NavigatorServerBoot?.backendVersion,window.NavigatorServerBoot?.backendReleasedAt);
  const frame=$('tasks-pane'), links=$('links-nav'), tasks=$('tasks-nav');
  const channel='routes-relief-v2';
  const tokenNames=['canvas','surface','paper','type','sub','stroke','accent','wash','bad','good'];
  const loading=$('tasks-loading'), commands=document.querySelectorAll('[data-task-command]');
  const sections=[['board','panel','Канбан'],['timeline','calendar','Лента дня'],['calendar','calendar','Календарь'],['map','route','Карта зависимостей'],['people','users','Люди и поручения'],['statistics','params','Статистика']];
  const byId=new Map(sections.map(([key,icon,title])=>[key,{icon,title}]));
  byId.set('editor',{title:'Создание и редактирование задач'});
  byId.set('settings',{title:'Настройки задач'});
  const settingsButton=document.querySelector('[data-open-task-settings]');
  const resumeDraft=document.createElement('button');
  resumeDraft.id='task-resume-draft';resumeDraft.type='button';resumeDraft.className='control';
  resumeDraft.textContent='Продолжить черновик';resumeDraft.hidden=true;
  settingsButton.before(resumeDraft);
  resumeDraft.addEventListener('click',()=>choose('tasks','editor'));
  const mode=new URLSearchParams(location.search).get('mode');
  const previewFilters=mode==='demo'&&new URLSearchParams(location.search).get('preview')==='filters';
  const demo=mode==='demo'||['#demo','#demo-statistics','#demo-calendar','#demo-editor','#demo-timeline','#demo-notes'].includes(location.hash);
  let area='links', view='board', ready=false, loadTimer;
  let frameReady=false, request=0, editorDraft=false;
  let noteTask=null, pendingLinkedTask='';
  let applyingRoute=false, pendingRoute, currentHash='';
  const initialHash=location.hash;
  const baseRoute=()=>area==='tasks'?(view==='board'?['tasks']:['tasks',view]):[area==='knowledge'?'notes':area];
  function writeRoute(parts){
    if(applyingRoute)return;
    const hash='#'+parts.map(encodeURIComponent).join('/');
    if(location.hash!==hash){
      const url=new URL(location.href);
      if(demo)url.searchParams.set('mode','demo');
      url.hash=hash;
      history.pushState(null,'',url);
    }
    currentHash=hash;
  }
  function dispatchRoute(parts){
    if(!frameReady){pendingRoute=parts;return;}
    post({command:'apply-route',parts});
  }
  const catalogRoute=(parts,menuOnly=false)=>document.dispatchEvent(new CustomEvent('relief-catalog-restore',{detail:{parts,menuOnly}}));
  function restoreRoute(){
    if(currentHash===location.hash)return;
    if(currentHash&&(quickPending||backup.isBusy()||ReliefKnowledge.hasDraft()||area==='tasks'&&editorDraft)){
      history.replaceState(null,'',currentHash);
      return;
    }
    const aliases={'#demo-statistics':'#tasks/statistics','#demo-calendar':'#tasks/calendar','#demo-editor':'#tasks/editor','#demo-timeline':'#tasks/timeline','#demo-notes':'#notes','#demo':'#tasks'};
    let parts;
    try{parts=(aliases[location.hash]||location.hash||'#links').slice(1).split('/').map(decodeURIComponent);}catch{parts=['links'];}
    const [root,sub,...rest]=parts;
    currentHash=location.hash;
    applyingRoute=true;pendingRoute=undefined;
    try{
      if(root==='tasks'){
        const target=byId.has(sub)?sub:'board';
        choose('tasks',target);
        const tail=byId.has(sub)?rest:parts.slice(1);
        catalogRoute(tail[0]==='appearance'?['menu',tail[1]]:[],true);
        dispatchRoute(tail);
      }else if(root==='notes'){
        catalogRoute([],true);choose('knowledge');ReliefKnowledge.restoreRoute(parts.slice(1));
      }else if(root==='backup'){
        catalogRoute([],true);choose('backup');if(sub==='help'&&!$('backup-help').open)$('backup-help').showModal();
        if(sub!=='help'&&$('backup-help').open)$('backup-help').close();
      }else{
        choose('links');
        if(location.hash)catalogRoute(root==='links'?parts.slice(1):[]);
      }
    }finally{applyingRoute=false;}
  }
  const replies=new Map();
  function loadFrame(){
    if(frame.hasAttribute('src'))return;
    frame.src='tasks/task-view.html?embed=1&v=83'+(demo?'#demo':'');
    loadTimer=setTimeout(()=>{if(!ready)loading.textContent='Не удалось открыть задачи. Проверьте файлы workspace-v1.';},6000);
  }
  const quickButton=$('workspace-quick'),quickDialog=$('workspace-quick-dialog'),quickForm=$('workspace-quick-form');
  const quickError=quickForm.querySelector('[role=alert]');
  let quickPending=false, quickSequence=0, quickRequest;
  function rpc(operation,raw,contactsRaw){
    loadFrame();
    const id=++request;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{replies.delete(id);reject(Error('Модуль задач не ответил. Проверьте состояние задач перед повтором.'));},15000);
      const message={command:'backup',request:id,operation,raw,contactsRaw};
      replies.set(id,{message,resolve,reject,timer});
      if(frameReady)post(message);
    });
  }
  const backup=ReliefBackup.mount({demo,rpc});
  document.addEventListener('relief-open-linked-task',e=>{
    if(area!=='knowledge'||typeof e.detail!=='string')return;
    pendingLinkedTask=e.detail;choose('tasks','board');
    if(frameReady){post({command:'preview-linked-task',id:pendingLinkedTask});pendingLinkedTask='';}
  });
  document.addEventListener('relief-note-to-task',e=>{
    if(area!=='knowledge'||noteTask)return;
    noteTask={command:'note-to-task',note:e.detail};
    loadFrame();
    if(frameReady)post(noteTask);
  });
  const linksDownload=$('backup-links-download'), linksState=$('backup-links-state');
  function syncLinksBackup(){
    const ok=document.body.dataset.ready==='1'&&Boolean(window.RP?.admin);
    const changed=ok&&RP.admin.linksChanged();
    const marker=$('backup-update-links');
    marker.hidden=!changed;
    marker.parentElement.toggleAttribute('data-needs-update',changed);
    linksDownload.disabled=!ok;
    linksState.textContent=changed?'Есть правки: скачайте links.js и замените файл в папке data/.':ok?'Каталог совпадает с файлом на диске. При необходимости можно скачать его копию.':'Каталог не загружен.';
    $('backup-nav').toggleAttribute('data-links-changed',changed);
    backup.linksStatus(changed,ok);
  }
  linksDownload.addEventListener('click',()=>RP.admin.downloadLinks());
  document.addEventListener('relief-links-download',()=>backup.rememberDownload('links.js'));
  document.addEventListener('relief-links-state',syncLinksBackup);
  document.addEventListener('DOMContentLoaded',syncLinksBackup);
  let showFiltersOnReady=previewFilters;
  for(const [key,icon,title] of sections) {
    const button=document.createElement('button');
    button.type='button'; button.className='choice task-choice'; button.dataset.taskView=key;
    button.setAttribute('aria-controls','tasks-pane');
    const glyph=document.createElement('span'); glyph.className='choice-icon'; glyph.dataset.icon=icon; glyph.setAttribute('aria-hidden','true');
    const label=document.createElement('span'); label.className='choice-name'; label.textContent=title;
    button.append(glyph,label); $('task-sections').append(button);
  }
  const toggle=$('task-demo-toggle');
  toggle.textContent=demo?'Вернуться к рабочим данным':'Включить деморежим';
  // A hash-only demo entry must also switch documents, not just change the fragment.
  toggle.href=demo?(location.search?'index.html#tasks':'index.html?mode=work#tasks'):'index.html?mode=demo#demo';
  $('task-header-mode').textContent=demo?'Демо':'Рабочие данные';
  $('task-header-mode').title=demo?'Деморежим: изменения действуют до обновления страницы':'Рабочее пространство';
  function post(msg={}) {
    if(frame.hasAttribute('src')) frame.contentWindow.postMessage({channel,...msg},'*');
  }
  async function sendTopicUsage(){
    try {const notes=await ReliefKnowledge.directoryNotes();post({topicUsage:[...new Set(notes.map(note=>note.topic).filter(Boolean))]});}
    catch { /* Leave deletion disabled if the notes cannot be read. */ }
  }
  document.addEventListener('relief-backup-change',e=>{if(e.detail?.dataset==='notes')void sendTopicUsage();});
  function sync() {
    if(area!=='tasks') return;
    const style=getComputedStyle(document.body);
    post({view,theme:document.documentElement.dataset.theme,glass:document.body.hasAttribute('data-relief-glass'),palette:Object.fromEntries(tokenNames.map(k=>[k,style.getPropertyValue('--'+k).trim()]))});
  }
  quickButton.addEventListener('click',()=>{
    if(area==='tasks'){post({command:'quick'});return;}
    quickError.hidden=true;
    $('workspace-quick-status').textContent='';
    quickDialog.showModal();
  });
  quickDialog.addEventListener('cancel',e=>{if(quickPending)e.preventDefault();});
  quickDialog.addEventListener('close',()=>{quickForm.reset();quickButton.focus({preventScroll:true});});
  quickForm.querySelector('[data-workspace-quick-close]').addEventListener('click',()=>quickDialog.close());
  quickForm.addEventListener('submit',e=>{
    e.preventDefault();
    const title=quickForm.elements.title.value.trim();
    if(quickPending)return;
    if(!title){quickError.textContent='Введите текст задачи.';quickError.hidden=false;return;}
    quickPending=true;quickError.hidden=true;
    for(const button of quickForm.querySelectorAll('button'))button.disabled=true;
    quickForm.elements.title.readOnly=true;
    quickRequest=++quickSequence;
    post({command:'quick-create',request:quickRequest,title});
  });
  function choose(next,id=view,section,route=[]) {
    const changed=area!==next;
    if(area==='tasks'&&next!=='tasks') post({command:'close-board-filters'});
    if(next!=='tasks'||id!=='board') document.body.removeAttribute('data-board-filters-open');
    area=next; view=byId.has(id)?id:'board';
    document.body.dataset.area=area;
    const taskMode=area==='tasks';
    settingsButton.setAttribute('aria-pressed',String(taskMode&&view==='settings'));
    resumeDraft.hidden=!taskMode||!editorDraft||view==='editor';
    const knowledgeMode=area==='knowledge';
    frame.hidden=!taskMode||!ready;
    loading.hidden=!taskMode||ready;
    for(const button of commands) button.disabled=!ready;
    $('board').hidden=area!=='links';
    $('knowledge-pane').hidden=!knowledgeMode;
    $('backup-pane').hidden=area!=='backup';
    $('backup-nav').setAttribute('aria-pressed',String(area==='backup'));
    if(area==='backup'){backup.open();syncLinksBackup();}
    else backup.close();
    if(knowledgeMode){$('knowledge-nav').open=true;ReliefKnowledge.open();loadFrame();if(frameReady)post({command:'knowledge-links'});}
    else for(const button of $('knowledge-types').children)button.setAttribute('aria-pressed','false');
    document.querySelector('.task-header-tools').hidden=!taskMode;
    document.querySelector('.task-header-context').hidden=!taskMode;
    $('task-header-hint').hidden=!taskMode;
    $('task-header-title').textContent=taskMode?byId.get(view).title:'';
    $('task-header-hint').textContent='';
    $('catalog').setAttribute('aria-label',taskMode?'Рабочая область задач':knowledgeMode?'База знаний':area==='backup'?'Управление копиями':'Каталог ссылок');
    if(taskMode) {
      tasks.open=true;
      loadFrame();
      sync();
    } else if(area==='links') links.open=true;
    for(const b of $('task-sections').children) b.setAttribute('aria-pressed',String(taskMode&&b.dataset.taskView===view));
    if(area!=='links') for(const b of $('link-sections').querySelectorAll('button')) b.setAttribute('aria-pressed','false');
    writeRoute(area==='links'&&section?['links','section',section]:taskMode&&route.length?['tasks',view,...route]:knowledgeMode&&section?['notes','kind',section]:baseRoute());
    if(knowledgeMode&&section!==undefined)ReliefKnowledge.restoreRoute(section?['kind',section]:[]);
    if((changed||section)&&area==='links') document.dispatchEvent(new CustomEvent('relief-links-shown',{detail:{section}}));
    if(changed) requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')));
  }
  frame.addEventListener('load',sync);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&area==='tasks'){post({command:'hide-hover'});post({command:'clear-card-selection'});}},true);
  document.addEventListener('click',()=>{if(area==='tasks')post({command:'clear-card-selection'});},true);
  window.addEventListener('message',e=>{
    if(e.source!==frame.contentWindow||e.data?.channel!==channel) return;
    if(typeof e.data.editorDraft==='boolean') {
      editorDraft=e.data.editorDraft;
      resumeDraft.hidden=area!=='tasks'||!editorDraft||view==='editor';
    }
    if(typeof e.data.boardFiltersOpen==='boolean') document.body.toggleAttribute('data-board-filters-open',area==='tasks'&&view==='board'&&e.data.boardFiltersOpen);
    if(quickPending&&e.data.quickReply===quickRequest){
      quickPending=false;
      for(const button of quickForm.querySelectorAll('button'))button.disabled=false;
      quickForm.elements.title.readOnly=false;
      if(e.data.ok){quickDialog.close();$('workspace-quick-status').textContent='Задача добавлена во входящие.';}
      else{quickError.textContent='Не удалось добавить задачу. Проверьте состояние хранилища и повторите.';quickError.hidden=false;quickForm.elements.title.focus();}
    }
    if(e.data.quickClosed&&area==='tasks'){
      quickButton.focus({preventScroll:true});
      if(e.data.routeView===view&&location.hash.endsWith('/quick'))writeRoute(baseRoute());
    }
    if(demo&&Array.isArray(e.data.noteTopics)){
      if(e.data.topicRename)document.dispatchEvent(new CustomEvent('relief-demo-topic-rename',{detail:e.data.topicRename}));
      document.dispatchEvent(new CustomEvent('relief-note-topics',{detail:e.data.noteTopics}));
      void sendTopicUsage();
    }
    if(typeof e.data.status==='string') $('task-mode-status').textContent=e.data.status.slice(0,100);
    if(typeof e.data.status==='string') backup.taskStatus(e.data.status);
    if(['tasks','contacts'].includes(e.data.backupChanged))backup.changed(e.data.backupChanged);
    if(e.data.backupRecovery)backup.recoverySignal('tasks');
    if(e.data.contactRecovery)backup.recoverySignal('contacts');
    const reply=replies.get(e.data.backupReply);
    if(reply){clearTimeout(reply.timer);replies.delete(e.data.backupReply);if(e.data.error)reply.reject(Error(e.data.error));else reply.resolve(e.data.result);}
    if(e.data.ready) {
      void sendTopicUsage();
      frameReady=true;quickButton.disabled=false;for(const entry of replies.values())post(entry.message);if(noteTask)post(noteTask);
      if(area==='knowledge')post({command:'knowledge-links'});
      if(pendingLinkedTask){sync();post({command:'preview-linked-task',id:pendingLinkedTask});pendingLinkedTask='';}
      backup.changed();sync();
      if(area==='tasks'&&pendingRoute){dispatchRoute(pendingRoute);pendingRoute=undefined;}
    }
    if(Array.isArray(e.data.knowledgeTasks))ReliefKnowledge.relatedTasks(e.data.knowledgeTasks);
    if(e.data.noteTask&&noteTask){
      noteTask=null;
      if(area==='knowledge'){
        if(e.data.noteTask==='opened')choose('tasks','editor');
        else $('knowledge-status').textContent='У вас уже есть черновик задачи. Сохраните или отмените его, затем снова нажмите «Создать задачу».';
      }
    }
    if(area==='tasks'&&typeof e.data.navigate==='string') {
      if(e.data.navigate==='links') {
        choose('links','board',e.data.section);
      } else if(['knowledge','backup','backup-compare'].includes(e.data.navigate)) {
        choose(e.data.navigate==='backup-compare'?'backup':e.data.navigate,'board',e.data.navigate==='knowledge'&&!e.data.knowledgeOrigin?(e.data.section??''):undefined);
        if(e.data.navigate==='knowledge'&&e.data.knowledgeOrigin)ReliefKnowledge.openOrigin(e.data.knowledgeOrigin);
        if(e.data.navigate==='backup-compare')backup.compare();
      }
      else if(byId.has(e.data.navigate)) choose('tasks',e.data.navigate,undefined,Array.isArray(e.data.route)?e.data.route:[]);
    }
    if(area==='tasks'&&e.data.routeView===view&&Array.isArray(e.data.route)&&e.data.route.every(p=>typeof p==='string'&&p.length<=160))writeRoute(e.data.route.length?['tasks',view,...e.data.route]:baseRoute());
    if(area==='tasks'&&e.data.routeView===view&&e.data.routeClosed&&/\/(task|contacts|quick|help|legend|filters)(\/|$)/.test(location.hash))writeRoute(baseRoute());
    if(e.data.switchMode===true&&area==='tasks'&&['editor','timeline'].includes(view)) location.href=toggle.href;
    if(area==='tasks'&&e.data.rendered===view&&typeof e.data.hint==='string') {
      const hint=$('task-header-hint');
      hint.textContent=e.data.hint.split('. ')[0].replace(/\.$/,'')+'.';
      hint.title=e.data.hint;
    }
    if(area==='tasks'&&e.data.rendered===view&&!ready) {
      ready=true;
      clearTimeout(loadTimer);
      loading.hidden=true;
      frame.hidden=false;
      if(showFiltersOnReady&&view==='board') {showFiltersOnReady=false;post({command:'open-board-filters'});}
      for(const button of commands) button.disabled=false;
    }
  });
  document.addEventListener('click',e=>{
    if(area==='backup'&&backup.isBusy()&&e.target.closest('#section-rail')) { e.preventDefault();e.stopImmediatePropagation();return; }
    const guarded=['editor','timeline'].includes(view);
    if(e.target.closest('#task-demo-toggle')&&guarded) {
      e.preventDefault(); post({command:'leave',destination:'mode'}); return;
    }
    const button=e.target.closest('button');
    if(button?.id==='backup-compare') {
      if(area==='tasks'&&guarded)post({command:'leave',destination:'backup-compare'});
      else {choose('backup');backup.compare();}
    }
    if(button?.id==='backup-nav') {
      if(area==='tasks'&&guarded) post({command:'leave',destination:'backup'});
      else choose('backup');
    }
    const noteSection=button?.closest('#knowledge-types')?button.dataset.kind:undefined;
    if(noteSection!==undefined||area!=='knowledge'&&e.target.closest('#knowledge-nav > summary')){
      e.preventDefault();
      if(area==='tasks'&&guarded)post({command:'leave',destination:'knowledge',section:noteSection??''});
      else choose('knowledge',view,noteSection??'');
    }
    if(button===settingsButton&&area==='tasks'&&view!=='settings'){
      if(guarded)post({command:'leave',destination:'settings'});
      else choose('tasks','settings');
    }
    if(button?.dataset.taskView) {
      if(area==='tasks'&&guarded&&button.dataset.taskView!==view) post({command:'leave',destination:button.dataset.taskView});
      else choose('tasks',button.dataset.taskView);
    }
    if(button?.dataset.taskCommand) post({command:button.dataset.taskCommand});

    if(area!=='links'&&button?.dataset.action==='section'&&button.closest('#link-sections')) {
      e.stopImmediatePropagation();
      const section=button.dataset.id;
      if(area==='tasks'&&guarded) post({command:'leave',destination:'links',section});
      else choose('links',view,section);
    }
    if(e.target.closest('#links-nav > summary') && area!=='links') {
      e.preventDefault();
      if(area==='tasks'&&guarded) post({command:'leave',destination:'links'}); else choose('links');
    }
    if(e.target.closest('#tasks-nav > summary') && area!=='tasks') {
      e.preventDefault(); choose('tasks',editorDraft?'editor':view);
    }
  },true);
  links.addEventListener('toggle',()=> $('sections-button').setAttribute('aria-expanded',String(links.open)));
  document.addEventListener('relief-catalog-route',e=>{
    if(area==='links')writeRoute(['links',...e.detail.parts]);
    else if(e.detail.menu||location.hash.includes('/appearance/'))writeRoute([...baseRoute(),...(e.detail.menu?['appearance',e.detail.menu]:[])]);
  });
  document.addEventListener('relief-knowledge-route',e=>{if(area==='knowledge')writeRoute(['notes',...e.detail]);});
  $('backup-help').addEventListener('close',()=>{if(area==='backup')writeRoute(['backup']);});
  $('backup-help-open').addEventListener('click',()=>writeRoute(['backup','help']));
  window.addEventListener('popstate',restoreRoute);
  window.addEventListener('hashchange',restoreRoute);
  const observer=new MutationObserver(sync);
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  observer.observe(document.body,{attributes:true,attributeFilter:['data-relief','data-relief-glass','data-marks','style']});

  $('task-mode-status').textContent=demo?'Деморежим':'Рабочие данные';
  if(!demo) {
    if(window.RELIEF_NOTES_FILE!=null) ReliefKnowledge.open();
    loadFrame();
  }
  document.addEventListener('DOMContentLoaded',()=>{
    if(demo&&!initialHash){applyingRoute=true;choose('tasks','board');applyingRoute=false;}
    else restoreRoute();
  },{once:true});
})();
