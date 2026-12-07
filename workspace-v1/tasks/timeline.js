/* Day timeline: civil dates and minutes, independent of deadlines. */
(function () {
  'use strict';
  const M=TaskModel, V=TaskViews, {esc}=V;
  const K=WorkspaceCalendar, W=M.work;
  const pixels=2, dayMinutes=1440;
  const shift=(date,days)=>{
    const next=M.day(Date.parse(date)+days*M.DAY);
    return M.validDay(next)?next:date;
  };
  const dateFor=({ui,today})=>ui.timelineDate||today;
  function assignLanes(group) {
    const ends=[];
    for(const slot of group) {
      let lane=ends.findIndex(end=>end<=Math.min(slot.start,dayMinutes-15));
      if(lane<0) lane=ends.length;
      ends[lane]=slot.visibleEnd;
      slot.lane=lane;
    }
    return ends.length;
  }
  function laneGroup(group,count,ctx) {
    return group.map(({start,visibleEnd,lane,actual})=>{
      const right=group.reduce((edge,other)=>other.lane>lane&&Math.min(other.start,dayMinutes-15)<visibleEnd&&other.visibleEnd>Math.min(start,dayMinutes-15)?Math.min(edge,other.lane):edge,count);
      const style=`--slot-y:calc(${Math.min(start,dayMinutes-15)*pixels}px - var(--clock-offset));--slot-h:${(visibleEnd-Math.min(start,dayMinutes-15))*pixels}px;--slot-index:${lane};--slot-count:${count};--slot-span:${right-lane}`;
      return actualSlot(actual,style,ctx);
    }).join('');
  }
  function actualSlot(row,style,ctx) {
    const {t,stage,index}=row, interval=K.workInterval(row), stageTitle=esc(stage.title);
    const lanes=M.work.lanes(t,ctx.today), taskStatus=lanes.map(key=>M.stages[key]).join(', '), status=M.work.statuses[stage.status];
    const duration=row.end-row.start;
    const correction=Number.isInteger(index)?`<button class="timeline-correct" type="button" data-work-op="correct" data-work-index="${index}" data-work-stage="${esc(stage.id)}" aria-label="Изменить время: ${stageTitle}, ${interval}" title="Изменить время">✎</button>`:'';
    return `<article class="timeline-slot timeline-actual-slot" data-work-session data-work-task="${esc(t.id)}" data-work-mode="timeline" style="${style}" aria-label="Факт · задача ${esc(t.title)}: ${esc(taskStatus)} · этап ${stageTitle}: ${esc(status)} · ${interval}"><div class="timeline-actual-content"><div class="timeline-actual-parent" title="Задача: ${esc(t.title)} · ${esc(taskStatus)}">${V.open(t)}<div class="timeline-actual-task-status">${lanes.map(V.badge).join('')}</div></div><div class="timeline-actual-stage" data-work-status="${stage.status}"><div class="timeline-actual-heading"><strong title="${stageTitle}">${stageTitle}</strong>${correction}</div><div class="timeline-actual-metrics"><span class="timeline-actual-status">${esc(status)}</span><time title="Фактический интервал">${interval}</time><time class="timeline-actual-duration" title="Длительность этого интервала"${row.running?` data-work-base="${duration}" data-work-anchor="${ctx.now}"`:''}>${ReliefWorkViews.duration(duration)}</time></div></div></div></article>`;
  }
  const rows=items=>items.length?`<ul class="timeline-list">${items.map(t=>`<li>${V.badge(t.stage)}${V.open(t)}</li>`).join('')}</ul>`:V.empty('Нет задач.');
  const startRows=items=>items.length?`<ul class="timeline-list" data-timeline-start-date>${items.map(t=>`<li>${V.badge(t.stage)}${V.open(t)}</li>`).join('')}</ul>`:'';
  const hourLines=(from,to)=>Array.from({length:(to-from)/60},(_,i)=>`<div class="timeline-hour" aria-hidden="true"><span>${M.clock(from+i*60)}</span></div>`).join('');
  const minuteOf=at=>{const d=new Date(at);return d.getHours()*60+d.getMinutes();};
  function clockRange(actual,plans){
    let from=dayMinutes,to=0;
    for(const row of actual){
      const [start,end]=K.workMinutes(row), top=Math.min(start,dayMinutes-15);
      from=Math.min(from,top);to=Math.max(to,end,top+15);
    }
    for(const {at} of plans){const minute=minuteOf(at);from=Math.min(from,minute);to=Math.max(to,minute+1);}
    return from===dayMinutes?[540,1080]:[Math.floor(from/60)*60,Math.ceil(to/60)*60];
  }
  const foldLabel=(from,to,expanded)=>`${expanded?'Свернуть':'Показать'} ${M.clock(from)}–${M.clock(to)}`;
  function foldedHours(side,from,to,expanded=false){
    const button=`<button type="button" class="timeline-fold" data-fold-hours="${side}" aria-expanded="${expanded}">${foldLabel(from,to,expanded)}</button>`;
    return button+`<div data-fold-content="${side}"${expanded?'':' hidden'}>${hourLines(from,to)}</div>`;
  }
  const dateLabel=date=>WorkspaceCalendar.dateTitle(date);
  function tasksByDay(tasks,dateOf) {
    const days=new Map();
    for(const t of tasks) {
      const date=dateOf(t);
      if(!date) continue;
      if(!days.has(date)) days.set(date,[]);
      days.get(date).push(t);
    }
    return days;
  }
  const uniqueTasks=tasks=>[...new Map(tasks.map(t=>[t.id,t])).values()];
  function summary(starts,actual,plans,ctx) {
    const tasks=uniqueTasks([...starts,...actual.map(({t})=>t),...plans.map(({t})=>t)]);
    return `<span>Задач: ${tasks.length}</span><span>Интервалов работы: ${actual.length}</span>${starts.length?`<button type="button" data-timeline-show-untimed>Начало без времени: ${starts.length}</button>`:''}<details class="timeline-stage-details"><summary>По стадиям</summary><div class="timeline-stages" aria-label="Задачи на дату по стадиям">${Object.entries(M.stages).map(([id,label])=>`<span class="timeline-stage ${id}">${label}: ${tasks.filter(t=>W.lanes(t,ctx.today).includes(id)).length}</span>`).join('')}</div></details>`;
  }
  function renderDay(date,starts,actual,ctx,range,expanded,next=false) {
    const timed=actual.map(row=>{
      const [start,end]=K.workMinutes(row);
      return {t:row.t,start,end,actual:row,visibleEnd:Math.max(end,Math.min(start,dayMinutes-15)+15)};
    }).sort((a,b)=>a.start-b.start||b.end-a.end);
    const groups=[];
    let end=0;
    for(const slot of timed) {
      const top=Math.min(slot.start,dayMinutes-15);
      if(!groups.length||top>=end) groups.push([]);
      groups.at(-1).push(slot);
      end=Math.max(end,slot.visibleEnd);
    }
    const now=new Date(ctx.now), nowMinute=now.getHours()*60+now.getMinutes();
    const counts=groups.map(assignLanes);
    const total=actual.reduce((sum,row)=>sum+row.end-row.start,0);
    const actualTotal=actual.length?`<div class="timeline-actual-total">Фактическая работа · <time${actual.some(row=>row.running)?` data-work-base="${total}" data-work-anchor="${ctx.now}"`:''}>${ReliefWorkViews.duration(total)}</time></div>`:'';
    const plans=ctx.timelineWorkPlans.get(date)||[];
    const count=uniqueTasks([...starts,...actual.map(row=>row.t),...plans.map(row=>row.t)]).length;
    const [from,to]=range;
    return `<section class="timeline-day" ${next?'data-timeline-next':'data-timeline-day'}="${date}">
      <header class="timeline-day-heading"><h3>${date===ctx.today?'Сегодня · ':''}${esc(dateLabel(date))}</h3><span>${count?`Задач: ${count}`:'Нет задач'}</span></header>
      <div class="timeline-day-untimed">${starts.length?`<details open class="timeline-unscheduled" data-timeline-untimed><summary>Начало без времени · ${starts.length}</summary>${startRows(starts)}</details>`:''}${actualTotal}${ReliefWorkViews.day([],plans,ctx.now,!actual.length&&!starts.length)}</div>
      <div class="timeline-clock" data-clock-from="${from}" data-clock-to="${to}" style="--hour-height:${60*pixels}px;--clock-offset:${expanded.morning?0:from*pixels}px;--clock-inset:${from?'var(--fold-height)':'0px'}">${from?foldedHours('morning',0,from,expanded.morning):''}${hourLines(from,to)}${to<dayMinutes?foldedHours('evening',to,dayMinutes,expanded.evening):''}<div class="timeline-slots">${groups.map((group,i)=>laneGroup(group,counts[i],ctx)).join('')}${date===ctx.today?`<div class="timeline-now" data-now-minute="${nowMinute}"${nowMinute<from&&!expanded.morning||nowMinute>=to&&!expanded.evening?' hidden':''} style="top:calc(${nowMinute*pixels}px - var(--clock-offset)${nowMinute>=to?' + var(--fold-height)':''})" aria-label="Текущее время: ${M.clock(nowMinute)}"></div>`:''}</div></div>
    </section>`;
  }
  function render(ctx) {
    const date=dateFor(ctx), backlog=ctx.tasks.filter(t=>!t.startDate&&!K.hasWork(t)&&!W.items(t).some(stage=>stage.status!=='cancelled'&&(stage.plan!==undefined||stage.due!==undefined)));

    return `<section class="timeline" aria-label="Лента дня" data-timeline-date="${date}"><header class="timeline-heading"><div class="timeline-days" role="group" aria-label="Дата ленты">
      <button type="button" data-timeline-step="-1" aria-label="Предыдущий день">‹</button>
      <label class="timeline-picker"><span class="sr">День ленты</span><input type="date" data-timeline-picker value="${date}"></label>
      <button type="button" data-timeline-step="1" aria-label="Следующий день">›</button><button type="button" data-timeline-step="0">Сегодня</button>
      <details class="timeline-mini" data-timeline-mini><summary>Мини-календарь</summary><div class="timeline-month" role="group" aria-label="Выбор даты"></div></details>
      <div class="timeline-busy-nav" role="group" aria-label="Занятые даты"><button type="button" data-timeline-busy="-1" aria-label="Предыдущий день с задачами">« С задачами</button><button type="button" data-timeline-busy="1" aria-label="Следующий день с задачами">С задачами »</button></div>
      </div><div class="timeline-summary" aria-live="polite"></div></header>
      <div class="timeline-scroll" tabindex="0" role="region" aria-label="Непрерывная шкала времени"></div>
      <details class="timeline-unscheduled" data-timeline-backlog${backlog.length<=12?' open':''}><summary>Без даты начала и этапов в расписании · ${backlog.length}</summary>${rows(backlog)}</details>
    </section>`;
  }
  const sectionFor=(panel,date)=>panel.querySelector(`[data-timeline-day="${date}"]`);
  const dayOf=section=>section.dataset.timelineDay||section.dataset.timelineNext;
  const topIn=(child,panel)=>child.getBoundingClientRect().top-panel.getBoundingClientRect().top-panel.clientTop;
  function renderMonth(month,selected,today,days) {
    const K=WorkspaceCalendar, dates=K.monthDays(month);
    const step=(dir,label,sign)=>`<button type="button" data-timeline-month-step="${dir}" aria-label="${label}"${M.validDay(K.startOfMonth(month,dir))?'':' disabled'}>${sign}</button>`;
    return `<div class="timeline-month-nav">${step(-1,'Предыдущий месяц','‹')}<strong aria-live="polite">${esc(K.monthTitle(month))}</strong>${step(1,'Следующий месяц','›')}</div>
      <div class="timeline-month-grid">${K.weekdays.map(day=>`<span>${day}</span>`).join('')}${'<span aria-hidden="true"></span>'.repeat(K.padding(dates[0]))}${dates.map(d=>{
        const count=days(d);
        return `<button type="button" data-timeline-select="${d}" data-timeline-count="${count}" aria-pressed="${d===selected}"${d===today?' aria-current="date"':''} aria-label="${esc(`${dateLabel(d)} · задач: ${count}`)}"><span>${Number(d.slice(8))}</span><small aria-hidden="true">${count||'—'}</small></button>`;
      }).join('')}</div><p>Число в ячейке — задачи с датой начала, датами этапов или фактической работой по текущим фильтрам. Рамка — выбранный день.</p>`;
  }
  function captureScroll(root) {
    const panel=root.querySelector('.timeline-scroll'), date=dateForDOM(root);
    const anchor=panel&&sectionFor(panel,date);
    return anchor&&{date, offset:-topIn(anchor.querySelector('.timeline-clock'),panel), left:panel.scrollLeft};
  }
  function mountScroll(root,ctx,previous) {
    const timeline=root.querySelector('.timeline'), panel=timeline.querySelector('.timeline-scroll');
    const date=dateFor(ctx), starts=tasksByDay(ctx.tasks,K.scheduledStart);
    // Project only the months we render. The navigation index below uses interval endpoints.
    const actualMonths=new Map();
    function actualFor(d) {
      const month=K.startOfMonth(d);
      if(!actualMonths.has(month)) {
        if(actualMonths.size>=4) actualMonths.delete(actualMonths.keys().next().value);
        actualMonths.set(month,K.projectWork(ctx,month,K.startOfMonth(month,1)));
      }
      return actualMonths.get(month).get(d)||[];
    }
    ctx.timelineWorkPlans=new Map();
    const actualRanges=[];
    for(const t of ctx.tasks)for(const stage of W.items(t)){
      for(const {start,end} of stage.sessions) {
        const stop=end??ctx.now;
        if(stop<start) continue;
        actualRanges.push([W.dateKey(new Date(start)),W.dateKey(new Date(Math.max(start,stop-1)))]);
      }
      if(stage.status==='cancelled')continue;
      for(const [at,label] of [[stage.plan,'Начало'],[stage.due,'Срок']]){
        if(at===undefined)continue;
        const day=W.dateKey(new Date(at));
        if(!ctx.timelineWorkPlans.has(day))ctx.timelineWorkPlans.set(day,[]);
        ctx.timelineWorkPlans.get(day).push({t,stage,label,at});
      }
    }
    for(const rows of ctx.timelineWorkPlans.values())rows.sort((a,b)=>a.at-b.at);
    const occupied=[...new Set([...starts.keys(),...ctx.timelineWorkPlans.keys()])].sort();
    function busyDay(d,dir) {
      let nearest=dir<0?occupied.findLast(day=>day<d):occupied.find(day=>day>d);
      const adjacent=shift(d,dir);
      for(const [first,last] of actualRanges) {
        const candidate=dir<0?(last<adjacent?last:adjacent):(first>adjacent?first:adjacent);
        if(first<=candidate&&candidate<=last&&candidate!==d&&(!nearest||(dir<0?candidate>nearest:candidate<nearest))) nearest=candidate;
      }
      return nearest;
    }
    const folds=ctx.ui.timelineFolds??=new Map();
    const block=d=>{
      const next=shift(d,1);
      const dates=next===d?[d]:[d,next];
      const range=clockRange(dates.flatMap(actualFor),dates.flatMap(day=>ctx.timelineWorkPlans.get(day)||[]));
      const expanded=folds.get(d)||{};
      return `<div class="timeline-pair" data-timeline-pair="${d}">${dates.map((day,i)=>renderDay(day,starts.get(day)||[],actualFor(day),ctx,range,expanded,Boolean(i))).join('')}</div>`;
    };
    panel.innerHTML=[...new Set([-2,-1,0,1,2].map(n=>shift(date,n)))].sort().map(block).join('');
    const initial=sectionFor(panel,date), clock=initial.querySelector('.timeline-clock');
    const keep=previous?.date===date;
    const start=topIn(initial,panel), grid=topIn(clock,panel);
    panel.scrollTop+=keep?Math.max(start,grid+previous.offset):start;
    if(keep) panel.scrollLeft=previous.left;
    const mini=timeline.querySelector('[data-timeline-mini]'), monthBody=mini.querySelector('.timeline-month');
    let month;
    const dateCount=d=>uniqueTasks([...(starts.get(d)||[]),...actualFor(d).map(row=>row.t),...(ctx.timelineWorkPlans.get(d)||[]).map(row=>row.t)]).length;
    const fillMonth=()=>{ monthBody.innerHTML=renderMonth(month,timeline.dataset.timelineDate,ctx.today,dateCount); };
    mini.addEventListener('toggle',()=>{
      if(!mini.open) return;
      month=WorkspaceCalendar.startOfMonth(timeline.dataset.timelineDate);
      fillMonth();
    });
    mini.addEventListener('keydown',e=>{
      if(e.key!=='Escape'||!mini.open) return;
      mini.open=false; mini.querySelector('summary').focus({preventScroll:true}); e.preventDefault();
    });
    timeline.addEventListener('click',e=>{
      const fold=e.target.closest('[data-fold-hours]');
      if(fold){
        const pair=fold.closest('.timeline-pair'), side=fold.dataset.foldHours, opening=fold.getAttribute('aria-expanded')!=='true';
        const key=pair.dataset.timelinePair, flags={...folds.get(key),[side]:opening};
        if(flags.morning||flags.evening)folds.set(key,flags);else folds.delete(key);
        for(const clock of pair.querySelectorAll('.timeline-clock')){
          const from=Number(clock.dataset.clockFrom),to=Number(clock.dataset.clockTo);
          const button=clock.querySelector(`[data-fold-hours=${side}]`);
          button.setAttribute('aria-expanded',opening);
          button.textContent=side==='morning'?foldLabel(0,from,opening):foldLabel(to,dayMinutes,opening);
          clock.querySelector(`[data-fold-content=${side}]`).hidden=!opening;
          clock.style.setProperty('--clock-offset',`${flags.morning?0:from*pixels}px`);
          const marker=clock.querySelector('[data-now-minute]');
          if(marker){const minute=Number(marker.dataset.nowMinute);marker.hidden=minute<from&&!flags.morning||minute>=to&&!flags.evening;}
        }
        return;
      }
      const step=e.target.closest('[data-timeline-month-step]');
      if(step) {
        const target=WorkspaceCalendar.startOfMonth(month,Number(step.dataset.timelineMonthStep));
        if(!M.validDay(target)) return;
        month=target; fillMonth();
        (monthBody.querySelector(`[data-timeline-month-step="${step.dataset.timelineMonthStep}"]:not(:disabled)`)||monthBody.querySelector('button:not(:disabled)')).focus({preventScroll:true});
      }
      if(e.target.closest('[data-timeline-show-untimed]')) {
        const details=sectionFor(panel,timeline.dataset.timelineDate).querySelector('[data-timeline-untimed]');
        details.open=true;
        panel.scrollTop+=Math.max(topIn(details.closest('.timeline-pair'),panel)+2,
          topIn(details,panel)-details.closest('.timeline-day').querySelector('.timeline-day-heading').offsetHeight);
        details.querySelector('summary').focus({preventScroll:true});
      }
    });
    function showDate(d) {
      panel.querySelector('[data-pair-active]')?.removeAttribute('data-pair-active');
      sectionFor(panel,d)?.parentElement.setAttribute('data-pair-active','');
      ctx.ui.timelineDate=d;
      timeline.dataset.timelineDate=d;
      timeline.querySelector('[data-timeline-picker]').value=d;
      timeline.querySelector('.timeline-summary').innerHTML=summary(starts.get(d)||[],actualFor(d),ctx.timelineWorkPlans.get(d)||[],ctx);
      for(const button of timeline.querySelectorAll('[data-timeline-busy]')) {
        const target=busyDay(d,Number(button.dataset.timelineBusy));
        button.disabled=!target;
        button.dataset.timelineTarget=target||'';
        button.title=target?dateLabel(target):'Нет подходящей даты';
      }
      if(mini.open) for(const button of monthBody.querySelectorAll('[data-timeline-select]')) button.setAttribute('aria-pressed',String(button.dataset.timelineSelect===d));
    }
    showDate(date);
    panel.addEventListener('scroll',()=>{
      const visible=[...panel.children].find(el=>topIn(el,panel)+el.getBoundingClientRect().height>1);
      if(!visible) return;
      if(visible.dataset.timelinePair!==timeline.dataset.timelineDate) showDate(visible.dataset.timelinePair);
      const atTop=panel.scrollTop<240, atBottom=panel.scrollHeight-panel.clientHeight-panel.scrollTop<240;
      if(!atTop&&!atBottom) return;
      const edge=atTop?panel.firstElementChild:panel.lastElementChild, direction=atTop?-1:1;
      let d=edge.dataset.timelinePair;
      const before=topIn(visible,panel);
      for(let i=0;i<2;i++) {
        const next=shift(d,direction);
        if(next===d) break;
        panel.insertAdjacentHTML(atTop?'afterbegin':'beforeend',block(next));
        d=next;
      }
      while(panel.children.length>9) {
        const stale=atTop?panel.lastElementChild:panel.firstElementChild;
        if(stale.contains(document.activeElement)) panel.focus({preventScroll:true});
        stale.remove();
      }
      // Compensate for both prepending and trimming; keep the same pixels in view.
      panel.scrollTop+=topIn(visible,panel)-before;
    },{passive:true});
  }
  const dateForDOM=root=>root.querySelector('.timeline')?.dataset.timelineDate;
  window.WorkspaceTimeline={render,shift,dateFor,captureScroll,mountScroll};
})();
