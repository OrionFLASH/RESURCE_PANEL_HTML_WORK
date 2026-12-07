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
  const index=(tasks,basis)=>{
    const dates=new Map();
    for(const task of tasks) {
      const days=basis==='done'?new Set(task.events.filter(e=>e.kind==='move'&&e.to==='done').map(e=>localDate(e.at))):[basis==='plan'?task.plan?.date:task.due];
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
  const basis=ui=>ui.calendarBasis||'due';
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
    if(scale==='week') {const days=weekDays(a);return `${short(days[0])} — ${short(days[6])}`;}
    if(scale==='quarter') return quarterTitle(a);
    return scale==='year'?a.slice(0,4):monthTitle(a);
  };
  function nav(ctx) {
    const {esc,opt}=TaskViews;
    return `<div class="calendar-scales" role="group" aria-label="Масштаб календаря">${scales.map(([id,label])=>`<button type="button" data-calendar-scale="${id}" aria-pressed="${mode(ctx.ui)===id}">${label}</button>`).join('')}</div><label class="calendar-basis">Даты <select data-ui="calendarBasis" aria-label="Даты">${opt('due','Сроки',basis(ctx.ui))}${opt('plan','Плановые даты',basis(ctx.ui))}${opt('done','Завершения',basis(ctx.ui))}</select></label><div class="calendar-pager" role="group" aria-label="Период календаря"><button type="button" data-calendar-step="-1" aria-label="Предыдущий период">‹</button><strong data-current-period aria-live="polite">${esc(title(ctx))}</strong><button type="button" data-calendar-step="1" aria-label="Следующий период">›</button><button type="button" data-calendar-step="0">Сегодня</button></div>`;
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
  function monthGrid(d,ctx,dates,delegations,mini=false,detail=false) {
    const {esc,compact}=TaskViews, days=monthDays(d), editable=basis(ctx.ui)==='due';
    return `<div class="${mini?'calendar-mini-grid':'calendar-month-grid'}">${weekdaysRow()}${'<span class="calendar-pad" aria-hidden="true"></span>'.repeat(padding(days[0]))}${days.map((date,i)=>{
      const items=dates.get(date)||[], delegated=delegations.get(date)||[];
      const count=items.length;
      if(mini) return dateButton(date,count,delegated.length,ctx,i+1,false,detail);
      const visible=items.slice(0,2).map(t=>compact(t,ctx)).join('');
      return `<div class="calendar-month-cell${date===ctx.today?' calendar-today':''}" data-month-date="${date}"${editable?` data-date="${date}"`:''}>${dateButton(date,count,delegated.length,ctx,i+1,true)}${visible}${count>2?`<button class="calendar-more" type="button" data-calendar-day="${date}" aria-label="${esc(dateTitle(date))} · показать все ${count} задач">+${count-2} задач</button>`:''}${assignmentEntries(delegated,ctx,date,1)}</div>`;
    }).join('')}</div>`;
  }
  function render(ctx) {
    const {card,list,esc,weekDays}=TaskViews;
    const a=anchor(ctx), scale=mode(ctx.ui), by=basis(ctx.ui), editable=by==='due', dates=index(ctx.tasks,by);
    const delegations=assignmentDates(ctx);
    overviewRecords={dates,delegations,ui:ctx.ui};
    const description=editable?'Сроки задач и поручений':by==='plan'?'Плановые даты · изменить расписание можно в ленте дня':'Фактические переходы в «Готово»';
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
    const peopleNames=new Map(ctx.people.map(p=>[p.id,p.name]));
    const week=scale==='week'?`<section data-calendar-week><div class="calendar-section-title"><div><h2>Неделя · ${esc(title(ctx))}</h2><p>${description}${editable?' · сроки меняются в редакторе':''}</p></div></div><div class="calendar">${weekDays(a).map((d,i)=>{
      const items=dates.get(d)||[], delegated=delegations.get(d)||[];
      return `<section class="calendar-day${d===ctx.today?' current':''}"${editable?` data-date="${d}"`:''}><div class="section-head"><span>${weekdays[i]}</span>${dateButton(d,items.length,delegated.length,ctx,Number(d.slice(8)))}</div>${items.map(t=>card(t,ctx)).join('')}${assignmentEntries(delegated,ctx,d,3,peopleNames)}</section>`;
    }).join('')}</div></section>`:'';
    const unscheduled=editable?ctx.tasks.filter(t=>!t.due):[];
    return `${week}<section data-calendar-month><div class="calendar-section-title"><div><h2>${esc(monthTitle(a))}</h2><p>${description} · нажмите день, чтобы открыть список</p></div>${loadLegend}</div><div class="calendar-month-scroll" tabindex="0" role="region" aria-label="Календарь месяца">${monthGrid(a,ctx,dates,delegations)}</div></section>${unscheduled.length?`<details class="panel calendar-unscheduled"><summary>Без срока · ${unscheduled.length}</summary>${list(unscheduled,undefined,ctx)}</details>`:''}`;
  }
  function agenda(d,ctx) {
    const {list,assignmentList}=TaskViews, by=basis(ctx.ui), {items,delegated}=records(d,ctx);
    return `<button type="button" data-timeline-open="${d}">Открыть ленту дня</button><p class="empty">${by==='done'?'Завершения':by==='plan'?'Задачи с планом на эту дату':'Задачи со сроком на эту дату'} · ${items.length}</p><div id="calendar-day-tasks">${items.length?list(items,undefined,ctx):''}${delegated.length?`<section class="calendar-agenda-assignments"><h3>Сроки поручений · ${delegated.length}</h3>${assignmentList(delegated,ctx,new Map(ctx.people.map(p=>[p.id,p.name])))}</section>`:''}</div>`;
  }
  let overviewRecords;
  // Share the indexes with the hover preview and the click agenda.
  function records(d,ctx) {
    const cache=overviewRecords;
    if(cache&&cache.ui===ctx.ui) return {items:cache.dates.get(d)||[],delegated:cache.delegations.get(d)||[]};
    return {items:index(ctx.tasks,basis(ctx.ui)).get(d)||[],delegated:assignmentDates(ctx).get(d)||[]};
  }
  window.WorkspaceCalendar={nav,shift,render,dateTitle,agenda,records,monthTitle,startOfMonth,monthDays,padding,weekdays};
})();
