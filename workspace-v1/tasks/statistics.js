/* One report composition per workspace view, with shared drill-down wiring. */
(function () {
  'use strict';
  const M=TaskModel, V=TaskViews, {esc,opt,short,weekDays}=V;
  const stageEntries=Object.entries(M.stages);
  const titles={board:'Поток и состояние доски',projects:'Прогресс и риски проектов',calendar:'Нагрузка и ближайшие даты',map:'Блокировки и глубина цепочек',people:'Роли, каналы и открытые ожидания'};
  const select=(key,label,items,selected)=>`<label>${label}<select aria-label="${esc(label)}" data-stat-filter="${key}">${items.map(([id,title])=>opt(String(id),title,String(selected))).join('')}</select></label>`;
  const caption=text=>`<p class="report-caption">${text}</p>`;

  const labels=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
  const round=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:1});

  const controls=html=>`<div class="stat-controls">${html}<button type="button" data-stat-reset>Сбросить настройки отчёта</button></div>`;
  const horizontal=(bars)=>`<div class="stat-horizontal">${bars.join('')}</div>`;
  const heat=(count,max)=>`--fill:${Math.round(count/Math.max(1,max)*60)+15}%`;
  const panel=(key,title,note,html)=>`<section class="stat-panel" data-stat-block="${key}"><header><h3>${title}</h3><small>${note}</small></header>${html}</section>`;
  const group=(items,key)=>{
    const groups=new Map();
    for(const item of items) { const k=key(item); if(!groups.has(k)) groups.set(k,[]); groups.get(k).push(item); }
    return groups;
  };
  const metric=(button,title,items,detail='',tone='')=>button(title,items,items.length,{className:`stat-kpi ${tone}`,html:`<strong>${items.length}</strong><span>${esc(title)}</span>${detail?`<small>${esc(detail)}</small>`:''}`});
  const strip=(...items)=>`<div class="analysis-strip">${items.join('')}</div>`;
  const split=(...items)=>`<div class="analysis-split">${items.join('')}</div>`;
  const bar=(button,title,items,max,tone='')=>button(title,items,items.length,{className:`analysis-bar ${tone}`,html:`<span>${esc(title)}</span><span class="track"><i style="--w:${items.length/Math.max(1,max)*100}%"></i></span><b>${items.length}</b>`});
  const queue=(items,line,ctx)=>V.list(items.slice(0,5),line,ctx);
  const openTask=t=>!['done','cancelled'].includes(t.stage);
  const overdue=(t,today)=>openTask(t)&&TaskModel.taskDue(t)&&TaskModel.taskDue(t)<today;
  function stageTotals(tasks,since,now) {
    const all=[], worked=[], waiting=[];
    let elapsed=0;
    for(const t of tasks) for(const stage of M.work.items(t)) {
      const time=stage.sessions.reduce((sum,{start,end})=>sum+Math.max(0,Math.min(end??now,now)-Math.max(start,since)),0);
      const row={t,stage,elapsed:time};
      all.push(row);
      if(time>0) worked.push(row);
      if(stage.status==='paused'&&stage.request) waiting.push(row);
      elapsed+=time;
    }
    return {count:all.length,all,worked,waiting,elapsed,byStatus:group(all,row=>row.stage.status)};
  }
  const duration=ms=>{
    const seconds=Math.floor(ms/1000);
    return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
  };
  function stageSummary({tasks,since,now,periodLabel,button}) {
    const result=stageTotals(tasks,since,now), statuses=M.work.statuses;
    const cell=(name,rows,value)=>`<td>${button&&rows.length?button(name,[...new Set(rows.map(({t})=>t))],value,{className:'table-number',html:esc(value)}):esc(value)}</td>`;
    const row=(label,items)=>{
      const worked=items.filter(item=>item.elapsed>0), elapsed=items.reduce((sum,item)=>sum+item.elapsed,0);
      return `<tr><th scope="row">${esc(label)}</th>${cell(label,items,items.length)}${cell(`${label} · с фактической работой`,worked,worked.length)}${cell(`${label} · фактическое время`,worked,duration(elapsed))}</tr>`;
    };
    const detail=result.worked.length?`<details><summary>Фактическое время по этапам · ${result.worked.length}</summary><div class="report-scroll" tabindex="0" role="region" aria-label="Фактическое время по этапам"><table class="mini-stat-table"><thead><tr><th scope="col">Задача</th><th scope="col">Этап</th><th scope="col">Текущий статус</th><th scope="col">Факт, ч:мм:сс</th></tr></thead><tbody>${result.worked.sort((a,b)=>b.elapsed-a.elapsed).map(({t,stage,elapsed})=>`<tr><td>${V.open(t)}</td><th scope="row">${esc(stage.title)}</th><td>${esc(statuses[stage.status])}</td><td>${duration(elapsed)}</td></tr>`).join('')}</tbody></table></div></details>`:'';
    return panel('work-stage-stats','Этапы работы',esc(periodLabel),`<div class="report-scroll" tabindex="0" role="region" aria-label="Сводка по этапам работы"><table class="mini-stat-table"><thead><tr><th scope="col">Текущий статус</th><th scope="col">Всего этапов</th><th scope="col">С работой в периоде</th><th scope="col">Факт за период, ч:мм:сс</th></tr></thead><tbody>${Object.entries(statuses).map(([key,label])=>row(label,result.byStatus.get(key)||[])).join('')}${row('Все этапы',result.all)}</tbody></table></div>${caption(`Ждут данные от человека: ${button&&result.waiting.length?button('Этапы с запросом данных',[...new Set(result.waiting.map(({t})=>t))],result.waiting.length,{html:String(result.waiting.length)}):result.waiting.length}. Это часть этапов на паузе, а не дополнительный статус. Статусы показаны на текущий момент. Время и число этапов с работой учитывают только интервалы внутри периода; этап с несколькими интервалами считается один раз.${button?' По нажатию — список уникальных задач.':''}`)}${detail}`);
  }
  function delegationSummary({tasks,today}) {
    let total=0, open=0, late=0;
    for(const t of tasks) for(const a of M.assignments(t)) {
      total++;
      if(a.status==='open') {
        open++;
        if(a.due&&a.due<today) late++;
      }
    }
    const values=[['Всего',total],['Открыто',open],['Выполнено',total-open],['Просрочено',late]];
    return `<section class="panel delegation-stat" aria-labelledby="delegation-stat-title"><h2 id="delegation-stat-title">Делегированные подзадачи</h2><p>Текущий срез по выбранным задачам. Просроченные входят в число открытых.</p><ul>${values.map(([label,n])=>`<li>${label}: <strong>${n}</strong></li>`).join('')}</ul></section>`;
  }
  const report={
    board({tasks,filter,today,now,button,ids}) {
      const period=Number(filter.period || 14), mode=filter.mode || 'flow';
      const end=Date.parse(`${M.day(now)}T00:00Z`), start=end-(period-1)*M.DAY;
      const result=M.stats(tasks,start,now);
      const days=Array.from({length:period},(_,i)=>M.day(start+i*M.DAY));
      const step=period>30?7:1;
      const slices=[];
      for(let i=0;i<days.length;i+=step) slices.push(days.slice(i,i+step));
      const settings=controls(select('period','Период',[[7,'7 дней'],[14,'14 дней'],[30,'30 дней'],[90,'90 дней'],[180,'180 дней'],[365,'365 дней']],period)+select('mode','Вид',[['flow','График поступлений и завершений'],['matrix','Матрица переходов']],mode));
      const rangeDate=d=>new Date(`${d}T12:00Z`).toLocaleDateString('ru-RU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
      const dateRange=`${rangeDate(days[0])} — ${rangeDate(days.at(-1))} · UTC`;
      const started=tasks.filter(t=>t.created>=start&&t.created<=now);
      const reopened=ids(new Set([...result.transitions].filter(([key])=>key.startsWith('done:')).flatMap(([,edge])=>[...edge.ids])));
      const metrics=strip(metric(button,'Поступило за период',started),metric(button,'Завершено за период',ids(result.completed.keys())),metric(button,'Повторно открыто',reopened,'После стадии «Готово»','warn'),`<div class="stat-kpi"><strong>${result.median===null?'—':`${round(result.median)} дн.`}</strong><span>Медиана до завершения</span></div>`);
      const lanes=tasks.map(t=>[t,today?M.work.lanes(t,today):[t.stage]]);
      const occupancy=panel('stage-load','Очередь по стадиям','Текущий срез · задача может быть в нескольких стадиях',horizontal(stageEntries.map(([key,label])=>bar(button,label,lanes.filter(([,stages])=>stages.includes(key)).map(([t])=>t),tasks.length,key))));
      const pathRows=[...result.transitions].sort((a,b)=>b[1].count-a[1].count).slice(0,6).map(([key,edge])=>{
        const [a,b]=key.split(':'), label=`${M.stages[a]} → ${M.stages[b]}`;
        return button(`${label} · переходов`,ids(edge.ids),edge.count,{className:`transition-chip ${a==='done'?'warn':''}`,html:`<span>${esc(label)}</span><b>${edge.count}</b>`});
      });
      const paths=panel('routes','Частые маршруты','До 6 направлений · число переходов',`<div class="transition-chips">${pathRows.join('')||V.empty('Переходов в периоде нет.')}</div>`);
      const bottom=stageSummary({tasks,since:start,now,periodLabel:dateRange,button})+split(occupancy,paths);
      if(mode==='matrix') {
        const max=Math.max(1,...[...result.transitions.values()].map(v=>v.count));
        const matrix=stageEntries.map(([a,from])=>`<tr><th scope="row">${V.badge(a)}</th>${stageEntries.map(([b,to])=>{
          if(a===b) return '<td class="matrix-self">—</td>';
          const edge=result.transitions.get(`${a}:${b}`);
          return `<td>${edge?button(`${from} → ${to}`,ids(edge.ids),edge.count,{className:'matrix-cell',style:heat(edge.count,max),html:String(edge.count)}):'<span class="matrix-zero">0</span>'}</td>`;
        }).join('')}</tr>`).join('');
        return settings+metrics+panel('movement','Матрица переходов',dateRange,`<div class="report-scroll" tabindex="0" role="region" aria-label="Матрица переходов"><table class="matrix"><thead><tr><th scope="col">Из ↓ / В →</th>${stageEntries.map(([,title])=>`<th scope="col">${title}</th>`).join('')}</tr></thead><tbody>${matrix}</tbody></table></div>${caption('Ячейка считает переходы, по клику — уникальные задачи. Обратные переходы — ниже диагонали.')}`)+bottom;
      }
      const bins=slices.map(slice=>({first:slice[0],last:slice.at(-1),in:new Set(slice.flatMap(d=>[...(result.series.get(d)?.in||[])])),out:new Set(slice.flatMap(d=>[...(result.series.get(d)?.out||[])]))}));
      const max=Math.max(1,...bins.flatMap(v=>[v.in.size,v.out.size]));
      const chart=bins.map((point,i)=>{
        const range=point.first===point.last?short(point.first):`${short(point.first)} — ${short(point.last)}`;
        const bucket=(type,label)=>{
          const set=point[type];
          return button(`${range} · ${label}`,ids(set),set.size,{style:`--h:${set.size/max*100}%`,html:'',className:set.size?'':'zero-bar'});
        };
        return `<div class="bar-day"><div class="pair">${bucket('in','Поступило')}${bucket('out','Завершено')}</div><small>${i%Math.ceil(bins.length/7)===0 ? short(point.first) : ''}</small></div>`;
      }).join('');
      return settings+metrics+panel('movement','Поступило и завершено',dateRange,`<div class="board-stat"><div class="chart-legend"><span>■ Поступило</span><span>■ Завершено</span></div><div class="period-scroll" tabindex="0" role="region" aria-label="График за выбранный период"><div class="bar-chart" style="--days:${bins.length}">${chart}</div></div></div>${caption(`Уникальные задачи на интервал: ${step===7?'7 дней (последний может быть короче)':'1 день'}. При повторном закрытии задача может быть в разных интервалах.`)}`)+bottom;
    },

    projects({tasks,filter,ui,today,button,priorities}) {
      const unit=filter.unit || 'count', priority=filter.priority || '', order=filter.order || 'name';
      const settings=controls(select('unit','Единицы',[['count','Число задач'],['percent','Доля в проекте, %']],unit)+select('priority','Приоритет отчёта',[['','Любой'],...(priorities||Object.entries(TaskModel.priorities))],priority)+select('order','Порядок проектов',[['name','По названию'],['size','По числу задач'],['late','По просрочке']],order));
      const set=tasks.filter(t=>(!ui.project || (t.project || 'Без проекта')===ui.project) && (!priority || t.priority===priority));
      const groups=group(set,t=>t.project || 'Без проекта');
      const max=Math.max(1,...[...groups.values()].map(items=>items.length));
      const projectRows=[...groups.entries()].sort((a,b)=> (order==='size'?b[1].length-a[1].length:order==='late'?b[1].filter(t=>overdue(t,today)).length-a[1].filter(t=>overdue(t,today)).length:0) || a[0].localeCompare(b[0],'ru'));
      const rows=projectRows.map(([name,items])=>`<div class="project-stat-row"><strong>${esc(name)}</strong><div class="stat-segments">${stageEntries.map(([key,label])=>{
        const matched=items.filter(t=>t.stage===key); if(!matched.length) return '';
        const share=matched.length/(unit==='percent'?items.length:max)*100;
        const visible=unit==='percent'?`${round(share)}%`:matched.length;
        return button(`${name} · ${label}`,matched,matched.length,{className:`segment ${key}`,style:`--share:${share}%`,html:`<span>${visible}</span>`});
      }).join('')}</div><small>Всего: ${items.length}</small></div>`).join('');
      const late=set.filter(t=>overdue(t,today)), open=set.filter(openTask), done=set.filter(t=>t.stage==='done');
      const totals=strip(metric(button,'Открыто по проектам',open),metric(button,'Готово по проектам',done),metric(button,'Просрочено по проектам',late,'Среди открытых','warn'));
      const composition=panel('project-composition','Состав проектов',unit==='percent'?'Доля задач проекта, %':'Количество задач',`<div class="stat-legend">${stageEntries.map(([key])=>V.badge(key)).join('')}</div>${rows || V.empty()}`);
      const progress=panel('project-progress','Готовность проектов','Доля карточек в стадии «Готово»',projectRows.length?horizontal(projectRows.map(([name,items])=>{
        const closed=items.filter(t=>t.stage==='done'), percent=Math.round(closed.length/items.length*100);
        return button(`${name} · доля завершённых`,closed,`${percent}%`,{className:'analysis-bar done',html:`<span>${esc(name)}</span><span class="track"><i style="--w:${percent}%"></i></span><b>${percent}%</b>`});
      })):V.empty());
      const risk=panel('project-risk','Риски по проектам','Просроченные и срочные открытые задачи',`<div class="report-scroll" tabindex="0" role="region" aria-label="Риски по проектам"><table class="mini-stat-table"><thead><tr><th scope="col">Проект</th><th scope="col">Просрочено</th><th scope="col">Высокий приоритет</th></tr></thead><tbody>${projectRows.map(([name,items])=>`<tr><th scope="row">${esc(name)}</th>${[['Просрочено',items.filter(t=>overdue(t,today))],['Высокий приоритет',items.filter(t=>openTask(t)&&t.priority==='high')]].map(([label,set])=>`<td>${button(`${name} · ${label}`,set,set.length,{className:'table-number',html:String(set.length)})}</td>`).join('')}</tr>`).join('')||'<tr><td colspan="3">Нет задач в выборке.</td></tr>'}</tbody></table></div>`);
      return settings+totals+composition+split(progress,risk);
    },
    calendar(ctx) {
      const {tasks,filter,ui,today,button}=ctx;
      const scope=filter.scope || 'open', basis=filter.basis || 'due', shape=filter.shape || 'heat';
      const settings=controls(select('basis','Считать по',[['due','Сроку задачи'],['follow','Дате напоминания']],basis)+select('scope','Какие задачи',[['open','Только открытые'],['all','Все стадии']],scope)+select('shape','Недельный график',[['heat','Тепловая карта'],['columns','Столбцы']],shape));
      const days=weekDays(today,ui.week);
      const set=tasks.filter(t=>scope==='all' || openTask(t));
      const daily=days.map(d=>set.filter(t=>t[basis]===d));
      const max=Math.max(1,...daily.map(items=>items.length));
      const tiles=days.map((d,i)=>button(`${labels[i]} · ${short(d)}`,daily[i],daily[i].length,{className:`heat-day${today===d?' current':''}${daily[i].length?'':' heat-empty'}`,style:`${heat(daily[i].length,max)};--height:${daily[i].length/max*100}%`,html:`<span>${labels[i]}</span><time datetime="${d}">${short(d)}</time>${shape==='columns'?'<span class="week-column" aria-hidden="true"><i></i></span>':''}<b>${daily[i].length}</b>`})).join('');
      const overdue=set.filter(t=>openTask(t)&&t[basis]&&t[basis]<today), noDate=set.filter(t=>!t[basis]);
      const dated=set.filter(t=>t[basis]).sort((a,b)=>a[basis].localeCompare(b[basis]));
      const inWeek=dated.filter(t=>t[basis]>=days[0]&&t[basis]<=days.at(-1));
      const mark=strip(metric(button,'В выбранной неделе',inWeek),metric(button,'Просрочено вне зависимости от недели',overdue,'Только открытые','warn'),metric(button,'Без даты вне зависимости от недели',noDate));
      const week=panel('calendar-week','Нагрузка недели',`${short(days[0])} — ${short(days.at(-1))} · даты локальные`,`<div class="week-heat ${shape==='columns'?'as-columns':''}">${tiles}</div>`);
      const nextWeek=M.day(Date.parse(`${today}T00:00Z`)+7*M.DAY);
      const horizons=[['Даты сегодня',dated.filter(t=>t[basis]===today)],['Следующие 7 дней',dated.filter(t=>t[basis]>today&&t[basis]<=nextWeek)],['Через 8 дней и позже',dated.filter(t=>t[basis]>nextWeek)]];
      const ceiling=Math.max(1,...horizons.map(([,items])=>items.length));
      const horizon=panel('calendar-horizon','Горизонт от сегодня','Не зависит от выбранной недели',horizontal(horizons.map(([label,items])=>bar(button,label,items,ceiling,'active'))));
      const agenda=panel('calendar-agenda','Ближайшие даты недели','До 5 задач выбранной недели',queue(inWeek,t=>`<p>${short(t[basis])} · ${esc(t.next||t.project)}</p>`,ctx));
      return settings+mark+week+split(horizon,agenda);
    },
    map({tasks,all,filter,today,button}) {
      const type=filter.status || '', scope=filter.scope || 'open', order=filter.order || 'due';
      const settings=controls(select('status','Связь',[['','Все связи'],['blocked','Требует предшественника'],['clear','Разблокирована']],type)+select('scope','Зависимые задачи',[['open','Только открытые'],['all','Все стадии']],scope)+select('order','Порядок в разборе',[['due','По сроку'],['depth','По глубине цепочки'],['name','По названию']],order));
      const index=new Map(all.map(t=>[t.id,t]));
      const edges=tasks.filter(t=>t.depends && index.has(t.depends) && (scope==='all'||t.stage!=='done')).map(t=>[index.get(t.depends),t]);
      const kinds=[['blocked','Предшественник не завершён',edges.filter(([p])=>p.stage!=='done')],['clear','Предшественник завершён',edges.filter(([p])=>p.stage==='done')]].filter(([id])=>!type||id===type);
      const selected=kinds.flatMap(([, ,links])=>links);
      const graph=panel('dependency-branches','Состояние связей',`${selected.length} в выборке · прямые связи`,`<div class="dependency-stat">${kinds.map(([key,label,links])=>{
        const n=links.length, share=selected.length?Math.round(n/selected.length*100):0;
        return button(label, links.map(([,t])=>t), n, {className:`dependency-block ${key}`,html:`<span class="dependency-heading"><i aria-hidden="true"></i>${label}</span><span class="dependency-metric"><b>${n}</b><span>${share}% выборки</span></span><span class="track"><i style="--w:${share}%"></i></span><small>${key==='blocked'?'Сначала нужно завершить связанную задачу':'Прямая зависимость уже выполнена'}</small>`});
      }).join('')}</div>`);
      const sources=[...group(selected,([p])=>p.id)].sort((a,b)=>b[1].length-a[1].length);
      const maxLinks=Math.max(1,...sources.map(([,links])=>links.length));
      const ranking=panel('dependency-ranking','Предшественники с наибольшим влиянием','До 8 карточек · прямые связи',sources.length?horizontal(sources.slice(0,8).map(([id,links])=>bar(button,index.get(id).title,links.map(([,t])=>t),maxLinks,index.get(id).stage==='done'?'done':'waiting'))):V.empty('Связей для этой выборки нет.'));
      const depthCache=new Map();
      function depth(id) {
        const path=[];
        while(index.has(id) && !depthCache.has(id)) { path.push(id); id=index.get(id).depends; }
        let n=depthCache.get(id)??-1;
        for(let i=path.length-1;i>=0;i--) depthCache.set(path[i],++n);
        return n;
      }
      const chained=selected.map(([,t])=>[t,depth(t.id)]);
      const depths=[['Один предшественник',1],['Два предшественника',2],['Три и больше',3]].map(([title,n])=>[title,chained.filter(([,d])=>n===3?d>=n:d===n).map(([t])=>t)]);
      const distribution=panel('dependency-depth','Глубина цепочек','Все звенья вверх от задачи',horizontal(depths.map(([title,items])=>bar(button,title,items,selected.length,'ready'))));
      const byStage=panel('dependency-stages','Где находятся зависимые задачи','Текущие стадии зависимых задач',horizontal(stageEntries.map(([key,label])=>bar(button,`${label} · есть зависимость`,selected.map(([,t])=>t).filter(t=>t.stage===key),selected.length,key))));
      const dueCompare=(a,b)=>(TaskModel.taskDue(a)||'~').localeCompare(TaskModel.taskDue(b)||'~');
      const ordered=[...selected].sort(([,a],[,b])=>order==='depth'?depth(b.id)-depth(a.id)||dueCompare(a,b):order==='name'?a.title.localeCompare(b.title,'ru'):dueCompare(a,b));
      const pairs=panel('dependency-pairs','Разбор конкретных связей','До 8 пар по выбранной сортировке',ordered.length?`<ol class="dependency-pairs">${ordered.slice(0,8).map(([p,t])=>`<li><div><small>Предшественник</small>${V.open(p)}</div><span class="dependency-arrow" aria-hidden="true">→</span><div><small>Зависимая задача</small>${V.open(t)}</div><button type="button" data-drill="edge|${esc(p.id)}|${esc(t.id)}">Связь</button><small class="dependency-pair-note">Звеньев до задачи: ${depth(t.id)} · Срок: ${short(TaskModel.taskDue(t))}${overdue(t,today)?' · Просрочена':''}</small></li>`).join('')}</ol>`:V.empty('Нет связей в этой выборке.'));
      const atRisk=selected.filter(([p,t])=>p.stage!=='done'&&overdue(t,today)).map(([,t])=>t);
      return settings+strip(metric(button,'Зависимые задачи в выборке',selected.map(([,t])=>t)),metric(button,'Есть цепочка из 2 и более',chained.filter(([,d])=>d>=2).map(([t])=>t),'Не только прямая зависимость'),metric(button,'Просрочены и заблокированы',atRisk,'Прямой предшественник не готов','warn'))+graph+split(ranking,distribution)+split(byStage,pairs);
    },
    people(ctx) {
      const {tasks,people,filter,today,button,channelMap}=ctx;
      const team=filter.team || '', scope=filter.scope || 'all', channel=filter.channel || '';
      const teams=[...new Set(people.map(p=>p.team).filter(Boolean))].sort();
      const options=channelMap?Object.values(channelMap):M.channelEntries();
      const settings=controls(select('team','Команда',[['','Все команды'],...teams.map(t=>[t,t])],team)+select('scope','Карточки',[['all','Все стадии'],['open','Только открытые']],scope)+select('channel','Источник задачи',[['','Все источники'],...options.map(({id,name})=>[id,name])],channel));
      const roles=[['from','Поставил'],['sent','Отправлено'],['wait','Ждём ответа']];
      const listed=people.filter(p=>!team||p.team===team), names=new Map(listed.map(p=>[p.id,p.name]));
      const byRole=new Map(roles.map(([key])=>[key,new Map()])), currentWait=[], dueWaits=new Map();
      const add=(role,id,t)=>{
        const contacts=byRole.get(role);
        if(!contacts.has(id)) contacts.set(id,new Set());
        contacts.get(id).add(t);
      };
      const set=tasks.filter(t=>{
        if((scope!=='all'&&!openTask(t))||(channel&&t.source!==channel)) return false;
        const senders=M.senders(t).filter(id=>names.has(id));
        const rows=M.assignments(t).filter(a=>names.has(a.person));
        for(const id of senders) add('from',id,t);
        for(const a of rows) add(a.kind,a.person,t);
        const open=rows.filter(a=>a.kind==='wait'&&a.status==='open');
        if(open.length) currentWait.push(t);
        const due=open.filter(a=>a.due&&a.due<=today).sort((a,b)=>a.due.localeCompare(b.due));
        if(due.length) dueWaits.set(t,due);
        return senders.length>0||rows.length>0;
      });
      const rows=listed.map(p=>`<tr><th scope="row">${esc(p.name)}<small>${esc(p.team)}</small></th>${roles.map(([key,label])=>{
        const matches=[...(byRole.get(key).get(p.id)||[])];
        return `<td>${button(`${p.name} · ${label}`,matches,matches.length,{className:'matrix-cell',style:heat(matches.length,set.length),html:String(matches.length)})}</td>`;
      }).join('')}</tr>`).join('');

      const reminders=[...dueWaits.keys()].sort((a,b)=>dueWaits.get(a)[0].due.localeCompare(dueWaits.get(b)[0].due));
      const matrix=panel('people-roles','Роли по контактам','Число карточек в каждой роли',`<div class="report-scroll" tabindex="0" role="region" aria-label="Матрица ролей"><table class="people-stat-table"><thead><tr><th scope="col">Контакт</th>${roles.map(([,label])=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows || '<tr><td colspan="4">Нет контактов в выборке.</td></tr>'}</tbody></table></div>${caption('Одна карточка может быть в нескольких ячейках, но в каждой — только один раз. Сводка ожиданий учитывает только открытые поручения, по которым ждут ответа.')}`);
      const channels=options.map(({id,name:label})=>[label,set.filter(t=>t.source===id),id]);
      const max=Math.max(1,...channels.map(([,items])=>items.length));
      const sources=panel('people-channels','Из каких каналов пришли задачи','Уникальные карточки, связанные с выбранными контактами',horizontal(channels.map(([label,items,id])=>bar(button,`${label} · связанные задачи`,items,max,({mail:'inbox',chat:'ready',meeting:'waiting',manual:'done'})[id]))));
      const next=panel('people-followup','Кому пора напомнить','До 5 задач · сегодня и раньше',queue(reminders,t=>dueWaits.get(t).map(a=>`<p>${esc(names.get(a.person))} · ${short(a.due)} · ${esc(V.assignmentLabel(a))}</p>`).join(''),ctx));
      return settings+strip(metric(button,'Связанные задачи',set,'Без повторов'),metric(button,'Ждём ответа сейчас',currentWait),metric(button,'Напомнить по контактам',reminders,'Сегодня и раньше','warn'))+matrix+split(sources,next);
    }
  };
  function render(view,context) {
    const selection=[], byId=new Map(context.tasks.map(t=>[t.id,t]));
    const button=(title,items,value=items.length,{className='',style='',html=esc(`${title}: ${value}`)}={})=>{
      const index=selection.push({title,items})-1;
      const name=`${title}: ${value}`;
      return `<button type="button" data-stat-pick="${index}" ${className?`class="${className}"`:''} ${style?`style="${style}"`:''} aria-label="${esc(name)}">${html}</button>`;
    };
    const ids=keys=>[...keys].map(id=>byId.get(id)).filter(Boolean);
    const html=report[view]({...context,button,ids});
    return {html,selection};
  }
  window.TaskStatistics={titles,render,delegationSummary,stageTotals,stageSummary};
})();
