/* Workspace views over the same records. All dynamic text goes through esc. */
(function () {
  'use strict';
  const { stages, DAY, day, assignments, senders } = TaskModel;
  const entries = Object.entries(stages);
  const defaultMapStages=()=>new Set(entries.map(([id])=>id).filter(id=>id!=='done'&&id!=='cancelled'));
  const mapStageMatches=(t,{today,now,ui})=>TaskModel.work.lanes(t,today,now).some(id=>(ui.mapStages??defaultMapStages()).has(id));
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  const short = date => date ? new Date(`${date}T12:00`).toLocaleDateString('ru-RU', { day:'numeric', month:'short' }) : '—';
  const definitions = [
    ['board','▥','Канбан','Откройте карточку для просмотра. Стадия меняется в редакторе.'],


    ['timeline','◷','Лента дня','Смотрите даты начала задач, планы этапов и фактическое время.'],
    ['calendar','▦','Календарь','Сроки и завершения на одной шкале: от подробной недели до обзора года.'],
    ['map','⌘','Карта зависимостей','Посмотрите, какая задача зависит от ответа или результата другой.'],

    ['people','♙','Люди и поручения','Выберите человека и посмотрите, что он поручил, что ему отправлено и чего от него ждут.']
  ];
  const badge = stage => `<span class="badge ${stage}"><i></i>${stages[stage]}</span>`;
  const stagePaths={
    inbox:'M2 7l2-4h8l2 4v6H2z M2 8h4l1 2h2l1-2h4',
    ready:'M3 4h10v10H3z M5 2v3m6-3v3M3 7h10 M7 10h2',
    active:'M5 3l8 5-8 5z',
    waiting:'M6 4v8m4-8v8',
    done:'M3 8l3 3 7-7',
    cancelled:'M4 4l8 8m0-8-8 8'
  };
  const stageIcon=id=>`<svg class="stage-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="${stagePaths[id]}"/></svg>`;
  const ticketStages=(ids,current)=>ids.map(id=>`<span class="ticket-stage ${id}" data-work-lane="${id}"${id===current?' aria-current="true"':''}>${stageIcon(id)}${stages[id]}</span>`).join('');
  const open = (t, text = t.title) => `<button class="task-title" type="button" data-task="${esc(t.id)}">${esc(text)}</button>`;

  const empty = text => `<p class="empty">${text || 'Нет задач в этой выборке.'}</p>`;
  const heading = (title, text = '') => `<div class="section-head"><h2>${title}</h2>${text ? `<span>${text}</span>` : ''}</div>`;
  const dateContext=()=>{const now=Date.now();return {now,today:day(now-new Date(now).getTimezoneOffset()*60000)};};
  const defaultChannels=Object.fromEntries(TaskModel.channelEntries().map(row=>[row.id,row]));
  const channel=(t,ctx)=>Object.hasOwn(ctx?.channelMap??defaultChannels,t.source)?(ctx?.channelMap??defaultChannels)[t.source]:{name:'—',icon:'·'};
  const tint=row=>/^#[\da-f]{6}$/i.test(row.color)?` style="--source-color:${row.color}"`:'';
  const source=(t,ctx)=>{const row=channel(t,ctx);return `<span class="task-source" data-source="${esc(t.source)}" title="${esc(row.name)}"${tint(row)}><span aria-hidden="true">${esc(row.icon)}</span> ${esc(row.name)}</span>`;};
  function signals(t,{today,now}=dateContext()) {
    const closed=['done','cancelled'].includes(t.stage);
    const due=TaskModel.taskDue(t), delta=due?(Date.parse(due)-Date.parse(today))/DAY:null;
    const deadline=!closed&&delta!==null&&delta<0?'overdue':!closed&&delta===0?'today':!closed&&delta!==null&&delta<=2?'soon':'normal';
    const end=closed?t.events.reduce((last,e)=>e.kind==='move'&&e.to==='done'?Math.max(last,e.at):last,t.created):now;
    const age=Math.max(0,Math.floor((end-t.created)/DAY));
    return {due,deadline,age,closed,band:age>=14?'old':age>=7?'aging':age>=3?'steady':'fresh',late:-delta};
  }
  const dueMark=(t,s)=>`<span class="task-deadline" data-deadline="${s.deadline}" title="${s.due?'Срок: '+short(s.due):'Срок не назначен'}">${s.deadline==='overdue'?`! Просрочено · ${s.late} дн.`:s.deadline==='today'?'◷ Сегодня':s.due?`◷ ${short(s.due)}`:'Без срока'}</span>`;
  const ageMark=s=>`<span class="task-age" data-age="${s.band}" title="${s.closed?'От создания до последнего закрытия':'С момента создания'}: ${s.age} дн."><span class="age-meter" aria-hidden="true"><i></i><i></i><i></i><i></i></span>${s.age===0?'&lt;1':s.age} дн.</span>`;
  const high=(t,ctx)=>t.priority==='high'?`<span class="task-urgent"><span aria-hidden="true">↑</span> <span>${esc(ctx?.priorityNames?.high??'Срочная')}</span></span>`:'';
  const assignmentKinds={sent:'Кому отправлено',wait:'От кого ждём'};
  const assignmentLabel=a=>a.text.trim()||assignmentKinds[a.kind];
  const assignmentFacts=(a,today,name='')=>`<span class="assignment-facts" data-status="${a.status}">${name?`<span>${esc(name)}</span> · `:''}<span>${a.status==='done'?'Выполнено':'Открыто'}</span> · ${a.due?`<time datetime="${a.due}">${short(a.due)}</time>`:'Без срока'}${a.status==='open'&&a.due&&a.due<today?' · <strong>Просрочено</strong>':''}</span>`;
  const assignmentCount=rows=>`${rows.filter(a=>a.status==='open').length} из ${rows.length} открыто`;
  const assignmentSummary=t=>{
    const rows=assignments(t);
    return rows.length?`<small class="assignment-summary">Поручения: ${assignmentCount(rows)}</small>`:'';
  };
  function ticketAssignments(t,{peopleNames,today}) {
    const rows=assignments(t);
    if(!rows.length) return '';
    const list=items=>`<ul class="assignment-rows" role="list">${items.map(a=>`<li data-hover-assignment="${rows.indexOf(a)+1}"><span>${esc(assignmentLabel(a))}</span>${assignmentFacts(a,today,peopleNames.get(a.person))}</li>`).join('')}</ul>`;
    const rest=rows.slice(3);
    return `<div class="ticket-assignments"><strong aria-label="Поручения: ${assignmentCount(rows)}">${assignmentCount(rows)}</strong>${list(rows.slice(0,3))}${rest.length?`<details><summary>Ещё поручений: ${rest.length}</summary>${list(rest)}</details>`:''}</div>`;
  }
  const card=(t,ctx,actions='',lane='',folders=[])=>{
    const s=signals(t,ctx);
    const delay=ctx.startDelay||0, reminder=TaskModel.reminderDate(t);
    const project=esc(t.project||'Без проекта');
    const reminderMark=reminder&&!s.closed?`<span class="ticket-reminder" role="img" aria-label="Напоминание: ${short(reminder)}" title="Напоминание: ${short(reminder)}">${TaskModel.reminderIcon}</span>`:'';
    const channelMark=source(t,ctx);
    const meta=lane?`<span class="ticket-project" title="${project}">${project}</span><div class="ticket-meta-end"><div class="ticket-stages" aria-label="Колонки задачи" role="group">${ticketStages(folders,lane)}</div><div class="ticket-origin">${channelMark}${reminderMark}</div></div>`:`<span>${project}</span>${channelMark}${reminderMark}`;
    return `<article class="ticket" data-task-key="${esc(t.id)}" data-source="${t.source}" data-risk="${s.deadline}"${delay?` data-start-overdue="${delay}"`:''}><div class="ticket-meta">${meta}</div>${open(t)}${delay?`<div class="task-start-delay" title="Дата начала: ${short(t.startDate)}. Ни один этап не запущен.">Начало просрочено · ${delay} дн.</div>`:''}${t.next ? `<p>${esc(t.next)}</p>` : ''}<div class="ticket-signals">${high(t,ctx)}${t.priority!=='high'&&(ctx.priorityNames?.[t.priority]||!Object.hasOwn(TaskModel.priorities,t.priority))?`<span class="task-priority-label">${esc(ctx.priorities?.find(([id])=>id===t.priority)?.[1]||'')}</span>`:''}${dueMark(t,s)}${ageMark(s)}</div>${ctx.peopleNames?ticketAssignments(t,ctx):''}${t.files.length?`<footer><span>Вложений: ${t.files.length}</span></footer>`:''}${actions}</article>`;
  };
  const compact=(t,ctx)=>{
    const row=channel(t,ctx), s=signals(t,ctx), labels=[row.name,t.priority==='high'?(ctx?.priorities?.find(([id])=>id==='high')?.[1]||'срочная'):'',s.deadline==='overdue'?`просрочено ${s.late} дн.`:'',`возраст ${s.age} дн.`].filter(Boolean).join(' · ');
    return `<div class="calendar-task" data-source="${esc(t.source)}" data-risk="${s.deadline}"${tint(row)}><button type="button" data-task="${esc(t.id)}"><span class="sr">${esc(labels)}. </span><span aria-hidden="true" class="calendar-task-code">${esc(row.icon)}</span><span class="calendar-task-title">${esc(t.title)}</span>${s.deadline==='overdue'?'<b aria-hidden="true">!</b>':t.priority==='high'?'<b aria-hidden="true">↑</b>':''}</button></div>`;
  };
  const taskFacts=(t,ctx)=>{const s=signals(t,ctx);return `<span class="task-facts">${source(t,ctx)}${high(t,ctx)}${dueMark(t,s)}${ageMark(s)}</span>`;};
  const legend=ctx=>`<div class="task-legend"><span>Источник</span>${Object.keys(ctx?.channelMap??defaultChannels).map(key=>source({source:key},ctx)).join('')}${high({priority:'high'},ctx)}<span class="task-deadline" data-deadline="overdue">! Просрочена</span><span class="task-legend-age">Возраст: 0–2 / 3–6 / 7–13 / 14+ дн.</span></div>`;
  const stagesStrip = (className = '') => `<div class="stage-strip ${className}">${entries.map(([id,label]) => `<button type="button" class="${id}" data-stage="${id}" data-filter-stage="${id}"><i></i>${label}</button>`).join('')}</div>`;
  const list = (tasks, line = () => '', ctx=dateContext()) => tasks.length ? tasks.map(t => `<article class="line"><div>${open(t)}${taskFacts(t,ctx)}${line(t)}</div>${badge(t.stage)}</article>`).join('') : empty();
  const assignmentList=(rows,{today},peopleNames)=>rows.length?`<ul class="assignment-list" role="list">${rows.map(([t,a])=>{
    const i=assignments(t).findIndex(row=>row===a||(a.stageId?row.stageId===a.stageId&&row.person===a.person:!row.stageId&&!Object.hasOwn(t,'assignments')&&row.kind===a.kind));
    return `<li data-task-key="${esc(t.id)}" data-hover-assignment="${i+1}"><strong>${esc(assignmentLabel(a))}</strong>${assignmentFacts(a,today,peopleNames?.get(a.person))}<div class="assignment-parent">Задача: ${open(t)}</div></li>`;
  }).join('')}</ul>`:empty('Нет поручений в этой выборке.');

  const opt = (id, label, chosen) => `<option value="${esc(id)}"${id === chosen ? ' selected' : ''}>${esc(label)}</option>`;

  function weekDays(today, offset = 0) {
    const date = new Date(`${today}T12:00Z`), monday = date.getTime() - ((date.getUTCDay()+6)%7)*DAY + offset*7*DAY;
    return Array.from({length:7},(_,i)=>day(monday+i*DAY));
  }
  const states = {
    board(ctx) {
      const {tasks,ui}=ctx;
      const {sortOptions,orders}=WorkspaceBoardFilters;
      const cardContext={...ctx,peopleNames:new Map(ctx.people.map(p=>[p.id,p.name]))};
      const membership=new Map(tasks.map(t=>[t,TaskModel.work.lanes(t,ctx.today,ctx.now)]));
      const lanes=entries.filter(([id])=>!['done','cancelled'].includes(id)||ui.shownLanes.has(id)||(id==='cancelled'&&ctx.filterCancelled));
      return `<div class="board">${lanes.map(([id,label])=>{
        const set=tasks.filter(t=>membership.get(t).includes(id)), limit=ui.laneLimits?.[id] || 12, order=ui.laneSort?.[id]||(id==='inbox'?'new':'manual');
        if(orders[order]) set.sort(orders[order]);
        const chunk=set.slice(0,limit);
        const selected=set.slice(limit).find(t=>t.id===ui.boardSelection?.id);
        const ticket=t=>card(t,id==='ready'?{...cardContext,startDelay:TaskModel.work.startDelay(t,ctx.today)}:cardContext,ReliefWorkViews.panel(t,'board',ui.workOpen?.has(t.id),id,ctx.people),id,membership.get(t));
        return `<section class="lane ${id}" data-stage="${id}"><div class="lane-title">${stageIcon(id)}<h2>${label}</h2><span>${set.length}</span>${id==='inbox'?'<button type="button" data-add-stage="inbox" aria-label="Создать задачу во входящих">+</button>':''}</div><select class="lane-sort" data-lane-sort="${id}" aria-label="Сортировка: ${label}">${Object.entries(sortOptions).map(([key,text])=>opt(key,text,order)).join('')}</select><div class="lane-cards">${chunk.map(ticket).join('')||empty('На этой стадии пока нет задач.')}${set.length>limit?`<button type="button" class="more-lane" data-more-lane="${id}">Показать ещё · осталось ${set.length-limit}</button>`:''}${selected?`<div data-selection-extra>${ticket(selected)}</div>`:''}</div></section>`;
      }).join('')}</div>`;
    },


    timeline:ctx=>WorkspaceTimeline.render(ctx),
    calendar:ctx=>WorkspaceCalendar.render(ctx),
    map(ctx) {
      const filterContext={...ctx,ui:{...ctx.ui,mapStages:ctx.ui.mapStages??defaultMapStages()}};
      const tasks=ctx.tasks.filter(t=>mapStageMatches(t,filterContext));
      const byId=new Map(ctx.all.filter(t=>mapStageMatches(t,filterContext)).map(t=>[t.id,t]));
      const edges=tasks.filter(t=>byId.has(t.depends)).map(t=>[byId.get(t.depends),t]);
      const node=t=>`<div class="map-node">${badge(t.stage)}${open(t)}${taskFacts(t,ctx)}${assignmentSummary(t)}</div>`;

      const meetingLinks=tasks.filter(t=>!t.deleted&&t.meetingOrigin&&byId.has(t.meetingOrigin.taskId)).map(t=>[byId.get(t.meetingOrigin.taskId),t]);
      const names=new Map(ctx.people.map(p=>[p.id,p.name])), W=TaskModel.work;
      const stageList=(t,label)=>{
        const agreements=new Map(TaskModel.followupAgreements(t).map(a=>[a.id,a]));
        const items=W.items(t).filter(s=>s.status!=='deleted');
        return items.length?`<p><strong>${label}</strong></p><ol class="meeting-agreements">${items.map(s=>{
          const a=agreements.get(s.id);
          return `<li><span>${esc(s.title)}</span> ${badge(W.stageLane(t,s,ctx.today))}${a?` <small>${esc(a.people.map(id=>names.get(id)||id).join(', '))}</small>`:''}</li>`;
        }).join('')}</ol>`:'';
      };
      const protocols=meetingLinks.length?`<section class="panel map-paper" aria-label="Поручения по протоколам встреч">${heading('Поручения по протоколам встреч','Связь с исходной встречей не блокирует работу')}${meetingLinks.map(([p,t])=>`<div class="map-row" data-meeting-link="${esc(t.id)}"><div class="map-node">${badge(p.stage)}${open(p)}${stageList(p,'Этапы встречи')}</div><span class="map-edge">→<small>Договорённости из протокола</small></span><div class="map-node">${badge(t.stage)}${open(t)}${stageList(t,'Этапы по итогам встречи')}${t.meetingOrigin.text?`<p>${esc(t.meetingOrigin.text)}</p>${assignmentSummary(t)}`:''}</div></div>`).join('')}</section>`:'';
      return `${TaskStageMap.render({...ctx,tasks})}${protocols}<section class="panel map-paper">${heading('Зависимости задач','Клик по узлу открывает карточку')}<div class="map-labels"><span>СНАЧАЛА</span><span>ПОСЛЕ ЭТОГО</span></div>${edges.map(([p,t])=>`<div class="map-row">${node(p)}<button class="map-edge" data-drill="${esc(`edge|${p.id}|${t.id}`)}" aria-label="Разобрать зависимость"><svg viewBox="0 0 90 24" aria-hidden="true"><path d="M2 12H82 M74 4L82 12L74 20" fill="none" stroke="currentColor" stroke-width="2"/></svg><span>${p.stage === 'done' ? 'разблокировано' : 'зависит'}</span></button>${node(t)}</div>`).join('') || empty('Нет зависимостей между задачами выбранных стадий.')}</section><section class="panel">${heading('Без указанной зависимости')}${list(tasks.filter(t=>!t.depends&&!(t.deleted&&t.meetingOrigin)).slice(0,8),assignmentSummary,ctx)}</section>`;
    },

    people(ctx) {
      const {people,ui}=ctx, tasks=ctx.tasks.filter(t=>!(t.deleted&&t.meetingOrigin));
      const selected = people.find(p=>p.id === ui.person) || people[0];
      const section=(label,html)=>`<section aria-label="${label}">${heading(label)}${html}</section>`;
      const teamTasks=selected?tasks.filter(t=>TaskModel.teamMembers(t).includes(selected.id)):[];
      const detail=selected?`${heading(esc(selected.name),esc(selected.team))}<div class="address-book"><span>Сигма <strong>${esc(selected.sigma || '—')}</strong></span><span>Альфа <strong>${esc(selected.alpha || '—')}</strong></span>${selected.email?`<span>Прежний адрес <strong>${esc(selected.email)}</strong></span>`:''}</div>${section('Поставил задачи',list(tasks.filter(t=>senders(t).includes(selected.id)),undefined,ctx))}${teamTasks.length?section('Участвует в задачах',list(teamTasks,undefined,ctx)):''}${[['sent','Ему отправлено'],['wait','От него ждём']].map(([kind,label])=>section(label,assignmentList(tasks.flatMap(t=>assignments(t).filter(a=>a.person===selected.id&&a.kind===kind).map(a=>[t,a])),ctx))).join('')}`:empty();
      return `<div class="people-split"><section class="panel"><div class="section-head"><h2>Справочник <small>${people.length}</small></h2></div>${people.map(p=>`<div class="person-entry"><button class="person-row" data-person="${esc(p.id)}" aria-pressed="${p === selected}"><span class="avatar">${esc(p.name.split(' ').slice(0,2).map(s=>s[0]).join(''))}</span><span><strong>${esc(p.name)}</strong><small>${esc(p.team || 'Без команды')}</small></span></button></div>`).join('') || empty('Добавьте сотрудника в настройках задач.')}</section><section class="panel person-detail">${detail}</section></div>`;
    }
  };
  const examples = {
    board: ['От обращения до результата', 'Сверку доступов можно взять в работу, а памятка уже зависит от ответа поддержки.', 'demo-1', 'Открыть сверку'],


    timeline: ['Плотное утро', 'Сверьте запланированные этапы и фактическое время работы.', 'archive-0-2', 'Карточка задачи'],
    calendar: ['Задачи и поручения на календаре', 'Отчёт стоит на сегодня. Нажмите дату для списка, а чтобы изменить срок, откройте родительскую задачу и перейдите в редактор.', 'demo-3', 'Карточка отчёта'],
    map: ['Одна задача держит другую', 'Пока Илья не подтвердит права, памятку не выпустить. Проверка каталога, напротив, уже разблокировала обновление ссылок.', 'edge|demo-4|demo-9', 'Показать связку'],

    people: ['У Анны сразу три роли', 'Анна ставит задачи по панели, получает запрос на проверку списка и отвечает за список наблюдателей.', 'p1', 'Выбрать Анну']
  };
  function example(view, sandbox, tasks) {
    const [title,text,target,label] = examples[view];
    const [data,value] = view === 'map' ? ['drill', target] : view === 'people' ? ['person',target] : ['task',target];
    const known = data === 'task' ? tasks.some(t=>t.id===target) : view !== 'map' || target.split('|').slice(1).every(id=>tasks.some(t=>t.id===id));
    return `<div><span class="kicker">${sandbox ? 'ДЕМОПРОГОН · ТОЛЬКО В ЭТОЙ ВКЛАДКЕ' : 'ДЕМОНСТРАЦИОННЫЙ СЦЕНАРИЙ'}</span><strong>${title}</strong><p>${text}</p></div>${known ? `<button data-${data}="${value}">${label} →</button>` : ''}`;
  }
  window.TaskViews = { definitions, esc, opt, badge, stageIcon, dueMark, signals, open, high, source, card, compact, stagesStrip, list, empty, short, example, legend, weekDays, assignmentLabel, assignmentFacts, assignmentList, defaultMapStages, mapStageMatches, render: (id, context) => `<div class="layout" data-layout="${id}">${states[id](context)}${id==='people' ? stagesStrip('footer-stages') : ''}</div>` };
})();
