/* Compact Kanban overview. Filter state is UI-only, never part of a task snapshot. */
(function () {
  'use strict';
  const {stages,channels,DAY,day,assignments,senders}=TaskModel;
  const {esc}=TaskViews;
  const priorities={high:'Высокий',normal:'Обычный',low:'Низкий'};
  const quickOptions=[['due','late','Просрочено'],['due','next',''],['priority','high','Высокий'],['due','today','Сегодня'],['files','yes','С вложениями'],['triage','new','Неразобранные']];
  const triageHelp='Входящие задачи без категории, срока, плана, участников и записей о работе. Можно добавить быстрым вводом.';

  const pairs=Object.entries;
  const unset=['','Не указан'];
  const initial=()=>({values:{},next:7,age:14});
  const activeCount=f=>Object.values(f.values).reduce((sum,values)=>sum+values.length,0);
  const compare=(a,b)=>a.localeCompare(b,'ru');
  const sortOptions={manual:'Как на доске',due:'По сроку',new:'По созданию: новые',old:'По созданию: старые',title:'По названию'};
  const orders={due:(a,b)=>(TaskModel.taskDue(a)||'9999').localeCompare(TaskModel.taskDue(b)||'9999'),new:(a,b)=>b.created-a.created,old:(a,b)=>a.created-b.created,title:(a,b)=>compare(a.title,b.title)};
  function untriaged(t) {
    return t.stage==='inbox'&&t.priority==='normal'&&!t.startDate&&!TaskModel.work.items(t).some(s=>s.plan!==undefined||Boolean(s.description))&&!senders(t).length&&!assignments(t).length&&!t.files.length
      &&!['type','project','due','follow','depends','done','next','expect','notes'].some(key=>t[key]?.trim())
      &&!t.events.some(event=>event.kind==='move');
  }
  function catalog(tasks,people,today,f,types,projects) {
    const edge=day(Date.parse(today)+f.next*DAY), oldest=day(Date.parse(today)-(f.age-1)*DAY);
    const created=t=>{const date=new Date(t.created);return day(t.created-date.getTimezoneOffset()*60000);};
    const project=[...new Set([...projects,...tasks.map(t=>t.project)])].filter(Boolean).sort(compare).map(p=>[p,p]);
    const owner=[...people].sort((a,b)=>compare(a.name,b.name)).map(p=>[p.id,p.name]);
    return [
      ['type','◇','Тип задачи',[...types,unset],t=>[t.type||'']],
      ['project','▦','Проект',[...project,['','Без проекта']],t=>[t.project]],
      ['due','◷','Срок выполнения',[['late','Просрочено'],['today','Сегодня'],['next',`Следующие ${f.next} дн.`],['none','Без срока']],t=>{const due=TaskModel.taskDue(t);return [!due?'none':['done','cancelled'].includes(t.stage)?'':due<today?'late':due===today?'today':due<=edge?'next':''];}],
      ['age','≡','Создано',[['recent',`За ${f.age} дн.`],['older',`Раньше этого периода`]],t=>[created(t)>=oldest?'recent':'older']],
      ['priority','↑','Приоритет',pairs(priorities),t=>[t.priority]],
      ['source','↳','Источник',pairs(channels),t=>[t.source]],
      ['person','◎','Ответственный',[...owner,['','Не назначен']],t=>{const ids=assignments(t).filter(a=>a.kind==='sent'&&a.status==='open').map(a=>a.person);return ids.length?ids:[''];}],
      ['plan','▤','Даты начала',[['timed','Запланированы этапы'],['date','Назначена дата начала задачи'],['none','Без даты начала']],t=>{
        const planned=TaskModel.work.items(t).some(s=>s.status!=='cancelled'&&s.plan!==undefined);
        return [...(planned?['timed']:[]),...(t.startDate?['date']:[]),...(!planned&&!t.startDate?['none']:[])];
      }],
      ['files','▣','Вложения',[['yes','Есть вложения'],['no','Нет вложений']],t=>[t.files.length?'yes':'no']],
      ['stage','▥','Стадия',pairs(stages),t=>TaskModel.work.lanes(t,today)],
      ['triage',null,'Разбор',[['new','Неразобранные']],t=>untriaged(t)?['new']:[]]
    ];
  }
  function select(tasks,groups,f) {
    return tasks.filter(t=>groups.every(([key,,,,read])=>!f.values[key]?.length||read(t).some(value=>f.values[key].includes(value))));
  }
  function tally(tasks,read) {
    const counts=new Map();
    for(const task of tasks) for(const value of new Set(read(task))) counts.set(value,(counts.get(value)||0)+1);
    return counts;
  }
  function mount({panel,trigger,chips,getData,render,onToggle}) {
    let applied=initial(), draft=null, expanded='';
    const criteria=panel.querySelector('.facet-scroll');
    const quick=panel.querySelector('.facet-quick');
    quick.innerHTML=quickOptions.map(([key,value])=>`<label><span></span><b aria-hidden="true"></b><input type="checkbox" role="switch" data-facet-value="${value}" data-key="${key}"></label>`).join('');
    const current=()=>draft||applied;
    const allGroups=f=>{const {all,people,today,types,projects}=getData();return catalog(all,people,today,f,types,projects);};
    function update(base,rows) {
      const f=current(), groups=allGroups(f), {all}=getData();
      trigger.querySelector('b').textContent=activeCount(f)||'';
      chips.innerHTML=groups.flatMap(([key,,title,options])=>(f.values[key]||[]).map(value=>{
        const label=options.find(([id])=>id===value)?.[1]??value;
        return `<button type="button" data-facet-remove="${key}" data-value="${esc(value)}" aria-label="Снять фильтр: ${esc(title)} — ${esc(label)}">${esc(label)} <span aria-hidden="true">×</span></button>`;
      })).join('');
      chips.hidden=!activeCount(f);
      if(!draft) return;
      const focus=document.activeElement;
      const field=focus?.dataset.facetRange, selection=focus?.dataset.facetValue;
      const scroll=criteria.scrollTop;
      const {today}=getData();
      const counts=pairs(stages).map(([id,label])=>[id,label,rows.filter(t=>TaskModel.work.lanes(t,today).includes(id)).length]);
      const max=Math.max(1,...counts.map(row=>row[2]));
      panel.querySelector('.facet-distribution').innerHTML=counts.map(([id,label,n])=>`<div class="${id}"><span>${label}</span><meter min="0" max="${max}" value="${n}" aria-label="${label}: ${n}"></meter><b>${n}</b></div>`).join('');
      panel.querySelector('.facet-total').textContent=`${rows.length} из ${all.length}`;
      const optionStates=new Map();
      for(const [key,,,,read] of groups) {
        if(key!==expanded&&!quickOptions.some(option=>option[0]===key)) continue;
        const current=tally(rows,read);
        // Ignore this group's own picks only to decide whether OR can add matches.
        const available=f.values[key]?.length?tally(select(base,groups.filter(g=>g[0]!==key),f),read):current;
        optionStates.set(key,value=>({n:current.get(value)||0,disabled:!f.values[key]?.includes(value)&&!available.has(value)}));
      }
      for(const [i,[key,value,name]] of quickOptions.entries()) {
        const label=name||`На ${f.next} дн.`, el=quick.children[i], input=el.querySelector('input');
        const {n,disabled}=optionStates.get(key)(value);
        el.querySelector('span').textContent=label; el.querySelector('b').textContent=n;
        el.toggleAttribute('data-zero',n===0);
        input.setAttribute('aria-label',label); input.setAttribute('aria-description',`Совпадений в текущей выборке: ${n}`);
        if(key==='triage') {
          el.title=triageHelp;
          input.setAttribute('aria-description',`Совпадений в текущей выборке: ${n}. ${triageHelp}`);
        }
        input.checked=Boolean(f.values[key]?.includes(value)); input.disabled=disabled;
      }
      criteria.innerHTML=groups.filter(([,glyph])=>glyph!==null).map(([key,glyph,title,options,read])=>{
        const selected=f.values[key]||[], open=expanded===key;
        const choices=[...options,...selected.filter(v=>!options.some(([id])=>id===v)).map(v=>[v,v])];
        const values=new Set(choices.map(([value])=>value));
        const uniqueTotal=new Set(rows.filter(task=>read(task).some(value=>values.has(value))).map(task=>task.id)).size;
        const range=key==='due'?'next':key==='age'?'age':null;
        return `<section class="facet-group${open?' expanded':''}"><button type="button" data-facet-open="${key}" aria-label="${title}" aria-description="Уникальных задач: ${uniqueTotal}. Выбрано условий: ${selected.length}" aria-expanded="${open}" aria-controls="board-facet-${key}"><span aria-hidden="true">${glyph}</span><strong>${title}</strong><b data-facet-total${uniqueTotal?'':' data-zero'}${selected.length?' data-active':''} title="Уникальных задач: ${uniqueTotal}">${uniqueTotal}</b><span aria-hidden="true">${open?'⌄':'›'}</span></button><div id="board-facet-${key}"${open?'':' hidden'}>${open?`<div class="facet-choices">${choices.map(([value,label])=>{
          const {n,disabled}=optionStates.get(key)(value), checked=selected.includes(value);
          return `<label${n?'':' data-zero'}><span>${esc(label)}</span><b aria-hidden="true">${n}</b><input type="checkbox" role="switch" aria-label="${esc(label)}" aria-description="Совпадений в текущей выборке: ${n}" data-facet-value="${esc(value)}" data-key="${key}"${checked?' checked':''}${disabled?' disabled':''}></label>`;
        }).join('')}</div>${range?`<label class="facet-range">${range==='next'?'Горизонт, дней':'Период, дней'} <input type="number" min="1" max="365" value="${f[range]}" data-facet-range="${range}"></label>`:''}`:''}</div></section>`;
      }).join('');
      criteria.scrollTop=scroll;
      if(field) criteria.querySelector(`[data-facet-range="${field}"]`)?.focus({preventScroll:true});
      else if(selection!==undefined&&!quick.contains(focus)) [...criteria.querySelectorAll('[data-facet-value]')].find(x=>x.dataset.key===focus.dataset.key&&x.dataset.facetValue===selection)?.focus({preventScroll:true});
    }
    function toggle(key,value,f=current()) {
      const values=f.values[key]||[];
      f.values[key]=values.includes(value)?values.filter(v=>v!==value):[...values,value];
      render();
    }
    function close(save=false,{refresh=true,focus=true}={}) {
      if(!draft) return;
      if(save) applied=draft;
      draft=null; expanded=''; panel.close(); trigger.setAttribute('aria-expanded','false');
      onToggle(false);
      if(refresh) render();
      if(focus) trigger.focus({preventScroll:true});
    }
    function open() {
      if(draft) {close();return;}
      draft=structuredClone(applied); expanded=''; panel.show(); trigger.setAttribute('aria-expanded','true');
      onToggle(true);
      render(); panel.querySelector('h2').focus({preventScroll:true});
    }
    trigger.addEventListener('click',open);
    panel.addEventListener('cancel',e=>{e.preventDefault();close();});
    panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}});
    panel.addEventListener('click',e=>{
      const button=e.target.closest('button'); if(!button) return;
      const {facetOpen,facetAction}=button.dataset;
      if(facetOpen) {
        expanded=expanded===facetOpen?'':facetOpen; render();
        const header=criteria.querySelector(`[data-facet-open="${facetOpen}"]`);
        header.focus({preventScroll:true});
        if(header.getBoundingClientRect().bottom>criteria.getBoundingClientRect().bottom) header.scrollIntoView({block:'nearest'});
      } else if(facetAction==='apply') close(true);
      else if(facetAction==='close') close();
      else if(facetAction==='reset') {draft=initial();expanded='';render();}
    });
    panel.addEventListener('change',e=>{
      const {facetValue,key,facetRange}=e.target.dataset;
      if(facetValue!==undefined) toggle(key,facetValue);
      if(facetRange) {draft[facetRange]=Math.max(1,Math.min(365,Math.round(e.target.valueAsNumber||draft[facetRange])));render();}
    });
    chips.addEventListener('click',e=>{
      const button=e.target.closest('[data-facet-remove]'); if(!button) return;
      toggle(button.dataset.facetRemove,button.dataset.value); (chips.querySelector('button')||trigger).focus({preventScroll:true});
    });
    return {open,close,update,showsCancelled:()=>current().values.stage?.includes('cancelled'),filter:base=>select(base,allGroups(current()),current()),reset:()=>{applied=initial();if(draft) draft=initial();}};
  }
  window.WorkspaceBoardFilters={mount,sortOptions,orders};
})();
