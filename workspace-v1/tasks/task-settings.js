/* Catalog settings share the task snapshot and preserve existing card references. */
(() => {
  'use strict';
  const M=TaskModel,{esc}=TaskViews;
  const sections={
    people:['Люди','Добавление, редактирование и удаление сотрудников. Поручения и задачи сотрудника остаются в разделе «Люди и поручения».','◎'],
    types:['Типы задач','Новое название сразу видно в существующих задачах. Встроенный тип можно скрыть из выбора, но не удалить.','◇'],
    priorities:['Приоритеты','Свои названия не меняют правила срочности и приоритет новых задач.','↑'],
    channels:['Каналы задач','Название, значок и цвет видны на существующих карточках. Если удалить автоматический канал, новые задачи из него будут получать канал по умолчанию.','↳'],
    projects:['Проекты','Справочник включает проекты из существующих задач, в том числе архивных. Ручной ввод остаётся доступен.','▦'],
    topics:['Темы памяток','Справочник включает темы существующих памяток. Переименование обновляет эти памятки.','▤']
  };
  const lists={types:['taskTypes','hiddenTaskTypes',M.types,'type',M.typeChoices,500,'taskTypeNames'],priorities:['taskPriorities','hiddenTaskPriorities',M.priorities,'priority',M.priorityChoices,100,'taskPriorityNames']};
  const textFields={projects:'projects',topics:'noteTopics'};
  const textRows=(state,section)=>state[textFields[section]]??(section==='topics'?['Герои продаж']:[]);
  const choices=(state,section,current)=>lists[section][4](state).filter(([id])=>id===current||!state[lists[section][1]]?.includes(id));
  function entries(state,section,topics){
    if(lists[section]||section==='channels'){
      const [,hidden,fixed,taskKey,all]=lists[section]??[null,null,{manual:true},'source'];
      const used=new Set(state.tasks.map(t=>t[taskKey]));
      if(section==='types')for(const task of state.tasks)for(const stage of M.work.items(task))if(stage.type)used.add(stage.type);
      const items=all?all(state).map(([id,name])=>({id,name})):M.channelEntries(state);
      return items.map(row=>({...row,fixed:Object.hasOwn(fixed,row.id),hidden:hidden&&state[hidden]?.includes(row.id),used:used.has(row.id)}));
    }
    const names=new Map(textRows(state,section).map(name=>[M.nameKey(name),{id:name,name}]));
    const used=section==='projects'?state.tasks.map(t=>t.project):topics??[];
    for(const text of used){
      const name=M.cleanName(text);if(!name)continue;
      const key=M.nameKey(name), row=names.get(key);
      if(row)row.used=true;else names.set(key,{id:name,name,used:true});
    }
    return [...names.values()];
  }
  function change(state,section,command,id,text='',look={},topics){
    const name=M.cleanName(text), max=section==='topics'?80:150;
    const rowList=entries(state,section,topics), row=rowList.find(x=>x.id===id);
    if(!['add','rename','delete','toggle'].includes(command)||command!=='add'&&!row)return 'Запись не найдена.';
    if(command==='delete'&&(row.used||row.fixed||section==='topics'&&!topics))return 'Запись используется или необходима для работы. Удаление недоступно.';
    if(command==='add'||command==='rename'){
      if(!name||name.length>max)return `Введите название до ${max} символов.`;
      if(rowList.some(x=>x.id!==id&&M.nameKey(x.name)===M.nameKey(name)))return 'Такое название уже есть.';
    }
    if(section==='channels'){
      const rows=M.channelEntries(state);
      const style={icon:look.icon?.trim()||'·',color:look.color?.trim()||''};
      if(command==='toggle'||!M.validChannelLook(style))return 'Введите значок длиной до 16 символов и цвет в формате #RRGGBB либо оставьте цвет пустым.';
      if(command==='add'&&rows.length>=100)return 'Достигнут лимит справочника.';
      state.taskChannels=command==='add'?[...rows,{id:M.uid(),name,...style}]:command==='delete'?rows.filter(x=>x.id!==id):rows.map(x=>x.id===id?{id,name,...style}:x);
    }else if(lists[section]){
      const [key,hidden,,,,limit,overrides]=lists[section], variants=state[key]||[];
      if(command==='add'){
        if(variants.length>=limit)return 'Достигнут лимит справочника.';
        state[key]=[...variants,{id:M.uid(),name}];
      }else if(command==='toggle'&&id!=='normal'){
        state[hidden]=row.hidden?state[hidden].filter(x=>x!==id):[...(state[hidden]||[]),id];
      }else if(command==='rename'){
        if(row.fixed)state[overrides]={...state[overrides],[id]:name};
        else state[key]=variants.map(x=>x.id===id?{id,name}:x);
      }else if(command==='delete'){
        state[key]=variants.filter(x=>x.id!==id);
        if(state[hidden])state[hidden]=state[hidden].filter(x=>x!==id);
      }else return 'Этот вариант нельзя скрыть.';
    }else{
      if(command==='toggle')return 'Этот вариант нельзя скрыть.';
      const field=textFields[section], names=textRows(state,section);
      const key=row&&M.nameKey(row.name), matches=x=>M.nameKey(x)===key;
      const listed=names.some(matches);
      const append=command==='add'||command==='rename'&&!listed;
      if(append&&names.length>=(section==='topics'?500:5000))return 'Достигнут лимит справочника.';
      state[field]=append?[...names,name]:command==='rename'?names.map(x=>matches(x)?name:x):names.filter(x=>!matches(x));
    }
    return '';
  }
  async function renameReferences(rows,field,from,to,progress=()=>{},pause=()=>new Promise(resolve=>setTimeout(resolve,0))){
    const key=M.nameKey(from), matches=[];
    for(let i=0;i<rows.length;i++)if(rows[i][field]!==to&&M.nameKey(rows[i][field])===key)matches.push(i);
    if(!matches.length)return {rows,count:0};
    const next=rows.slice(), total=matches.length, now=Date.now();
    for(let i=0;i<total;i++){
      if(total>=200&&i%200===0){progress(i,total);await pause();}
      const index=matches[i], row=rows[index];
      next[index]=field==='topic'?{...row,topic:to,updated:Math.max(now,row.updated+1)}:{...row,[field]:to};
    }
    return {rows:next,count:total};
  }
  function nameForm(section,entry){
    const id=entry?.id??'', name=entry?.name??'';
    const appearance=section==='channels'?`<label class="channel-appearance">Значок<input name="icon" maxlength="16" value="${esc(entry?.icon??'·')}" required></label><label class="channel-appearance">Цвет (необязательно)<input name="color" maxlength="7" pattern="#[0-9A-Fa-f]{6}" placeholder="#3979C7" value="${esc(entry?.color)}"></label>`:'';
    return `<form data-settings-name data-entry="${esc(id)}"><label>${entry?'Название':'Новое название'}<input name="name" maxlength="${section==='topics'?80:150}" value="${esc(name)}" required></label>${appearance}<button type="submit" class="primary">${entry?'Сохранить':'Добавить'}</button>${entry?'<button type="button" data-settings-cancel>Отмена</button>':''}</form>`;
  }
  const button=(op,id,label,visible=label)=>`<button type="button" data-settings-op="${op}" data-entry="${esc(id)}" aria-label="${esc(label)}">${esc(visible)}</button>`;
  function render(state,section,editing,topics){
    const [title,help]=sections[section];
    const people=state.contacts.map(p=>`<li><div><strong>${esc(p.name)}</strong>${p.position||p.team?`<small>${esc(p.position||p.team)}</small>`:''}</div><div class="task-settings-actions"><button type="button" data-contact-edit="${esc(p.id)}" aria-label="Изменить: ${esc(p.name)}">Изменить</button><button type="button" data-contact-delete="${esc(p.id)}" aria-label="Удалить: ${esc(p.name)}">Удалить</button></div></li>`).join('');
    const rows=section==='people'?people:entries(state,section,topics).map(entry=>{
      const {id,name,fixed,hidden,used}=entry;
      if(id===editing)return `<li>${nameForm(section,entry)}</li>`;
      const canHide=lists[section]&&!(section==='priorities'&&id==='normal');
      const preview=section==='channels'?TaskViews.source({source:id},{channelMap:{[id]:entry}}):esc(name);
      return `<li><div><strong>${preview}</strong>${used?`<small>${section==='topics'?'Используется в памятках':'Используется в задачах'}</small>`:''}${hidden?'<small>Скрыт из выбора</small>':''}${section==='channels'&&fixed?'<small>Канал по умолчанию</small>':''}</div><div class="task-settings-actions">${button('rename',id,`Переименовать: ${name}`,'Изменить')}${canHide?button('toggle',id,`${hidden?'Показать':'Скрыть'}: ${name}`,hidden?'Показать':'Скрыть'):''}${!fixed&&!used&&(section!=='topics'||topics)?button('delete',id,`Удалить: ${name}`,'Удалить'):''}</div></li>`;
    }).join('');
    return `<section class="task-settings" aria-label="Настройки задач"><nav aria-label="Разделы настроек">${Object.entries(sections).map(([id,[label,,icon]])=>`<button type="button" data-settings-section="${id}" aria-pressed="${id===section}"><span aria-hidden="true">${icon}</span> ${label}</button>`).join('')}</nav><div class="panel task-settings-panel"><h2>${title}</h2><p>${help}</p>${section==='people'?'<button class="primary" type="button" data-action="add-contact">Добавить сотрудника</button>':nameForm(section)}<ul>${rows||'<li>Список пока пуст.</li>'}</ul></div></section>`;
  }
  window.TaskSettings={sections,change,choices,render,renameReferences};
})();
