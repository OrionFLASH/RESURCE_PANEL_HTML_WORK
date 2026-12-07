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
  const samePlan=(a,b)=>a?.date===b?.date&&a?.start===b?.start&&a?.minutes===b?.minutes;
  const fields=(p={})=>`<div class="plan-fields"><label>Плановая дата<input name="planDate" type="date" value="${esc(p.date)}"></label><label>Начало<input name="planStart" type="time" value="${esc(p.start)}"></label><label>Длительность, мин<input name="planMinutes" type="number" min="1" max="1440" step="1" value="${esc(p.minutes)}"></label></div><p class="empty">Только дата — задача без времени. Все поля пусты — нет плана. Интервал не переносится через полночь.</p><p class="plan-error" role="alert"></p>`;
  function readFields(container) {
    const inputs=['planDate','planStart','planMinutes'].map(name=>container.querySelector(`[name="${name}"]`));
    const [date,start,minutes]=inputs.map(input=>input.value);
    const plan=date||start||minutes?{date,...(start||minutes?{start,minutes:Number(minutes)}:{})}:undefined;
    const error=inputs.some(input=>input.validity.badInput)?'Завершите ввод даты, времени и длительности.':plan?M.planError(plan):'';
    container.querySelector('.plan-error').textContent=error;
    return {plan,error};
  }
  function review(t,after,tasks,fromEditor) {
    const start=after?.start?M.minuteOf(after.start):0;
    const collisions=after?.start?tasks.filter(other=>{
      const p=other.plan;
      if(other.id===t.id||p?.date!==after.date||!p.start) return false;
      const s=M.minuteOf(p.start);
      return s<start+after.minutes&&start<s+p.minutes;
    }):[];
    const warnings=[];
    if(collisions.length) warnings.push(`Пересечения с другими задачами: ${collisions.length}. ${collisions.slice(0,3).map(other=>other.title).join('; ')}${collisions.length>3?'…':''}`);
    if(after&&t.due&&after.date>t.due) warnings.push('Плановая дата позже дедлайна.');
    return `<p><strong>${esc(t.title)}</strong></p><dl class="plan-diff"><div><dt>Было</dt><dd>${esc(M.planLabel(t.plan))}</dd></div><div><dt>Стало</dt><dd>${esc(M.planLabel(after))}</dd></div></dl><p>${fromEditor?'Подтверждение сохранит карточку целиком.':'Изменится только план. Дедлайн останется прежним.'} ${t.due?`Дедлайн: ${esc(t.due.split('-').reverse().join('.'))}.`:'Дедлайн не задан.'}</p><p class="plan-warning">${esc(warnings.join(' '))}</p>`;
  }
  const edit=t=>`<button type="button" class="slot-plan" data-plan-edit="${esc(t.id)}" aria-label="Изменить план: ${esc(t.title)}">План</button>`;
  function deadlineInfo(t,ctx) {
    if(!t.due) return {deadline:'normal',icon:'◷',label:'Срок не назначен'};
    const {deadline,late,closed}=V.signals(t,ctx);
    const [icon,label]=closed?['✓','Задача завершена']:({overdue:['!',`Просрочено: ${late} дн.`],today:['◷','Срок сегодня'],soon:['◷','Срок близко'],normal:['◷','Срок не наступил']})[deadline];
    return {deadline,icon,label:`${label} · ${V.short(t.due)}`};
  }
  const planIcon='<svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M5 2v3m6-3v3M3 7h10m-7 3h4"/></svg>';
  const signal=(t,kind,label,html,attrs='')=>`<button class="slot-indicator ${attrs}" type="button" data-card-signal="${kind}" data-signal-task="${esc(t.id)}" aria-label="${esc(label)}" title="${esc(label)}" aria-haspopup="dialog">${html}</button>`;
  function deadlineIcon(t,ctx) {
    if(!t.due) return '';
    const {deadline,icon,label}=deadlineInfo(t,ctx);
    return `<span class="task-deadline slot-deadline-icon" data-deadline="${deadline}">${signal(t,'deadline',label,icon)}</span>`;
  }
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
  function laneGroup(group,count,ctx,allTimed) {
    return group.map(({t,start,end,visibleEnd,lane,overlap,actual})=>{
      const right=group.reduce((edge,other)=>other.lane>lane&&Math.min(other.start,dayMinutes-15)<visibleEnd&&other.visibleEnd>Math.min(start,dayMinutes-15)?Math.min(edge,other.lane):edge,count);
      const style=`--slot-y:${Math.min(start,dayMinutes-15)*pixels}px;--slot-h:${(visibleEnd-Math.min(start,dayMinutes-15))*pixels}px;--slot-index:${lane};--slot-count:${count};--slot-span:${right-lane}`;
      if(actual) return actualSlot(actual,style);
      const id=esc(t.id), title=esc(t.title), interval=`${M.clock(start)}–${M.clock(end)}`;
      const pending=ctx.planDrafts?.has(t.id), stage=esc(M.stages[t.stage]);
      const description=t.stage==='done'&&t.done?['Результат',t.done,'result']:t.next?['Далее',t.next,'next']:t.done?['Сделано',t.done,'result']:null;
      const hiddenOverlap=pending&&!overlap&&allTimed.some(other=>other.id!==t.id&&M.minuteOf(other.plan.start)<end&&M.minuteOf(other.plan.start)+other.plan.minutes>start);
      overlap=overlap||hiddenOverlap;
      return `<article class="timeline-slot timeline-plan-slot ${t.stage}" aria-label="План · ${title} · ${stage}${overlap?' · есть пересечение':''}" data-slot="${id}" data-start="${start}" data-end="${end}"${overlap?' data-overlap':''}${pending?' data-slot-pending':''} style="${style}">
        <button type="button" class="slot-edge" data-plan-edit="${id}" data-slot-drag="start" aria-label="Изменить начало: ${title}"></button>
        <div class="slot-content"><div class="slot-layout"><div class="slot-identity">
          <div class="slot-toolbar"><button type="button" class="slot-time" data-slot-drag="move" data-plan-edit="${id}" aria-label="Перенести слот: ${title}, ${interval}">${interval}</button>${signal(t,'stage',`Стадия: ${M.stages[t.stage]}`,`<i></i><span>${stage}</span>`,`badge ${t.stage}`)}<div class="slot-flags">${deadlineIcon(t,ctx)}${overlap?signal(t,'conflict','Пересечение по времени','◫','slot-conflict'):''}${pending?signal(t,'draft','Черновик расписания','●','slot-draft-label'):''}<button type="button" class="slot-plan" data-plan-edit="${id}" aria-label="Изменить план: ${title}" title="Изменить план">${planIcon}</button></div></div>
          <button class="task-title" type="button" data-task="${id}"><span>${title}</span></button>
          </div>${t.project||description||t.due?`<div class="slot-details">${t.project?`<span class="slot-project" title="Проект: ${esc(t.project)}">${esc(t.project)}</span>`:''}${description?`<span class="slot-${description[2]}" title="${description[0]}: ${esc(description[1])}"><b>${description[0]}:</b> <span>${esc(description[1])}</span></span>`:''}${t.due?`<span class="slot-due" title="Дедлайн: ${esc(t.due)}">Срок: ${V.short(t.due)}</span>`:''}</div>`:''}
        </div></div>
        <button type="button" class="slot-edge" data-plan-edit="${id}" data-slot-drag="end" aria-label="Изменить конец: ${title}"></button>
      </article>`;
    }).join('');
  }
  function actualSlot(row,style) {
    const {t,stage,index}=row, interval=K.workInterval(row), stageTitle=esc(stage.title);
    const correction=Number.isInteger(index)?`<button class="timeline-correct" type="button" data-work-op="correct" data-work-index="${index}" data-work-stage="${esc(stage.id)}" aria-label="Изменить время: ${stageTitle}, ${interval}" title="Изменить время">✎</button>`:'';
    return `<article class="timeline-slot timeline-actual-slot" data-work-session data-work-task="${esc(t.id)}" data-work-mode="timeline" style="${style}" aria-label="Факт · ${esc(t.title)} · ${stageTitle} · ${interval}"><div class="timeline-actual-content"><time title="Фактическое время: ${interval}">${interval}</time>${correction}<div class="timeline-actual-subject"><strong title="${stageTitle}">${stageTitle}</strong><span title="${esc(t.title)}">${V.open(t)}</span></div></div></article>`;
  }
  const rows=items=>items.length?`<ul class="timeline-list">${items.map(t=>`<li>${V.badge(t.stage)}${V.open(t)}${edit(t)}</li>`).join('')}</ul>`:V.empty('Нет задач.');
  const startRows=items=>items.length?`<ul class="timeline-list" data-timeline-start-date>${items.map(t=>`<li>${V.badge(t.stage)}${V.open(t)}</li>`).join('')}</ul>`:'';
  const hourLines=Array.from({length:24},(_,h)=>`<div class="timeline-hour" aria-hidden="true"><span>${M.clock(h*60)}</span></div>`).join('');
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
  const plansByDay=tasks=>tasksByDay(tasks,t=>t.plan?.date);
  const uniqueTasks=tasks=>[...new Map(tasks.map(t=>[t.id,t])).values()];
  function summary(dated,starts,actual) {
    const {busy,overlap}=M.planLoad(dated.map(t=>t.plan));
    const minutes=n=>n>=60?`${Math.floor(n/60)} ч${n%60?` ${n%60} мин`:''}`:`${n} мин`;
    const timed=dated.filter(t=>t.plan.start).length;
    const untimed=uniqueTasks([...starts,...dated.filter(t=>!t.plan.start)]).length;
    const tasks=uniqueTasks([...dated,...starts,...actual.map(row=>row.t)]);
    return `<strong data-plan-busy="${busy}" title="Занято по плановым слотам">Занято: ${minutes(busy)}</strong><span data-plan-overlap="${overlap}" title="Пересечения плановых слотов">Пересечения: ${minutes(overlap)}</span><span>Со временем: ${timed}</span>${untimed?`<button type="button" data-timeline-show-untimed>Без времени: ${untimed}</button>`:'<span>Без времени: 0</span>'}<details class="timeline-stage-details"><summary>По стадиям</summary><div class="timeline-stages" aria-label="Задачи на дату по стадиям">${Object.entries(M.stages).map(([id,label])=>`<span class="timeline-stage ${id}" data-plan-stage="${id}">${label}: ${tasks.filter(t=>t.stage===id).length}</span>`).join('')}</div></details>`;
  }
  function renderDay(date,dated,starts,actual,ctx,next=false) {
    const allTimed=(ctx.timelineAllByDay?.get(date)||[]).filter(t=>t.plan.start);
    const planned=dated.filter(t=>t.plan.start).map(t=>{
      const start=M.minuteOf(t.plan.start), end=start+t.plan.minutes;
      return {t,start,end,visibleEnd:Math.max(end,Math.min(start,dayMinutes-15)+15)};
    }).sort((a,b)=>a.start-b.start||b.end-a.end);
    const untimed=dated.filter(t=>!t.plan.start);
    // Plan overlap warnings still compare plans only, not estimated work against actual work.
    let maxEnd=0, longest;
    for(const slot of planned) {
      if(slot.start<maxEnd) slot.overlap=longest.overlap=true;
      if(slot.end>maxEnd) { maxEnd=slot.end; longest=slot; }
    }
    const timed=[...planned,...actual.map(row=>{
      const [start,end]=K.workMinutes(row);
      return {t:row.t,start,end,actual:row,visibleEnd:Math.max(end,Math.min(start,dayMinutes-15)+15)};
    })].sort((a,b)=>a.start-b.start||b.end-a.end);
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
    const count=uniqueTasks([...dated,...starts,...actual.map(row=>row.t),...(ctx.timelineWorkPlans.get(date)||[]).map(row=>row.t)]).length;
    const untimedCount=uniqueTasks([...untimed,...starts]).length;
    const firstMinute=starts.length?'':timed.length?Math.max(0,timed[0].start-30):untimed.length?'':450;
    return `<section class="timeline-day" ${next?'data-timeline-next':'data-timeline-day'}="${date}" data-first-minute="${firstMinute}">
      <header class="timeline-day-heading"><h3>${date===ctx.today?'Сегодня · ':''}${esc(dateLabel(date))}</h3><span>${count?`Задач: ${count}`:'Нет задач'}</span></header>
      <div class="timeline-day-untimed">${untimedCount?`<details class="timeline-unscheduled" data-timeline-untimed${starts.length?' open':''}><summary>Без времени · ${untimedCount}</summary>${starts.length?`<p class="timeline-untimed-label">Дата начала</p>${startRows(starts)}`:''}${untimed.length?`${starts.length?'<p class="timeline-untimed-label">План без времени</p>':''}${rows(untimed)}`:''}</details>`:''}${actualTotal}${ReliefWorkViews.day([],ctx.timelineWorkPlans.get(date),ctx.now)}</div>
      <div class="timeline-clock" style="--hour-height:${60*pixels}px;--timeline-lanes:${Math.max(1,...counts)}">${hourLines}<div class="timeline-slots">${groups.map((group,i)=>laneGroup(group,counts[i],ctx,allTimed)).join('')}${date===ctx.today?`<div class="timeline-now" style="top:${nowMinute*pixels}px" aria-label="Текущее время: ${M.clock(nowMinute)}"></div>`:''}</div></div>
    </section>`;
  }
  function render(ctx) {
    const date=dateFor(ctx), backlog=ctx.tasks.filter(t=>!t.plan&&!t.startDate&&!K.hasWork(t));

    const pending=ctx.planDrafts?.size||0;
    return `<section class="timeline" aria-label="Лента дня" data-timeline-date="${date}"><header class="timeline-heading"><div class="timeline-days" role="group" aria-label="Дата ленты">
      <button type="button" data-timeline-step="-1" data-drop-day="${shift(date,-1)}" aria-label="Предыдущий день">‹</button>
      <label class="timeline-picker"><span class="sr">День ленты</span><input type="date" data-timeline-picker value="${date}"></label>
      <button type="button" data-timeline-step="1" data-drop-day="${shift(date,1)}" aria-label="Следующий день">›</button><button type="button" data-timeline-step="0">Сегодня</button>
      <details class="timeline-mini" data-timeline-mini><summary>Мини-календарь</summary><div class="timeline-month" role="group" aria-label="Выбор даты"></div></details>
      <div class="timeline-busy-nav" role="group" aria-label="Занятые даты"><button type="button" data-timeline-busy="-1" aria-label="Предыдущий день с задачами">« С задачами</button><button type="button" data-timeline-busy="1" aria-label="Следующий день с задачами">С задачами »</button></div>
      </div><div class="timeline-summary" aria-live="polite"></div>${pending?`<div class="timeline-batch"><span role="status">Черновики: ${pending}</span><button type="button" data-timeline-reset>Сбросить изменения</button><button type="button" class="primary" data-timeline-save>Подтвердить изменения (${pending})</button></div>`:''}</header>
      <div class="timeline-scroll" tabindex="0" role="region" aria-label="Непрерывная шкала времени"></div>
      <details class="timeline-unscheduled" data-timeline-backlog${backlog.length<=12?' open':''}><summary>Без плановой даты · ${backlog.length}</summary>${rows(backlog)}</details>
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
      }).join('')}</div><p>Число в ячейке — задачи с датой начала, планом или фактической работой по текущим фильтрам. Рамка — выбранный день.</p>`;
  }
  function captureScroll(root) {
    const panel=root.querySelector('.timeline-scroll'), date=dateForDOM(root);
    const anchor=panel&&sectionFor(panel,date);
    return anchor&&{date, offset:-topIn(anchor.querySelector('.timeline-clock'),panel), left:panel.scrollLeft};
  }
  function mountScroll(root,ctx,previous) {
    const timeline=root.querySelector('.timeline'), panel=timeline.querySelector('.timeline-scroll');
    const date=dateFor(ctx), days=plansByDay(ctx.tasks), starts=tasksByDay(ctx.tasks,K.scheduledStart);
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
    ctx.timelineAllByDay=ctx.planDrafts?.size?plansByDay(ctx.all):null;
    const occupied=[...new Set([...days.keys(),...starts.keys(),...ctx.timelineWorkPlans.keys()])].sort();
    function busyDay(d,dir) {
      let nearest=dir<0?occupied.findLast(day=>day<d):occupied.find(day=>day>d);
      const adjacent=shift(d,dir);
      for(const [first,last] of actualRanges) {
        const candidate=dir<0?(last<adjacent?last:adjacent):(first>adjacent?first:adjacent);
        if(first<=candidate&&candidate<=last&&candidate!==d&&(!nearest||(dir<0?candidate>nearest:candidate<nearest))) nearest=candidate;
      }
      return nearest;
    }
    const dayHtml=(d,next=false)=>renderDay(d,days.get(d)||[],starts.get(d)||[],actualFor(d),ctx,next);
    const block=d=>{
      const next=shift(d,1);
      return `<div class="timeline-pair" data-timeline-pair="${d}">${dayHtml(d)}${next!==d?dayHtml(next,true):''}</div>`;
    };
    panel.innerHTML=[...new Set([-2,-1,0,1,2].map(n=>shift(date,n)))].sort().map(block).join('');
    const initial=sectionFor(panel,date), clock=initial.querySelector('.timeline-clock');
    const keep=previous?.date===date;
    const start=topIn(initial,panel), grid=topIn(clock,panel), minute=initial.dataset.firstMinute;
    panel.scrollTop+=keep?Math.max(start,grid+previous.offset):minute===''?start:grid+Number(minute)*pixels;
    if(keep) panel.scrollLeft=previous.left;
    const mini=timeline.querySelector('[data-timeline-mini]'), monthBody=mini.querySelector('.timeline-month');
    let month;
    const dateCount=d=>uniqueTasks([...(days.get(d)||[]),...(starts.get(d)||[]),...actualFor(d).map(row=>row.t),...(ctx.timelineWorkPlans.get(d)||[]).map(row=>row.t)]).length;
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
      timeline.querySelector('.timeline-summary').innerHTML=summary(days.get(d)||[],starts.get(d)||[],actualFor(d));
      for(const button of timeline.querySelectorAll('[data-drop-day]')) button.dataset.dropDay=shift(d,Number(button.dataset.timelineStep));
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
      if(panel.querySelector('[data-dragging]')) return;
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
  function dragBounds(start,end,kind,units) {
    const minDuration=Math.min(15,end-start);
    const [min,max]=kind==='start'?[-start,end-start-minDuration]:kind==='end'?[start+minDuration-end,dayMinutes-end]:[-start,dayMinutes-end];
    const delta=15*Math.max(Math.ceil(min/15),Math.min(Math.floor(max/15),units));
    return [kind==='end'?start:start+delta,kind==='start'?end:end+delta];
  }
  function mountDrag(root,onDrop) {
    let drag=null, suppress=false, animation=0;
    root.addEventListener('pointerdown',e=>{
      suppress=false;
      const card=e.target.closest('[data-slot]');
      const handle=e.target.closest('[data-slot-drag],.task-title')||card;
      if(drag||!card||e.target.closest('.slot-plan,[data-card-signal]')||!e.isPrimary||e.button!==0) return;
      const scroll=card.closest('.timeline-scroll');
      drag={handle,card,scroll,id:e.pointerId,kind:handle.dataset.slotDrag||'move',x0:e.clientX,y0:e.clientY,x:e.clientX,y:e.clientY,
        offset:scroll.scrollTop,start:Number(card.dataset.start),end:Number(card.dataset.end),date:dayOf(card.closest('.timeline-day')), moved:false};
      handle.setPointerCapture(e.pointerId);
    });
    function position() {
      const {card,scroll,kind,start,end,offset,date,x,y,y0}=drag;
      const hit=document.elementFromPoint(x,y);
      const target=kind==='move'?hit?.closest('[data-drop-day]'):null;
      if(drag.target!==target) { drag.target?.removeAttribute('data-drop-active'); target?.setAttribute('data-drop-active',''); drag.target=target; }
      const sourceDay=card.closest('.timeline-day'), hitDay=hit?.closest('.timeline-day');
      const across=kind==='move'&&hitDay&&hitDay!==sourceDay;
      const clockShift=across?hitDay.querySelector('.timeline-clock').getBoundingClientRect().top-sourceDay.querySelector('.timeline-clock').getBoundingClientRect().top:0;
      const units=Math.round((y-y0+scroll.scrollTop-offset-clockShift)/(15*pixels));
      const [a,b]=target?[start,end]:dragBounds(start,end,kind,units);
      drag.proposal={date:target?target.dataset.dropDay:across?dayOf(hitDay):date,start:M.clock(a),minutes:b-a};
      drag.keepDate=!target&&hitDay?.closest('[data-timeline-pair]')?.dataset.timelinePair===dateForDOM(root);
      drag.canDrop=Boolean(target||across||hitDay===sourceDay);
      card.style.setProperty('--slot-y',`${Math.min(a,dayMinutes-15)*pixels}px`);
      card.style.setProperty('--slot-h',`${Math.max(15,b-Math.min(a,dayMinutes-15))*pixels}px`);
      card.querySelector('.slot-time').textContent=`${M.clock(a)}–${M.clock(b)}`;
    }
    function tick() {
      if(!drag) return;
      if(!drag.card.isConnected) { clear(); return; }
      const {scroll,x,y,target}=drag, rect=scroll.getBoundingClientRect();
      if(!target&&x>=rect.left&&x<=rect.right&&y>=rect.top&&y<=rect.bottom) {
        const speed=y<rect.top+28?-10:y>rect.bottom-28?10:0;
        if(speed) { scroll.scrollTop+=speed; position(); }
      }
      animation=requestAnimationFrame(tick);
    }
    function update(e) {
      drag.x=e.clientX; drag.y=e.clientY;
      if(!drag.moved&&Math.hypot(drag.x-drag.x0,drag.y-drag.y0)<6) return;
      if(!drag.moved) { drag.moved=true; drag.card.setAttribute('data-dragging',''); animation=requestAnimationFrame(tick); }
      position();
    }
    function clear() {
      cancelAnimationFrame(animation);
      const current=drag;
      drag=null;
      current.target?.removeAttribute('data-drop-active');
      if(current.moved) {
        const {card,start,end}=current, top=Math.min(start,dayMinutes-15);
        card.removeAttribute('data-dragging');
        card.style.setProperty('--slot-y',`${top*pixels}px`);
        card.style.setProperty('--slot-h',`${Math.max(15,end-top)*pixels}px`);
        card.querySelector('.slot-time').textContent=`${M.clock(start)}–${M.clock(end)}`;
      }
      if(current.handle.hasPointerCapture(current.id)) current.handle.releasePointerCapture(current.id);
      return current;
    }
    root.addEventListener('pointermove',e=>{ if(drag?.id===e.pointerId) update(e); });
    root.addEventListener('pointerup',e=>{
      if(drag?.id!==e.pointerId) return;
      update(e);
      const {card,moved,proposal,canDrop,keepDate}=clear();
      if(moved) { suppress=true; if(canDrop) onDrop(card.dataset.slot,proposal,keepDate); }
    });
    for(const type of ['pointercancel','lostpointercapture']) root.addEventListener(type,e=>{ if(drag?.id===e.pointerId) clear(); });
    root.addEventListener('click',e=>{
      if(suppress&&e.detail) { suppress=false; e.preventDefault(); e.stopPropagation(); }
    },true);
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&drag) { clear(); e.preventDefault(); }
    });
  }
  window.WorkspaceTimeline={render,shift,dateFor,captureScroll,mountScroll,samePlan,fields,readFields,review,mountDrag,deadlineInfo,planIcon};
})();
