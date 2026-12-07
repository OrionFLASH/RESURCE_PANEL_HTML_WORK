/* Relief adapter: bounded diagnostics without task text, field values or URLs. */
(function(){
  'use strict';
  const child=window!==parent, channel='relief-pencil-v1', limit=100, events=[];
  const labels={board:'Канбан',calendar:'Календарь',map:'Карта зависимостей',people:'Люди и поручения',statistics:'Статистика',editor:'Создание и редактирование задач'};
  const dialogs={editor:'Карточка задачи',utility:'Диалог задач',menu:'Меню «Рельефа»',modal:'Окно каталога',drawer:'Панель каталога','admin-settings':'Настройки','filter-panel':'Фильтры'};
  const taskDialog=()=>document.getElementById('editor-title')?.textContent==='Новая задача'?'new-task':'editor';
  const time=()=>new Date().toISOString();
  const session={id:globalThis.crypto?.randomUUID?.()||String(Date.now()),startedAt:time()};
  const shortcut=e=>e.altKey&&e.shiftKey&&e.code==='KeyB'&&!e.ctrlKey&&!e.metaKey;
  const activeWindow=()=>{
    const visible=el=>el.getClientRects().length&&getComputedStyle(el).visibility==='visible';
    const id=[...document.querySelectorAll('dialog[open]:not([data-bug-ui] dialog), [role="dialog"], #filter-panel:popover-open')].filter(visible).at(-1)?.id||(child&&document.body.dataset.view==='editor'?'editor':'');
    return child&&id==='editor'?taskDialog():id||'';
  };
  const view=()=>document.querySelector('[data-task-view][aria-pressed=true]')?.dataset.taskView;
  const send=m=>parent.postMessage({channel,...m},'*');
  const launch=()=>window.dispatchEvent(new Event('relief-bug-report-request'));
  const frame=()=>document.getElementById('tasks-pane');
  let seq=0, remoteWindow='', openingWindow='';
  function append(kind,area,extras={}){
    events.push({seq:++seq,at:time(),kind,area,...extras});
    if(events.length>limit) events.shift();
  }
  for(const kind of ['click','change']) document.addEventListener(kind,e=>{
    const target=e.target.closest?.('a,button,summary,select,input,textarea');
    if(!target||target.closest('[data-bug-ui]')||target.matches('[type=password]'))return;
    const tag=target.localName;
    if(child) send({kind,tag});else append(kind,'shell',{tag});
  },true);
  for(const kind of ['error','unhandledrejection']) window.addEventListener(kind,()=>{
    if(child)send({kind:'error'});else append('error','shell');
  });
  if(child){
    function request(){send({kind:'open',dialog:activeWindow()});}
    document.addEventListener('keydown',e=>{if(shortcut(e)){e.preventDefault();request();}},true);
    const refresh=()=>send({kind:'state',dialog:activeWindow()});
    new MutationObserver(refresh).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
    for(const dialog of document.querySelectorAll('dialog,#editor')){
      const button=document.createElement('button');
      button.type='button';button.className='bug-modal-pencil';button.dataset.bugUi='true';
      button.setAttribute('aria-label','Добавить замечание для ИИ');button.title='Карандаш: добавить замечание (Alt+Shift+B)';
      button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg>';
      button.addEventListener('click',request);
      const head=dialog.querySelector('.modal-head,.editor-actions');
      head?.insertBefore(button,head.querySelector('button'));
    }
    return;
  }
  window.addEventListener('message',e=>{
    const msg=e.data;
    if(!frame()||e.source!==frame().contentWindow||msg?.channel!==channel)return;
    const dialog=['editor','utility','new-task'].includes(msg.dialog)?msg.dialog:'';
    if(msg.kind==='state')remoteWindow=dialog;
    if(msg.kind==='open'&&!frame().hidden){openingWindow=dialog;try{launch();}finally{openingWindow='';}}
    if(['click','change','error'].includes(msg.kind)) append(msg.kind,'tasks',/^(a|button|summary|select|input|textarea)$/.test(msg.tag)?{tag:msg.tag}:{});
  });
  function snapshot(){
    const tasks=document.body.dataset.area==='tasks', route=tasks?view()||'board':'links';
    const dialog=activeWindow()||(tasks?(openingWindow||remoteWindow):'');
    return {schemaVersion:1,application:{name:'Маршруты · Рельеф',entryPoint:'index.html'},session:{...session},capturedAt:time(),
      page:{url:'index.html',route,title:labels[route]||'Ссылки'},
      window:dialog?{id:dialog,title:dialog==='new-task'?'Новая задача':dialogs[dialog]||'Диалог «Рельефа»'}:null,
      environment:{userAgent:navigator.userAgent,viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},theme:document.documentElement.dataset.theme,palette:document.body.dataset.relief,demo:new URLSearchParams(location.search).get('mode')==='demo'||location.hash.startsWith('#demo')},
      history:{limit,truncated:seq>events.length,events:events.slice()},coverage:{actions:'Тип действия и тег элемента; без содержимого полей, карточек и URL.'}};
  }
  window.ReliefBugContext={snapshot};
})();
