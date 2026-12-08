/* Catalog settings share the task snapshot and preserve existing card references. */
(() => {
  'use strict';
  const M=TaskModel,{esc}=TaskViews;
  const sections={
    people:['Люди','Добавление, редактирование и удаление сотрудников. Поручения и задачи сотрудника остаются в разделе «Люди и поручения».','◎'],
    types:['Типы задач','Управляйте вариантами в редакторе. Скрытый тип остаётся на уже заполненных карточках.','◇'],
    priorities:['Приоритеты','Добавляйте свои варианты. «Обычный» остаётся приоритетом новых задач; «Высокий» выделяет срочные карточки.','↑'],
    channels:['Каналы задач','Источник виден на Канбане и доступен в фильтре «Источник». Для задач из памяток канал заполняется автоматически.','↳'],
    projects:['Проекты','Подсказки из справочника дополняют названия из существующих задач. Ручной ввод остаётся доступен.','▦'],
    topics:['Темы памяток','Подсказки для памяток. Свои темы можно вводить вручную; изменения здесь не переписывают существующие памятки.','▤']
  };
  const lists={types:['taskTypes','hiddenTaskTypes',M.types,'type',M.typeChoices,500],priorities:['taskPriorities','hiddenTaskPriorities',M.priorities,'priority',M.priorityChoices,100]};
  const textFields={projects:'projects',topics:'noteTopics'};
  const textRows=(state,section)=>state[textFields[section]]??(section==='topics'?['Герои продаж']:[]);
  const attributes=(section)=>lists[section]?lists[section][4]:null;
  const choices=(state,section,current)=>attributes(section)(state).filter(([id])=>id===current||!state[lists[section][1]]?.includes(id));
  function entries(state,section){
    if(lists[section]){
      const [,hidden,fixed,taskKey,all]=lists[section];
      const used=new Set(state.tasks.map(t=>t[taskKey]));
      return all(state).map(([id,name])=>({id,name,fixed:Object.hasOwn(fixed,id),hidden:state[hidden]?.includes(id),used:used.has(id)}));
    }
    return textRows(state,section).map(name=>({id:name,name}));
  }
  function change(state,section,command,id,text=''){
    const name=M.cleanName(text), max=section==='topics'?80:150;
    const rows=entries(state,section), row=rows.find(x=>x.id===id);
    if(command==='add'||command==='rename'){
      if(!name||name.length>max)return `Введите название до ${max} символов.`;
      if(rows.some(x=>x.id!==id&&M.nameKey(x.name)===M.nameKey(name)))return 'Такое название уже есть.';
    }else if(!row)return 'Запись не найдена.';
    if(lists[section]){
      const [key,hidden]=lists[section], variants=state[key]||=[];
      if(command==='add'){
        if(variants.length>=lists[section][5])return 'Достигнут лимит справочника.';
        variants.push({id:M.uid(),name});
      }else if(command==='toggle'&&id!=='normal'){
        state[hidden]=row.hidden?state[hidden].filter(x=>x!==id):[...(state[hidden]||[]),id];
      }else if(command==='rename'&&row&&!row.fixed)variants.find(x=>x.id===id).name=name;
      else if(command==='delete'&&!row.fixed&&!row.used){
        state[key]=variants.filter(x=>x.id!==id);
        if(state[hidden])state[hidden]=state[hidden].filter(x=>x!==id);
      }else return 'Вариант используется или является встроенным. Его можно скрыть из выбора.';
    }else{
      const field=textFields[section], names=textRows(state,section);
      if(command==='add'&&names.length>=(section==='topics'?500:5000))return 'Достигнут лимит справочника.';
      state[field]=command==='add'?[...names,name]:command==='rename'?names.map(x=>x===id?name:x):names.filter(x=>x!==id);
    }
    return '';
  }
  function nameForm(section,entry){
    const id=entry?.id??'', name=entry?.name??'';
    return `<form data-settings-name data-entry="${esc(id)}"><label>${entry?'Название':'Новое название'}<input name="name" maxlength="${section==='topics'?80:150}" value="${esc(name)}" required></label><button type="submit" class="primary">${entry?'Сохранить':'Добавить'}</button>${entry?'<button type="button" data-settings-cancel>Отмена</button>':''}</form>`;
  }
  const button=(op,id,label,visible=label)=>`<button type="button" data-settings-op="${op}" data-entry="${esc(id)}" aria-label="${esc(label)}">${esc(visible)}</button>`;
  function render(state,section,editing){
    const [title,help]=sections[section];
    const people=state.contacts.map(p=>`<li><div><strong>${esc(p.name)}</strong>${p.position||p.team?`<small>${esc(p.position||p.team)}</small>`:''}</div><div class="task-settings-actions"><button type="button" data-contact-edit="${esc(p.id)}" aria-label="Изменить: ${esc(p.name)}">Изменить</button><button type="button" data-contact-delete="${esc(p.id)}" aria-label="Удалить: ${esc(p.name)}">Удалить</button></div></li>`).join('');
    const rows=section==='channels'?Object.values(M.channels).map(label=>`<li><strong>${esc(label)}</strong></li>`).join(''):section==='people'?people:entries(state,section).map(entry=>{
      const {id,name,fixed,hidden,used}=entry;
      if(id===editing)return `<li>${nameForm(section,entry)}</li>`;
      const canHide=lists[section]&&!(section==='priorities'&&id==='normal');
      return `<li><div><strong>${esc(name)}</strong>${hidden?'<small>Скрыт из выбора</small>':used?'<small>Используется в задачах</small>':''}</div><div class="task-settings-actions">${!fixed?button('rename',id,`Переименовать: ${name}`,'Изменить'):''}${canHide?button('toggle',id,`${hidden?'Показать':'Скрыть'}: ${name}`,hidden?'Показать':'Скрыть'):''}${!fixed&&!used?button('delete',id,`Удалить: ${name}`,'Удалить'):''}</div></li>`;
    }).join('');
    return `<section class="task-settings" aria-label="Настройки задач"><nav aria-label="Разделы настроек">${Object.entries(sections).map(([id,[label,,icon]])=>`<button type="button" data-settings-section="${id}" aria-pressed="${id===section}"><span aria-hidden="true">${icon}</span> ${label}</button>`).join('')}</nav><div class="panel task-settings-panel"><h2>${title}</h2><p>${help}</p>${section==='people'?'<button class="primary" type="button" data-action="add-contact">Добавить сотрудника</button>':section==='channels'?'':nameForm(section)}<ul>${rows||'<li>Список пока пуст.</li>'}</ul></div></section>`;
  }
  window.TaskSettings={sections,change,choices,render};
})();
