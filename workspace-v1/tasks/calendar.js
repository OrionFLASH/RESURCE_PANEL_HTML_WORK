/* Calendar dates are local civil dates; UTC arithmetic only steps the grid. */
(function () {
  'use strict';
  const {DAY,day,assignments}=TaskModel, weekdays=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
  const timestamp=d=>Date.parse(`${d}T00:00:00Z`);
  const localDate=at=>day(at-new Date(at).getTimezoneOffset()*60000);
  const format=(d,options)=>new Date(timestamp(d)).toLocaleDateString('ru-RU',{timeZone:'UTC',...options});
  const monthTitle=d=>{const text=format(d,{month:'long',year:'numeric'});return text.charAt(0).toUpperCase()+text.slice(1);};
  const dateTitle=d=>format(d,{day:'numeric',month:'long',year:'numeric'});
  const first=d=>`${d.slice(0,7)}-01`;
  const startOfMonth=(d,delta=0)=>{const date=new Date(timestamp(first(d))); date.setUTCMonth(date.getUTCMonth()+delta); return day(date);};
  const monthDays=d=>{
    const start=timestamp(first(d)), end=new Date(start);
    end.setUTCMonth(end.getUTCMonth()+1);
    return Array.from({length:(end-start)/DAY},(_,i)=>day(start+i*DAY));
  };
  const padding=d=>(new Date(timestamp(d)).getUTCDay()+6)%7;
  const scales=[['week','Неделя'],['month','Месяц'],['quarter','Квартал'],['year','Год']];
  const sources={
    actualStart:['Фактический старт этапа','Первый запуск каждого этапа, независимо от срока задачи'],
    work:['Дни фактической работы','Все дни с фактическими интервалами, включая продолжение после полуночи'],
    actualEnd:['Фактическое окончание интервала','Окончания записанных интервалов, включая остановку на паузу'],
    created:['Создание задачи','Дата и время первого сохранения задачи'],
    startDate:['Дата начала задачи','Дата начала, указанная в карточке задачи'],
    stagePlan:['План начала этапа','Запланированное начало каждого этапа'],
    due:['Сроки задач и поручений','Сроки задач и поручений'],
    done:['Завершение задачи','Переходы задачи в «Готово»']
  };
  const index=(tasks,basis)=>{
    const dates=new Map();
    for(const task of tasks) {
      const days=basis==='done'?new Set(task.events.filter(e=>e.kind==='move'&&e.to==='done').map(e=>localDate(e.at))):
        [basis==='created'?localDate(task.created):basis==='startDate'?task.startDate:TaskModel.taskDue(task)];
      for(const d of days) if(d) {
        if(!dates.has(d)) dates.set(d,[]);
        dates.get(d).push(task);
      }
    }
    if(basis!=='done') for(const list of dates.values()) list.sort((a,b)=>Number(b.stage!=='done')-Number(a.stage!=='done')||Number(b.priority==='high')-Number(a.priority==='high'));
    return dates;
  };
  const mode=ui=>ui.calendarScale||'week';
  const anchor=({ui,today})=>ui.calendarAnchor||today;
  const basis=ui=>Object.hasOwn(sources,ui.calendarBasis)?ui.calendarBasis:'actualStart';
  const stageSources=new Set(['work','actualStart','actualEnd','stagePlan']);
  const W=TaskModel.work;
  const hasWork=t=>W.items(t).some(stage=>stage.sessions.length);
  const scheduledStart=t=>t.startDate&&!hasWork(t)?t.startDate:undefined;
  const localMidnight=d=>+new Date(`${d}T00:00`);
  const offsetDay=(d,n)=>day(timestamp(d)+n*DAY);
  function workMinutes({start,end}) {
    const a=new Date(start), b=new Date(end);
    const minute=d=>d.getHours()*60+d.getMinutes();
    return [minute(a),W.dateKey(a)===W.dateKey(b)?minute(b):1440];
  }
  function workInterval(row) {
    const [start,end]=workMinutes(row);
    return `${TaskModel.clock(start)}–${row.running?'сейчас':TaskModel.clock(end)}`;
  }
  function projectWork(ctx,from,to) {
    const begin=localMidnight(from), finish=localMidnight(to);
    const actual=W.byDay(ctx.tasks,ctx.now,begin,finish);
    // A just-started timer (or a corrected zero-length session) still belongs on its start day.
    const changed=new Set();
    for(const t of ctx.tasks) for(const stage of W.items(t)) for(const [index,p] of stage.sessions.entries()) {
      const {start}=p, end=p.end??ctx.now;
      if(start!==end||!(start>=begin&&start<finish)) continue;
      const key=W.dateKey(new Date(start));
      if(!actual.has(key)) actual.set(key,[]);
      const rows=actual.get(key);
      if(rows.some(row=>row.t===t&&row.stage===stage&&row.index===index)) continue;
      rows.push({t,stage,index,start,end,running:p.end===null});
      changed.add(key);
    }
    for(const key of changed) actual.get(key).sort((a,b)=>a.start-b.start);
    return actual;
  }
  function workIndex(ctx,from,to,by) {
    if(by==='work')return projectWork(ctx,from,to);
    const entries=new Map();
    for(const t of ctx.tasks) for(const stage of W.items(t)) {
      const values=by==='actualStart'?[stage.sessions[0]?.start]:by==='actualEnd'?stage.sessions.map(session=>session.end):[stage.plan];
      for(const at of values) if(Number.isFinite(at)) {
        const date=localDate(at);
        if(date<from||date>=to)continue;
        if(!entries.has(date))entries.set(date,[]);
        entries.get(date).push({t,stage,at});
      }
    }
    for(const rows of entries.values())rows.sort((a,b)=>a.at-b.at);
    return entries;
  }
  function workRange(ctx) {
    const a=anchor(ctx), scale=mode(ctx.ui), start=monthStart(a,scale);
    if(scale==='year') return [start,startOfMonth(start,12)];
    if(scale==='quarter') return [startOfMonth(start,-3),startOfMonth(start,6)];
    if(scale==='month') return [start,startOfMonth(start,1)];
    const week=TaskViews.weekDays(a);
    return [week[0],offsetDay(week[6],1)];
  }
  const workTasks=rows=>[...new Map(rows.map(row=>[row.t.id,row.t])).values()];
  function assignmentDates(ctx) {
    const dates=new Map();
    if(basis(ctx.ui)==='due') for(const t of ctx.tasks) for(const [i,a] of assignments(t).entries()) if(a.due) {
      if(!dates.has(a.due)) dates.set(a.due,[]);
      dates.get(a.due).push([t,a,i+1]);
    }
    return dates;
  }
  const counts=(n)=>n>=5?3:n>=3?2:n>0?1:0;
  const monthStart=(d,scale)=>startOfMonth(d,-(scale==='year'?Number(d.slice(5,7))-1:scale==='quarter'?(Number(d.slice(5,7))-1)%3:0));
  const quarterTitle=d=>`${Math.ceil(Number(d.slice(5,7))/3)} квартал · ${d.slice(0,4)}`;
  const title=(ctx)=>{
    const a=anchor(ctx), scale=mode(ctx.ui), {short,weekDays}=TaskViews;
    if(scale==='week') {const days=weekDays(a), first=days[0].slice(0,4), last=days[6].slice(0,4);return `${short(days[0])}${first!==last?` ${first}`:''} — ${short(days[6])} ${last}`;}
    if(scale==='quarter') return quarterTitle(a);
    return scale==='year'?a.slice(0,4):monthTitle(a);
  };
  function pager(ctx,week=false) {
    const {esc}=TaskViews;
    return `<div class="calendar-pager${week?' calendar-week-pager':''}" role="group" aria-label="${week?'Навигация по неделям':'Период календаря'}"><button type="button" data-calendar-step="-1" aria-label="${week?'Предыдущая неделя':'Предыдущий период'}">‹${week?' <span>Предыдущая</span>':''}</button><strong data-current-period aria-live="polite">${esc(title(ctx))}</strong><button type="button" data-calendar-step="1" aria-label="${week?'Следующая неделя':'Следующий период'}">${week?'<span>Следующая</span> ':''}›</button><button type="button" data-calendar-step="0">Сегодня</button></div>`;
  }
  function nav(ctx) {
    const {opt}=TaskViews;
    return `<div class="calendar-scales" role="group" aria-label="Масштаб календаря">${scales.map(([id,label])=>`<button type="button" data-calendar-scale="${id}" aria-pressed="${mode(ctx.ui)===id}">${label}</button>`).join('')}</div><label class="calendar-basis">Даты <select data-ui="calendarBasis" aria-label="Даты">${Object.entries(sources).map(([key,[label]])=>opt(key,label,basis(ctx.ui))).join('')}</select></label>${mode(ctx.ui)==='week'?'':pager(ctx)}`;
  }
  function shift(ctx,dir) {
    if(!dir) return ctx.today;
    const a=anchor(ctx), scale=mode(ctx.ui);
    if(scale==='week') return day(timestamp(a)+dir*7*DAY);
    const target=startOfMonth(monthStart(a,scale),dir*({month:1,quarter:3,year:12})[scale]);
    return scale==='month'?`${target.slice(0,7)}-${String(Math.min(Number(a.slice(8)),monthDays(target).length)).padStart(2,'0')}`:target;
  }
  const current=(d,ctx)=>d===ctx.today?' aria-current="date"':'';
  function dateButton(d,n,delegated,ctx,number,showCount=false,detail=false) {
    const label=`${dateTitle(d)} · задач: ${n}${basis(ctx.ui)==='due'?` · поручений: ${delegated}`:''}`;
    const metrics=detail&&(n||delegated)?`<span class="calendar-date-metrics" aria-hidden="true">${n?`<span>▤ ${n}</span>`:''}${delegated?`<span>↳ ${delegated}</span>`:''}</span>`:'';
    return `<button type="button" class="calendar-date" data-calendar-day="${d}" data-load="${counts(n)}"${delegated?' data-has-assignments':''}${current(d,ctx)} aria-label="${TaskViews.esc(label)}">${detail?`<span class="calendar-date-number">${number}</span>${metrics}`:`${number}${showCount&&n?`<span aria-hidden="true">${n}</span>`:''}`}</button>`;
  }
  function assignmentEntries(items,ctx,d,limit,peopleNames) {
    const {esc,assignmentLabel,assignmentFacts}=TaskViews;
    return items.slice(0,limit).map(([t,a,i])=>{
      const label=assignmentLabel(a);
      return `<div class="calendar-assignment"><button type="button" data-task="${esc(t.id)}" aria-label="${esc(`Поручение: ${label} — задача «${t.title}»`)}" data-hover-assignment="${i}"><span aria-hidden="true">↳</span><span>${esc(label)}</span></button>${peopleNames?assignmentFacts(a,ctx.today,peopleNames.get(a.person)):''}</div>`;
    }).join('')+(items.length>limit?`<button class="calendar-more" type="button" data-calendar-day="${d}">Ещё поручений: ${items.length-limit}</button>`:'');
  }
  const weekdaysRow=()=>weekdays.map(x=>`<span class="calendar-weekday">${x}</span>`).join('');
  function workEntries(rows,d,limit=Infinity) {
    const {esc,open}=TaskViews;
    return rows.slice(0,limit).map(row=>{
      const time=row.at===undefined?workInterval(row):new Date(row.at).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
      const length=row.at===undefined?` · ${ReliefWorkViews.intervalMark(row.start,row.running?null:row.end,row.running?row.end:0)}`:'';
      return `<div class="calendar-work-entry" ${row.at===undefined?'data-calendar-work-session':'data-calendar-stage-date'}><span><time>${time}</time>${length}</span><strong>${esc(row.stage.title)}</strong>${open(row.t)}</div>`;
    }).join('')+(rows.length>limit?`<button class="calendar-more" type="button" data-calendar-day="${d}">Ещё записей: ${rows.length-limit}</button>`:'');
  }
  function monthGrid(d,ctx,dates,delegations,mini=false,detail=false,work) {
    const {esc,compact}=TaskViews, days=monthDays(d), editable=basis(ctx.ui)==='due';
    return `<div class="${mini?'calendar-mini-grid':'calendar-month-grid'}">${weekdaysRow()}${'<span class="calendar-pad" aria-hidden="true"></span>'.repeat(padding(days[0]))}${days.map((date,i)=>{
      const items=dates.get(date)||[], delegated=delegations.get(date)||[];
      const count=items.length;
      if(mini) return dateButton(date,count,delegated.length,ctx,i+1,false,detail);
      const visible=work?workEntries(work.get(date)||[],date):items.map(t=>compact(t,ctx)).join('');
      const assignments=assignmentEntries(delegated,ctx,date,Infinity);
      const more=`<button hidden class="calendar-more" type="button" data-calendar-day="${date}" aria-label="${esc(dateTitle(date))} · открыть все записи"></button>`;
      return `<div class="calendar-month-cell${date===ctx.today?' calendar-today':''}" data-month-date="${date}"${editable?` data-date="${date}"`:''}>${dateButton(date,count,delegated.length,ctx,i+1,true)}<div class="calendar-month-items">${visible}${assignments}${more}</div></div>`;
    }).join('')}</div>`;
  }
  function render(ctx) {
    const {card,list,esc,short,weekDays}=TaskViews;
    const a=anchor(ctx), scale=mode(ctx.ui), by=basis(ctx.ui), editable=by==='due';
    const range=stageSources.has(by)?workRange(ctx):null, work=range?workIndex(ctx,...range,by):null;
    const dates=work?new Map([...work].map(([date,rows])=>[date,workTasks(rows)])):index(ctx.tasks,by);
    const delegations=assignmentDates(ctx);
    overviewRecords={dates,delegations,ui:ctx.ui,by,range,work};
    const description=sources[by][1];
    const loadLegend=`<div class="calendar-load-key"><span>Задач в день</span><span data-load="0">0</span><span data-load="1">1–2</span><span data-load="2">3–4</span><span data-load="3">5+</span>${editable?'<span class="calendar-assignment-key">есть поручения</span>':''}</div>`;
    if(['quarter','year'].includes(scale)) {
      const start=monthStart(a,scale);
      const month=(d,detail)=>{
        const totals=monthDays(d).reduce(([n,p],date)=>[n+(dates.get(date)?.length||0),p+(delegations.get(date)?.length||0)],[0,0]);
        return `<section class="calendar-mini${detail?' calendar-mini-detail':''}"><h3><button type="button" data-calendar-month-open="${d}"><span class="calendar-month-name">${esc(monthTitle(d))}</span><span class="calendar-month-totals" title="Задач: ${totals[0]}${editable?` · поручений: ${totals[1]}`:''}">▤ ${totals[0]}${editable?` <span>↳ ${totals[1]}</span>`:''}</span></button></h3>${monthGrid(d,ctx,dates,delegations,true,detail)}</section>`;
      };
      const content=scale==='year'
        ? `<div class="calendar-minis calendar-year-grid">${Array.from({length:12},(_,i)=>month(startOfMonth(start,i),true)).join('')}</div>`
        : `<div class="calendar-quarter-grid">${[-1,0,1].map((offset,i)=>{
          const q=startOfMonth(start,offset*3);
          return `<section class="calendar-quarter-panel" data-calendar-quarter="${q}"${offset===0?' data-quarter-focus':''}><header><span>${['Предыдущий',q===monthStart(ctx.today,'quarter')?'Текущий':'Выбранный','Следующий'][i]}</span><h3>${quarterTitle(q)}</h3></header>${Array.from({length:3},(_,m)=>month(startOfMonth(q,m),offset===0)).join('')}</section>`;
        }).join('')}</div>`;
      return `<section class="calendar-overview" data-calendar-overview="${scale}"><div class="calendar-section-title"><div><h2>Загрузка по дням</h2><p>${description} · клик по дате открывает список, по месяцу — его календарь</p></div>${loadLegend}</div><p class="calendar-metric-key">▤ задачи${editable?' · ↳ поручения':''}</p>${content}</section>`;
    }
    if(scale==='week') {
      const peopleNames=new Map(ctx.people.map(p=>[p.id,p.name]));
      const columns=weekDays(a).map((d,i)=>{
        const items=dates.get(d)||[], delegated=delegations.get(d)||[];
        const entries=work?workEntries(work.get(d)||[],d):items.map(t=>card(t,ctx)).join('');
        return `<section class="calendar-day${d===ctx.today?' current':''}${i>=5?' calendar-weekend':''}"${editable?` data-date="${d}"`:''}><div class="section-head"><span>${weekdays[i]}</span>${dateButton(d,items.length,delegated.length,ctx,esc(short(d)),true)}</div><div class="calendar-week-entries">${entries}${assignmentEntries(delegated,ctx,d,Infinity,peopleNames)}${!entries&&!delegated.length?'<p class="calendar-week-empty">Нет записей</p>':''}</div></section>`;
      }).join('');
      return `<section data-calendar-week><div class="calendar-section-title"><div><h2>Неделя</h2><p>${description}</p></div></div><div class="calendar" tabindex="0" role="region" aria-label="Дни недели">${columns}</div>${pager(ctx,true)}</section>`;
    }
    const unscheduled=editable?ctx.tasks.filter(t=>!TaskModel.taskDue(t)):[];
    return `<section data-calendar-month><div class="calendar-section-title"><div><h2>${esc(monthTitle(a))}</h2><p>${description} · нажмите день, чтобы открыть список</p></div>${loadLegend}</div><div class="calendar-month-scroll" tabindex="0" role="region" aria-label="Календарь месяца">${monthGrid(a,ctx,dates,delegations,false,false,work)}</div></section>${unscheduled.length?`<details class="panel calendar-unscheduled"><summary>Без срока · ${unscheduled.length}</summary>${list(unscheduled,undefined,ctx)}</details>`:''}`;
  }
  function agenda(d,ctx) {
    const {list,assignmentList}=TaskViews, by=basis(ctx.ui), {items,delegated,work}=records(d,ctx);
    return `<button type="button" data-timeline-open="${d}">Открыть ленту дня</button><p class="empty">${sources[by][0]} · задач: ${items.length}</p><div id="calendar-day-tasks">${work?workEntries(work,d):items.length?list(items,undefined,ctx):''}${delegated.length?`<section class="calendar-agenda-assignments"><h3>Сроки поручений · ${delegated.length}</h3>${assignmentList(delegated,ctx,new Map(ctx.people.map(p=>[p.id,p.name])))}</section>`:''}</div>`;
  }
  let monthObserver;
  function mountMonth(surface){
    monthObserver?.disconnect();
    const grid=surface.querySelector('[data-layout=calendar] > [data-calendar-month]:first-child .calendar-month-grid');
    if(!grid)return;
    const lists=[...grid.querySelectorAll('.calendar-month-items')];
    const fit=()=>{
      const layout=lists.map(list=>{
        const items=[...list.children], button=items.pop(), style=getComputedStyle(list);
        const row=parseFloat(style.getPropertyValue('--calendar-entry-height'));
        const gap=parseFloat(style.rowGap);
        const capacity=Math.floor((list.getBoundingClientRect().height+gap)/(row+gap));
        return {items,button,capacity};
      });
      for(const {items,button,capacity} of layout){
        const visible=items.length<=capacity?items.length:Math.max(0,capacity-1);
        for(const [i,item] of items.entries())item.hidden=i>=visible;
        button.hidden=visible===items.length||capacity===0;
        button.textContent=`+${items.length-visible} ещё`;
      }
    };
    fit();
    monthObserver=new ResizeObserver(fit);
    monthObserver.observe(grid);
  }
  let overviewRecords;
  // Share the indexes with the hover preview and the click agenda.
  function records(d,ctx) {
    const cache=overviewRecords, by=basis(ctx.ui);
    if(cache&&cache.ui===ctx.ui&&cache.by===by&&(!cache.range||(cache.range[0]<=d&&d<cache.range[1]))) return {items:cache.dates.get(d)||[],delegated:cache.delegations.get(d)||[],work:cache.work?.get(d)||(cache.work?[]:null)};
    if(stageSources.has(by)) {
      const work=workIndex(ctx,d,offsetDay(d,1),by).get(d)||[];
      return {items:workTasks(work),delegated:[],work};
    }
    return {items:index(ctx.tasks,by).get(d)||[],delegated:assignmentDates(ctx).get(d)||[]};
  }
  window.WorkspaceCalendar={nav,shift,render,mountMonth,dateTitle,agenda,records,basis,monthTitle,startOfMonth,monthDays,padding,weekdays,hasWork,scheduledStart,projectWork,workMinutes,workInterval};
})();
