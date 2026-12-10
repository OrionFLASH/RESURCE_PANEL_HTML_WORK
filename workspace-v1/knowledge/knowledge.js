/* Native content pane; the Relief host owns the sidebar and theme. */
(() => {
  'use strict';
  const S=ReliefKnowledgeStore, params=new URLSearchParams(location.search);
  const demo=params.get('mode')==='demo'||params.get('demo')==='1'||/^#demo(?:$|-)/.test(location.hash);
  const server=!demo&&window.NavigatorStore?.active?window.NavigatorStore:null;
  const pane=document.querySelector('#knowledge-pane'), dialog=document.querySelector('#knowledge-editor');
  const $=id=>document.getElementById(id), form=dialog.querySelector('form');
  const esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
  const match=s=>s.trim().toLocaleLowerCase('ru').replaceAll('ё','е');
  const topicKey=s=>match(s.replace(/\s+/gu,' ').normalize('NFC'));
  const date=new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium'});
  const sample=[
    ['guide','Где проверить результат в «Героях продаж»','Герои продаж','Проверка перед отправкой итоговой сводки.'],
    ['bug','Фильтр сбрасывается при возврате из карточки','Герои продаж','Пример известного бага. После возврата список снова показывает все команды.\n\nОбход: повторно выбрать команду перед выгрузкой.'],
    ['note','Что проверить перед отправкой отчёта','Отчётность','Проверить период, итоговые суммы и пустые строки. Для повторной проверки записать дату и источник выгрузки.'],
    ['link','Справочник по оформлению инструкций','Рабочие правила','Пример записи со ссылкой. Здесь можно сохранить адрес внутреннего ресурса и пояснить, когда он нужен.']
  ];
  let demoTopics, savedTopics, topicsRevision, savedKnowledgeTasks=[];
  function configuredTopics(){
    if(!server)return demoTopics??['Герои продаж'];
    const {revision}=server.status();
    if(revision!==topicsRevision){
      topicsRevision=revision;
      const snapshot=server.get('tasks');
      savedTopics=snapshot?.noteTopics;
      savedKnowledgeTasks=(snapshot?.tasks||[]).filter(t=>t.knowledgeOrigin);
    }
    return Array.isArray(savedTopics)?savedTopics:['Герои продаж'];
  }
  document.addEventListener('relief-note-topics',e=>{demoTopics=e.detail;if(initialized)render();});
  document.addEventListener('relief-demo-topic-rename',e=>{
    if(!demo)return;
    const {from,to}=e.detail;
    const key=topicKey(from);
    if(draft&&topicKey(form.elements.topic.value)===key)form.elements.topic.value=to;
    notes=notes.map(n=>topicKey(n.topic)===key?{...n,topic:to}:n);
    if(initialized)render();
  });
  let notes=[], picked='', kind='', draft=null, pending=0, saving=false, initialized=false, loadOK=true;
  let fileStatus='missing', fileRaw='', recovery=null;
  const search=$('knowledge-search'), topic=$('knowledge-topic'), feedback=$('knowledge-status');
  const find=id=>notes.find(n=>n.id===id);
  const options=Object.entries(S.kinds);
  $('knowledge-kind').innerHTML=options.map(([id,name])=>`<option value="${id}">${name}</option>`).join('');
  if(demo) $('knowledge-mode').textContent='Данные для примера · изменения не сохраняются после обновления';
  function candidates(){
    const query=match(search.value);
    return notes.filter(n=>(!topic.value||n.topic===topic.value)&&match([n.title,n.text,n.topic,...n.links.flatMap(l=>[l.label,l.url]),...n.steps.flatMap(s=>[s.title,s.text]),...n.files.map(f=>f.name)].join(' ')).includes(query));
  }
  let linkedTasks=[], highlightedStep='';
  function taskLinks(rows,missingStep=false){
    if(!rows.length)return '';
    return `<div class="knowledge-task-links"><strong>Связанные задачи · ${rows.length}</strong>${rows.map(t=>`<button class="control" type="button" data-linked-task="${esc(t.id)}">${esc(t.title)}</button>${missingStep&&t.knowledgeOrigin.stepId?`<small>Исходный пункт недоступен${t.knowledgeOrigin.stepTitle?`: ${esc(t.knowledgeOrigin.stepTitle)}`:''}</small>`:''}`).join('')}</div>`;
  }
  function contents(n){
    const related=(server?savedKnowledgeTasks:linkedTasks).filter(t=>t.knowledgeOrigin.noteId===n.id);
    const whole=related.filter(t=>!t.knowledgeOrigin.stepId||!n.steps.some(s=>s.id===t.knowledgeOrigin.stepId));
    const text=n.text?`<p class="knowledge-text">${esc(n.text)}</p>`:'';
    const steps=n.steps.length?`<section><h4>Пункты инструкции</h4><ol class="knowledge-steps">${n.steps.map(s=>`<li data-knowledge-step="${esc(s.id)}"${highlightedStep===s.id?' data-linked-highlight tabindex="-1"':''}>${s.title?`<h5>${esc(s.title)}</h5>`:''}${s.text?`<p class="knowledge-text">${esc(s.text)}</p>`:''}${taskLinks(related.filter(t=>t.knowledgeOrigin.stepId===s.id))}<button class="control" type="button" data-knowledge="create-task" data-step-id="${esc(s.id)}">Создать задачу</button></li>` ).join('')}</ol></section>`:'';
    const links=n.links.length?`<section><h4>Ссылки</h4><ul class="knowledge-links">${n.links.map(l=>`<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label||l.url)}</a></li>`).join('')}</ul></section>`:'';
    const files=n.files.length?`<section><h4>Вложения · ${n.files.length}</h4><div class="knowledge-files">${n.files.map((f,i)=>`<figure>${S.imageTypes.has(f.type)?`<img src="data:${f.type};base64,${f.data}" alt="${esc(f.name)}" loading="lazy">`:''}<figcaption><button class="control" type="button" data-file="${i}">Скачать · ${esc(f.name)}</button></figcaption></figure>`).join('')}</div></section>`:'';
    return text+taskLinks(whole,true)+steps+links+files;
  }
  function render(){
    const configured=configuredTopics();
    const topics=[...new Set([...configured,...notes.map(n=>n.topic).filter(Boolean)])].sort((a,b)=>a.localeCompare(b,'ru'));
    const previous=topic.value;
    topic.innerHTML='<option value="">Все темы</option>'+topics.map(t=>`<option>${esc(t)}</option>`).join('');
    topic.value=topics.includes(previous)?previous:'';
    $('knowledge-topics').innerHTML=topics.map(t=>`<option value="${esc(t)}"></option>`).join('');
    const base=candidates(), tabs=[['','Все'],...options];
    const icons={'':'layers',note:'file',guide:'book',bug:'alert',link:'link'};
    for(const [id,label] of tabs){
      let button=[...$('knowledge-types').children].find(b=>b.dataset.kind===id);
      if(!button){
        button=document.createElement('button');button.type='button';button.className='choice';button.dataset.kind=id;
        button.setAttribute('aria-controls','knowledge-pane');
        const glyph=document.createElement('span');glyph.className='choice-icon';glyph.setAttribute('aria-hidden','true');glyph.innerHTML=window.RP.icons.svg(icons[id]);
        const title=document.createElement('span');title.className='choice-name';title.textContent=label;
        const count=document.createElement('span');count.className='count';
        button.append(glyph,title,count);$('knowledge-types').append(button);
      }
      button.querySelector('.count').textContent=String(id?base.filter(n=>n.kind===id).length:base.length);
      button.setAttribute('aria-pressed',String(!pane.hidden&&kind===id));
    }
    const rows=base.filter(n=>!kind||n.kind===kind).sort((a,b)=>b.updated-a.updated||a.title.localeCompare(b.title,'ru'));
    if(!rows.some(n=>n.id===picked))picked=rows[0]?.id||'';
    $('knowledge-list').innerHTML=rows.map(n=>`<button type="button" data-note="${esc(n.id)}" aria-pressed="${n.id===picked}"><strong>${esc(n.title)}</strong><small>${S.kinds[n.kind]}${n.topic?` · ${esc(n.topic)}`:''}</small></button>`).join('')||`<p>${notes.length?'Нет совпадений':'Пока нет записей'}</p>`;
    const n=find(picked), reader=$('knowledge-reader');
    reader.innerHTML=n?`<div class="knowledge-reader-head"><div><small>${S.kinds[n.kind]}${n.topic?` · ${esc(n.topic)}`:''} · ${date.format(n.updated)}</small><h3>${esc(n.title)}</h3></div><div class="backup-actions"><button type="button" class="control" data-knowledge="create-task">Создать задачу</button><button type="button" class="control" data-knowledge="edit">Редактировать</button></div></div>${contents(n)}`:'<p class="knowledge-empty">Здесь откроется выбранная запись. Чтобы сохранить материал, нажмите «Новая запись».</p>';
  }
  const status=text=>{feedback.textContent=text;};
  const serverStatus=()=>status(loadOK?server.label('notes'):'Не удалось прочитать памятки на локальном сервере.');
  if(server)document.addEventListener(server.event,()=>{if(initialized){serverStatus();if(!pane.hidden)render();}});
  function download(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.append(a);a.click();const href=a.href;a.remove();setTimeout(()=>URL.revokeObjectURL(href),3000);}
  function draftFiles(){
    $('knowledge-draft-files').innerHTML=draft.files.map((f,i)=>`<li><span>${esc(f.name)}</span><button class="control" type="button" data-remove-file="${i}" aria-label="Удалить вложение ${esc(f.name)}">×</button></li>`).join('');
    form.querySelector('[type=submit]').disabled=Boolean(pending)||saving;
  }
  const editorStatus=text=>{$('knowledge-editor-status').textContent=text;};
  let draftTouched=false,journalTimer;
  function journalDraft(){
    if(!server)return;
    clearTimeout(journalTimer);
    if(!draft||!draftTouched){server.setDraft('notes',null);return;}
    const value={...draft};
    for(const name of ['kind','title','topic','text'])value[name]=form.elements[name].value;
    server.setDraft('notes',{note:value,pendingFiles:pending});
  }
  function scheduleJournal(){
    if(!server||!draft)return;
    draftTouched=true;clearTimeout(journalTimer);journalTimer=setTimeout(journalDraft,250);
  }
  if(server){
    addEventListener('pagehide',journalDraft);
    addEventListener('beforeunload',e=>{journalDraft();if(server.status().atRisk){e.preventDefault();e.returnValue='';}});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)journalDraft();});
  }
  const blank={steps:()=>({id:S.uid(),title:'',text:''}),links:()=>({label:'',url:''})};
  const entryLimit={steps:S.maxSteps,links:S.maxLinks};
  function drawEntries(key,focusIndex,action){
    const host=$(`knowledge-edit-${key}`), step=key==='steps';
    host.innerHTML=draft[key].map((entry,i)=>{
      const n=i+1, label=step?'пункт':'ссылку';
      const controls=step?`<button class="control" type="button" data-entry-action="up" aria-label="Переместить пункт ${n} вверх"${i?'':' disabled'}>↑</button><button class="control" type="button" data-entry-action="down" aria-label="Переместить пункт ${n} вниз"${n<draft[key].length?'':' disabled'}>↓</button>`:'';
      return `<div class="knowledge-entry" data-entry="${key}" data-index="${i}"><div class="knowledge-entry-head"><strong>${step?'Пункт':'Ссылка'} ${n}</strong><div>${controls}<button class="control" type="button" data-entry-action="remove" aria-label="Удалить ${label} ${n}">×</button></div></div>${step?`<label>Заголовок пункта ${n}<input data-field="title" maxlength="160" value="${esc(entry.title)}"></label><label>Текст пункта ${n}<textarea data-field="text" rows="2" maxlength="100000">\n${esc(entry.text)}</textarea></label>`:`<div class="knowledge-form-pair"><label>Подпись ссылки ${n}<input data-field="label" maxlength="160" value="${esc(entry.label)}"></label><label>${i?'Адрес ссылки '+n:'Ссылка (необязательно)'}<input data-field="url" inputmode="url" maxlength="2048" placeholder="https://…" value="${esc(entry.url)}"></label></div>`}</div>`;
    }).join('');
    const add=form.querySelector(`[data-add-entry="${key}"]`);
    add.disabled=draft[key].length>=entryLimit[key];
    if(focusIndex!==undefined){
      const row=host.children[focusIndex];
      (row?.querySelector(`[data-entry-action="${action}"]:enabled`)||row?.querySelector('input')||add).focus();
    }
  }
  form.addEventListener('input',e=>{
    const row=e.target.closest('[data-entry]'), field=e.target.dataset.field;
    if(draft&&row&&field)draft[row.dataset.entry][Number(row.dataset.index)][field]=e.target.value;
    scheduleJournal();
  });
  form.addEventListener('change',scheduleJournal);
  const reportRoute=(...parts)=>document.dispatchEvent(new CustomEvent('relief-knowledge-route',{detail:parts}));
  function edit(note,updateRoute=true){
    draftTouched=false;
    draft=note?structuredClone(note):{id:S.uid(),kind:kind||'note',title:'',topic:topic.value,text:'',links:[],steps:[],files:[]};
    if(!draft.links.length)draft.links.push(blank.links());
    form.reset();for(const name of ['kind','title','topic','text']) form.elements[name].value=draft[name];
    drawEntries('links');drawEntries('steps');
    $('knowledge-editor-title').textContent=note?'Редактирование памятки':'Новая памятка';
    $('knowledge-delete').hidden=!note;editorStatus('');draftFiles();dialog.showModal();form.elements.title.focus();
    if(updateRoute)reportRoute('edit',...(note?[note.id]:[]));
  }
  async function addFiles(files){
    if(!draft||saving)return;
    const target=draft;pending++;draftFiles();editorStatus('');
    try {
      for(const file of files){
        if(target!==draft)break;
        if(file.size>S.limit||file.name.length>255||file.type.length>100){editorStatus(`Не добавлено: ${file.name}. Лимит — 5 МБ на файл.`);continue;}
        if(target.files.length>=15){editorStatus('Не более 15 файлов на запись.');break;}
        const entry=await S.fileData(file);
        if(target===draft&&target.files.length<15)target.files.push(entry);
      }
    } catch {editorStatus('Не удалось прочитать вложение.');}
    finally {pending--;if(draft){draftFiles();scheduleJournal();}}
  }
  $('knowledge-add-files').addEventListener('change',e=>{addFiles([...e.target.files]);e.target.value='';});
  dialog.addEventListener('paste',e=>{const images=[...(e.clipboardData?.files||[])].filter(f=>S.imageTypes.has(f.type));if(images.length){e.preventDefault();addFiles(images);}});
  const drop=$('knowledge-drop');
  drop.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
  drop.addEventListener('drop',e=>{e.preventDefault();addFiles([...e.dataTransfer.files]);});
  function closeDraft(){draft=null;journalDraft();dialog.close();reportRoute(...(find(picked)?['note',picked]:[]));}
  function cancel(){if(!saving)closeDraft();}
  dialog.addEventListener('cancel',e=>{e.preventDefault();cancel();});
  async function commit(next){
    const raw=S.encode(next);
    if(raw.length>S.backupLimit)throw new Error('Общий объём памяток превышает лимит резервной копии.');
    if(server&&!loadOK)throw Error('Снимок памяток не читается. Восстановите его из резервной копии.');
    if(server&&!server.save('notes',JSON.parse(raw)))throw Error('Памятки не поставлены в очередь сохранения.');
    const ok=server?server.acknowledged('notes'):demo||(!recovery&&await S.save(next));
    notes=next;
    if(server)serverStatus();else status(demo?'Изменено в деморежиме':ok?'Сохранено локально':'Сохранено только до закрытия страницы. Выгрузите JSON.');
    render();
    document.dispatchEvent(new CustomEvent('relief-backup-change',{detail:{dataset:'notes',local:ok}}));
  }
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(saving||pending||!draft)return;
    const n={...draft};for(const name of ['kind','title','topic','text'])n[name]=form.elements[name].value.trim();
    if(!n.title){editorStatus('Введите название.');return;}
    n.links=[];
    for(const [i,l] of draft.links.entries()){
      const label=l.label.trim(), raw=l.url.trim(), url=S.url(raw);
      if(!label&&!raw)continue;
      if(!url||url.length>2048){editorStatus('Укажите ссылку с http:// или https://.');$('knowledge-edit-links').children[i].querySelector('[data-field=url]').focus();return;}
      n.links.push({label,url});
    }
    n.steps=draft.steps.map((s,i)=>({id:S.stepId(s,i),title:s.title.trim(),text:s.text.trim()})).filter(s=>s.title||s.text);
    n.updated=Date.now();saving=true;draftFiles();
    try{picked=n.id;kind='';search.value='';topic.value='';await commit([...notes.filter(item=>item.id!==n.id),n]);closeDraft();}
    catch(error){editorStatus(error.message);}
    finally{saving=false;if(draft)draftFiles();}
  });
  dialog.addEventListener('click',async e=>{
    const b=e.target.closest('button');if(!b||saving||!draft)return;
    if(b.dataset.addEntry){
      const key=b.dataset.addEntry, index=draft[key].length;
      if(index<entryLimit[key]){draft[key].push(blank[key]());drawEntries(key,index);scheduleJournal();}
    }
    if(b.dataset.entryAction){
      const row=b.closest('[data-entry]'), key=row.dataset.entry, list=draft[key], i=Number(row.dataset.index), action=b.dataset.entryAction;
      if(action==='remove'){list.splice(i,1);drawEntries(key,Math.min(i,list.length-1));}
      else {const to=i+(action==='up'?-1:1);if(to>=0&&to<list.length){[list[i],list[to]]=[list[to],list[i]];drawEntries(key,to,action);}}
      scheduleJournal();
    }
    if(b.dataset.knowledge==='cancel')cancel();
    if(b.dataset.removeFile!==undefined){draft.files.splice(Number(b.dataset.removeFile),1);draftFiles();scheduleJournal();}
    if(b.dataset.knowledge==='delete'&&confirm('Удалить эту памятку вместе с вложениями?')){
      saving=true;try{await commit(notes.filter(n=>n.id!==draft.id));closeDraft();}catch(error){editorStatus(error.message);}finally{saving=false;}
    }
  });
  pane.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b||!initialized||saving)return;

    if(b.dataset.note!==undefined){picked=b.dataset.note;highlightedStep='';render();reportRoute('note',picked);[...$('knowledge-list').children].find(el=>el.dataset.note===picked)?.focus({preventScroll:true});}
    if(b.dataset.knowledge==='new')edit();
    if(b.dataset.knowledge==='edit'&&find(picked))edit(find(picked));
    if(b.dataset.knowledge==='create-task'){
      const n=find(picked);if(!n)return;
      const step=n.steps.find(s=>s.id===b.dataset.stepId);
      const steps=(n.steps||[]).map((s,i)=>`${i+1}. ${[s.title,s.text].filter(Boolean).join('\n')}`);
      const links=(n.links||[]).map(l=>[l.label,l.url].filter(Boolean).join(' — '));
      const header=`${S.kinds[n.kind]}: ${n.title}`;
      const context=(step?[header,step.title,step.text]:[header,n.text,steps.join('\n'),links.join('\n')]).filter(Boolean).join('\n\n');
      const origin={noteId:n.id,noteTitle:n.title,...(step?{stepId:step.id,stepTitle:step.title}:{})};
      const title=step?(step.title||step.text.trim().split('\n')[0]):(n.kind==='bug'?'Исправить: ':'')+n.title;
      document.dispatchEvent(new CustomEvent('relief-note-to-task',{detail:{title,context,origin}}));
    }
    if(b.dataset.linkedTask)document.dispatchEvent(new CustomEvent('relief-open-linked-task',{detail:b.dataset.linkedTask}));
    if(b.dataset.knowledge==='reset'){kind='';search.value='';topic.value='';render();}

    if(b.dataset.file!==undefined){const file=find(picked)?.files[Number(b.dataset.file)];if(file)download(new Blob([Uint8Array.from(atob(file.data),c=>c.charCodeAt(0))],{type:'application/octet-stream'}),file.name);}
  });
  search.addEventListener('input',render);topic.addEventListener('change',render);
  let opening;
  const open=()=>opening??=(async()=>{
    if(demo) notes=sample.map(([kind,title,topic,text],i)=>({id:`example-${i}`,kind,title,topic,text,
      links:i===0?[{label:'Пример формы',url:'https://example.com/form'},{label:'Пример выгрузки',url:'https://example.com/report'}]:i===3?[{label:'Пример ссылки',url:'https://example.com/'}]:[],
      steps:i===0?[{id:'demo-period',title:'Выбрать период',text:'Откройте нужный месяц и проверьте даты отчёта.'},{id:'demo-team',title:'Проверить команду',text:'Убедитесь, что выбран фильтр вашей команды.'},{id:'demo-result',title:'Сверить итог',text:'Сравните результат на экране с выгрузкой.'}]:[],updated:Date.now()-i*86400000,files:[]}));
    else if(server){
      try{
        const raw=server.get('notes');
        if(raw!=null)notes=S.decode(JSON.stringify(raw));
      }catch{loadOK=false;}
    }else {
      try {
        if(window.RELIEF_NOTES_FILE===undefined)throw Error('Отсутствует снимок');
        if(window.RELIEF_NOTES_FILE!==null){notes=S.decode(JSON.stringify(window.RELIEF_NOTES_FILE));fileRaw=S.encode(notes);fileStatus='file';}
      }catch{fileStatus='invalid';}
      const loaded=await S.load();loadOK=fileStatus==='file'||loaded.ok;
      if(fileStatus==='file'){
        if(loaded.found&&S.encode(loaded.notes)!==fileRaw)recovery=loaded.notes;
      } else notes=loaded.notes;
    }
    initialized=true;status(recovery?'Загружен notes-data.js · есть резервная версия':fileStatus==='file'?'Загружен notes-data.js':loadOK?'':'Локальная копия недоступна. Можно восстановить её из JSON.');render();
    if(server)serverStatus();
    document.dispatchEvent(new CustomEvent('relief-notes-source',{detail:!!recovery}));
  })();
  window.ReliefKnowledge={open:async()=>{await open();render();},
    async directoryNotes(){
      await open();
      if(!loadOK)throw Error('Не удалось прочитать памятки.');
      return notes;
    },
    applyDirectoryNotes(before,next,save){
      if(!server||!loadOK||draft||pending||saving||before!==notes)throw Error('Памятки изменились или открыт черновик. Сохраните или отмените его и повторите.');
      const raw=S.encode(next);
      if(raw.length>S.backupLimit)throw Error('Общий объём памяток превышает лимит резервной копии.');
      if(!save(JSON.parse(raw)))return false;
      notes=next;render();serverStatus();
      document.dispatchEvent(new CustomEvent('relief-backup-change',{detail:{dataset:'notes',local:false}}));
      return true;
    },
    async restoreRoute([where,id,step,stepId]){
      await open();
      if(pane.hidden||draft)return;
      if(where==='edit'&&(!id||find(id))){edit(find(id),false);return;}
      if(where==='note'&&id){await this.openOrigin({noteId:id,stepId:step==='step'?stepId:''},false);return;}
      picked='';highlightedStep='';search.value='';topic.value='';kind=where==='kind'&&Object.hasOwn(S.kinds,id)?id:'';render();
    },
    relatedTasks(rows){linkedTasks=rows;if(initialized&&!pane.hidden)render();},
    async openOrigin(origin,updateRoute=true){
      await open();
      const n=find(origin.noteId);
      if(!n){feedback.textContent='Исходная памятка удалена или не входит в эту копию.';return;}
      picked=n.id;highlightedStep=origin.stepId||'';kind='';search.value='';topic.value='';render();
      if(updateRoute)reportRoute('note',n.id,...(highlightedStep?['step',highlightedStep]:[]));
      const step=pane.querySelector('[data-linked-highlight]');
      if(step){step.focus({preventScroll:true});step.scrollIntoView({block:'nearest'});}
      else if(origin.stepId)feedback.textContent='Исходный пункт не найден. Открыта памятка целиком.';
    },
    hasDraft:()=>Boolean(draft||pending||saving),
    prepareInstalled:async raw=>{
      await open();
      const next=S.decode(raw), encoded=S.encode(next), saved=recovery;
      return {before:notes,after:next,saved,apply:async()=>{
        if(draft||pending||saving)throw Error('Сначала сохраните или отмените черновик памятки.');
        if(server){if(!server.save('notes',JSON.parse(encoded)))throw Error('Памятки не поставлены в очередь сохранения.');}
        else if((saved!==null||S.encode(notes)!==encoded)&&!await S.save(next))throw Error('Не удалось обновить копию памяток в браузере; памятки не заменены.');
        notes=next;recovery=null;fileRaw=encoded;fileStatus='file';loadOK=true;render();status('Загружен notes-data.js');
        if(server)serverStatus();
        document.dispatchEvent(new CustomEvent('relief-backup-change',{detail:{dataset:'notes',local:server?server.acknowledged('notes'):true}}));
      }};
    },
    source:async()=>{await open();return {file:fileStatus,recovery:recovery!==null,browser:fileStatus!=='file'&&notes.length>0,different:fileRaw?fileRaw!==S.encode(notes):notes.length>0};},
    recovery:async()=>{await open();return recovery===null?null:S.encode(recovery);},
    discardRecovery:async()=>{await open();if(server)return server.acknowledged('notes');recovery=null;await commit(notes);return feedback.textContent==='Сохранено локально';},
    snapshot:async()=>{await open();if(!loadOK)throw Error('Хранилище памяток не удалось прочитать.');return JSON.parse(S.encode(notes));},
    prepareRestore:async(raw,fromBrowser=false)=>{
      await open();
      const restored=S.decode(raw), merged=new Map(notes.map(n=>[n.id,n]));
      for(const n of restored)if(!merged.has(n.id)||merged.get(n.id).updated<n.updated)merged.set(n.id,n);
      const next=fromBrowser?restored:[...merged.values()];
      S.decode(S.encode(next));
      return {count:restored.length,before:notes,after:next,apply:async()=>{if(fromBrowser)recovery=null;await commit(next);loadOK=true;if(server){await server.flush();return server.acknowledged('notes');}return demo||feedback.textContent==='Сохранено локально';}};
    }
  };
})();