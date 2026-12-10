(()=>{
  'use strict';
  const M=TaskModel,W=M.work,{esc,open}=TaskViews;
  const pad=n=>String(n).padStart(2,'0');
  function duration(ms){
    const n=Math.floor(Math.max(0,ms)/1000);
    return `${pad(Math.floor(n/3600))}:${pad(Math.floor(n/60)%60)}:${pad(n%60)}`;
  }
  function intervalDuration(ms){
    if(!Number.isFinite(ms)||ms<0)return '—';
    if(ms>0&&ms<1000)return '< 1 с';
    const n=Math.floor(ms/1000);
    const parts=[[Math.floor(n/86400),'дн.'],[Math.floor(n/3600)%24,'ч'],[Math.floor(n/60)%60,'мин.'],[n%60,'с']];
    return parts.filter(([value])=>value).map(([value,unit])=>`${value} ${unit}`).join(' ')||'0 с';
  }
  function intervalMark(start,end,now,style=''){
    const ms=(end??now)-start;
    return `<span${style?` class="${style}"`:''} title="Длительность интервала" data-interval-duration${end===null?` data-work-base="${ms}" data-work-anchor="${now}"`:''}>${esc(intervalDuration(ms))}</span>`;
  }
  function refreshIntervalFields(root,now=Date.now()){
    for(const output of root.querySelectorAll('[data-interval-start]')){
      const start=output.closest('form').elements.namedItem(output.dataset.intervalStart);
      const end=output.dataset.intervalEnd?output.closest('form').elements.namedItem(output.dataset.intervalEnd):null;
      output.textContent=intervalDuration((end?Date.parse(end.value):now)-Date.parse(start.value));
    }
  }
  const intervalField=(p,start,end)=>`<div class="work-interval-length">Длительность: <output data-interval-duration data-interval-start="${start}"${p.end===null?'':` data-interval-end="${end}"`}>${esc(intervalDuration((p.end??Date.now())-p.start))}</output></div>`;
  const date=at=>new Date(at).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'});
  const time=at=>new Date(at).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  function inputDate(at){
    if(at===undefined)return '';
    const d=new Date(at);
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${d.getMilliseconds()?`.${String(d.getMilliseconds()).padStart(3,'0')}`:''}`;
  }
  const statusIcons={ready:'M12 3v18m-6-6 6 6 6-6',running:'M8 5v14l11-7z',paused:'M7 5v14m10-14v14',done:'m5 12 4 4L19 6',cancelled:'M6 6l12 12M18 6 6 18',deleted:'M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6'};
  const statusBadge=(status,label=W.statuses[status])=>`<span class="work-status-badge work-status-${esc(status)}" data-work-status-badge="${esc(status)}" role="img" aria-label="${esc(label)}" title="${esc(label)}"><svg class="work-status-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${statusIcons[status]||statusIcons.ready}"/></svg><span>${esc(label)}</span></span>`;
  const clock=(s,now)=>`<time data-work-clock${s.status==='running'?` data-work-base="${W.elapsed(s,now)}" data-work-anchor="${now}"`:''}>${duration(W.elapsed(s,now))}</time>`;
  function stageDelayText(minutes){
    const days=Math.floor(minutes/1440),hours=Math.floor(minutes/60)%24,rest=minutes%60;
    return `Начало этапа просрочено · ${days?`${days} дн.${hours?` ${hours} ч` : ''}`:hours?`${hours} ч${rest?` ${rest} мин.`:''}`:`${rest} мин.`}`;
  }
  function refreshStageDelays(now){
    for(const mark of document.querySelectorAll('[data-stage-start-plan]')) {
      const delay=W.stageStartDelay({status:'ready',sessions:[],plan:Number(mark.dataset.stageStartPlan)},now);
      const text=delay?stageDelayText(delay):'';
      if(mark.textContent!==text)mark.textContent=text;
      mark.hidden=!delay;
    }
  }
  const controlLegend=[
    ['comment','Добавить комментарий','Сохраняет текст и время записи в истории этапа, не прерывая таймер.','M4 4h16v12H9l-5 4zM8 8h8M8 12h6'],
    ['add','Добавить этап','Создаёт этап с описанием и планом начала. Старт запускается вручную.','M12 5v14M5 12h14'],
    ['start','В работу',`Запускает учёт времени. Подсвечивается в «${M.stages.ready}» и при продолжении после паузы.`,'m8 5 12 7-12 7z'],
    ['pause','Пауза','Подсвечивается, пока таймер работает. Приостанавливает учёт времени.','M9 5v14m6-14v14'],
    ['request','Запросить данные','Приостанавливает этап и записывает, от кого ждём ответ.','M3 5h18v14H3zM3 6l9 7 9-7'],
    ['finish','Завершить','Предлагает записать краткий итог, затем закрывает этап и сохраняет фактическое время.','m5 12 4 4L19 6'],
    ['cancel','Отменить','Отменяет этап с сохранением учтённого времени.','M6 6l12 12M18 6 6 18'],
    ['delete-stage','Удалить этап','Удаляет этап вместе с его фактическим временем. В редакторе применяется при сохранении задачи.','M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7'],
    ['edit','Настроить','Открывает план начала, описание, ссылки и фактическое время.','m5 15 10-10 4 4L9 19H5zm8-8 4 4'],
    ['correct','Изменить время','Открывает фактический интервал для исправления.','M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z'],
    ['reset-stage','Вернуть этап в начало','Сбрасывает фактическое время и ожидание этапа.','M3 11a9 9 0 1 1 3 7M3 4v7h7'],
    ['reset-task','Вернуть задачу в начало','Сбрасывает работу по всем этапам и пересчитывает стадию по плану.','M3 11a9 9 0 1 1 3 7M3 4v7h7m5 3h5']
  ];
  const controls=Object.fromEntries(controlLegend.map(([key,label,,path])=>[key,{label,path}]));
  function controlIcon(op){
    return `<svg class="work-icon" data-tone="${op}" viewBox="0 0 24 24" aria-hidden="true"><path d="${controls[op].path}"/></svg>`;
  }
  function control(op,compact,label=controls[op].label,attrs='',key=op){
    return `<button type="button" class="work-control${compact?' work-control-icon':''}" data-work-op="${key}"
      aria-label="${esc(label)}" title="${esc(label)}" ${attrs}>${controlIcon(op)}${compact?'':`<span>${esc(op==='edit'?controls[op].label:label)}</span>`}</button>`;
  }
  const linkRow=({label='',url=''}={})=>`<div data-link-row><label>Название ссылки <input data-link-label maxlength="160" value="${esc(label)}" placeholder="Например, Jazz"></label><label>Адрес ссылки <input data-link-url type="url" maxlength="4096" value="${esc(url)}" placeholder="https://…"></label><button type="button" data-link-remove aria-label="Удалить ссылку">×</button></div>`;
  const linkEditor=(links=[],title='Ссылки')=>`<fieldset class="work-links-editor" data-link-editor><legend>${title}</legend><div data-link-rows>${links.map(linkRow).join('')}</div><button type="button" data-link-add>Добавить ссылку</button></fieldset>`;
  function linkValues(root){
    return [...root.querySelectorAll('[data-link-row]')].map(row=>({label:row.querySelector('[data-link-label]').value.trim(),url:row.querySelector('[data-link-url]').value.trim()})).filter(link=>link.label||link.url);
  }
  function linkList(links=[],title='Ссылки'){
    const unnamed=links.filter(link=>!link.label.trim()).length;
    let index=0;
    return links.length?`<section class="work-links"><h4>${title}</h4><ul>${links.map(({label,url})=>`<li><a href="${esc(M.linkUrl(url))}" target="_blank" rel="noopener noreferrer" title="Откроется в новой вкладке">${esc(label.trim()||(unnamed>1?`ссылка_${++index}`:'ссылка'))}</a></li>`).join('')}</ul></section>`:'';
  }
  function comments(s){
    return s.comments?.length?`<ol class="work-comments" aria-label="Комментарии этапа">${s.comments.map(({at,text})=>{
      const stamp=new Date(at);
      return `<li><time datetime="${stamp.toISOString()}">${stamp.toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'medium'})}</time><p>${esc(text)}</p></li>`;
    }).join('')}</ol>`:'';
  }
  function panel(t,mode='detail',expanded=false,lane='',people=[],saved=true){
    const id=esc(t.id), compact=mode==='board', editable=mode==='editor', now=Date.now();
    const all=W.items(t), today=W.dateKey(new Date(now));
    const started=all.some(s=>s.sessions.length);
    const projected=compact&&W.managed(t);
    const isContext=s=>projected&&W.stageLane(t,s,today,started,now)!==lane;
    const running=all.some(s=>!isContext(s)&&s.status==='running');
    const folders=compact?W.lanes(t,today,now):[];
    const archiveOnly=projected&&lane==='cancelled'&&folders.length>1;
    const begin=saved&&!t.deleted&&!t.workStages&&(t.stage==='ready'||t.stage==='inbox')
      ?`<div class="work-actions" data-work-mode="${mode}" data-work-task="${id}">${control('add',false,undefined,'','begin')}</div>`:'';
    const deletedTask=compact&&t.deleted?statusBadge('deleted','Задача удалена'):'';
    if(compact&&!all.length)return deletedTask||begin||`<div class="work-actions" data-work-mode="${mode}" data-work-task="${id}">${control('add',false)}</div>`;
    const actionSet={
      ready:['start','finish','cancel'],
      running:['pause','request','finish','cancel'],
      paused:['start','request','finish','cancel'],
      done:['start'],
      cancelled:['start']
    };
    function stageRow(s){
      const key=esc(s.id);
      const context=isContext(s);
      const preferred={running:'pause',paused:'start',ready:(!compact||lane==='ready')?'start':''}[s.status];
      const buttons=saved?[...(actionSet[s.status]||[])]:[];
      if(saved&&W.canResetStage(s))buttons.push('reset-stage');
      const stageControls=buttons.map(op=>{
        const label=op==='start'?{done:'Вернуть в работу',cancelled:'Вернуть в работу',paused:'Продолжить'}[s.status]:undefined;
        return control(op,compact,label,op===preferred?'data-work-primary':'');
      }).join('');
      const request=s.request?`<p class="work-hint">Ждём от ${esc(people.find(p=>p.id===s.request.person)?.name||'сотрудника')}: ${esc(s.request.text)}</p>`:'';
      const delay=W.stageStartDelay(s,now);
      const lateMark=!context&&s.status==='ready'&&!s.sessions.length&&s.plan!==undefined
        ?`<span class="work-stage-delay" data-stage-start-plan="${s.plan}"${delay?'':' hidden'}>${delay?stageDelayText(delay):''}</span>`:'';
      const outcome=!compact&&s.outcome?`<p class="work-hint"><strong>Итог этапа:</strong> <span>${esc(s.outcome)}</span></p>`:'';
      const remove=t.workStages?control('delete-stage',compact):'';
      const note=saved?control('comment',compact):'';
      const purge=saved&&(!compact||lane==='cancelled')&&mode!=='editor'&&['deleted','cancelled'].includes(s.status)?`<button type="button" class="task-delete-button" data-purge-stage="${key}" aria-label="Удалить этап окончательно: ${esc(s.title)}">${controlIcon('delete-stage')}Удалить окончательно</button>`:'';
      const actions=context?'':`<div class="work-actions">${s.status==='deleted'||t.deleted?'':`${stageControls}${note}${control('edit',compact,`Настроить этап: ${s.title}`)}${remove}`}${purge}</div>`;
      const sessions=!compact&&s.sessions.length?`<details class="work-sessions"><summary>Интервалы · ${s.sessions.length}</summary><ol>${s.sessions.map((p,i)=>`<li><span>${date(p.start)} → ${p.end===null?'идёт':date(p.end)}</span>${intervalMark(p.start,p.end,now)}${control('correct',false,undefined,`data-work-index="${i}"`)}</li>`).join('')}</ol></details>`:'';
      const history=!compact&&s.comments?.length?`<section aria-label="Комментарии этапа"><h4>Комментарии · ${s.comments.length}</h4>${comments(s)}</section>`:'';
      return `<article class="work-stage" data-work-status="${s.status}" data-work-stage="${key}"${context?' data-work-context':''}><header><strong>${esc(s.title)}</strong>${statusBadge(s.status)}${s.status==='deleted'?'':clock(s,now)}</header>${lateMark}${!compact&&s.description?`<p class="work-stage-description">${esc(s.description)}</p>`:''}${!compact?linkList(s.links,'Ссылки этапа'): ''}${request}${outcome}${s.plan!==undefined?`<small>Начало по плану: ${date(s.plan)}</small>`:''}${actions}${history}${sessions}</article>`;
    }
    const content=`<div class="work-panel" data-work-mode="${mode}" data-work-task="${id}">${compact?'':'<h3>Этапы работ</h3>'}
      ${!compact&&W.allFinished(t)?'<p class="work-hint"><strong>Все этапы завершены</strong></p>':''}
      ${editable?'<p class="work-hint">План начала определяет готовность этапа. Таймер запускается кнопкой «В работу».</p>':''}
      <div class="work-stage-list">${all.map(stageRow).join('')}</div>
      ${t.deleted||archiveOnly?'':`<div class="work-actions">${begin?'':control('add',compact)}${saved&&W.canResetTask(t)?control('reset-task',compact):''}</div>`}</div>`;
    const membership=folders.length>1?`<div class="work-lanes" aria-label="Колонки задачи">${folders.map(key=>`<span data-work-lane="${key}"${key===lane?' aria-current="true"':''}>${TaskViews.badge(key)}</span>`).join('')}</div>`:'';
    return deletedTask+membership+begin+(compact?`<details class="work-disclosure"${expanded||running||folders.length>1||(all.length>0&&(lane==='ready'||lane==='active'||projected&&lane!=='inbox'))?' open':''}><summary><span>Этапы работ</span> <small>· ${all.length}${running&&lane!=='waiting'?' · идёт работа':''}</small></summary>${content}</details>`:content);
  }
  function active(tasks){
    const now=Date.now();
    return W.runningStages(tasks).map(a=>`<div class="work-running" data-work-mode="active" data-work-task="${esc(a.t.id)}"><span title="${esc(`${a.t.title} · ${a.stage.title}`)}">В работе: ${open(a.t)} <span>· ${esc(a.stage.title)}</span></span>${clock(a.stage,now)}${control('pause',true,`Пауза: ${a.stage.title}`,`data-work-stage="${esc(a.stage.id)}"`)}</div>`).join('');
  }
  function sessionFields(s){
    if(!s?.sessions.length)return '';
    return `<fieldset class="work-edit-sessions"><legend>Фактическое время</legend>${s.sessions.map((period,i)=>`<fieldset class="work-edit-period"><legend>Интервал ${i+1}</legend><label>Фактическое начало<input name="sessionStart${i}" type="datetime-local" step="0.001" value="${inputDate(period.start)}" required></label>${period.end===null?'<p class="work-hint">Работа продолжается. Окончание запишется при паузе или завершении.</p>':`<label>Фактическое окончание<input name="sessionEnd${i}" type="datetime-local" step="0.001" value="${inputDate(period.end)}" required></label>`}${intervalField(period,`sessionStart${i}`,`sessionEnd${i}`)}</fieldset>`).join('')}</fieldset>`;
  }
  function agreementRow(picker){
    return `<fieldset data-agreement-new><legend>Новая договорённость</legend><label>Пункт<textarea rows="2" maxlength="${M.maxAgreementText}" data-agreement-text required></textarea></label><div class="agreement-people" role="group" aria-label="Исполнители">${picker}</div><div class="pills"><button type="button" data-agreement-person>Добавить участника</button><button type="button" data-agreement-remove>Убрать новый пункт</button></div></fieldset>`;
  }
  function protocol(agreements,people,editing=false){
    const names=new Map(people.map(p=>[p.id,p.name]));
    return `<section class="meeting-protocol" aria-label="Протокол встречи"><h4>Протокол встречи — договорённости</h4>${editing?'<p class="work-hint">Необязательно. Каждый новый пункт станет этапом общей задачи по итогам встречи.</p>':''}<ul class="meeting-agreements">${agreements.map(a=>`<li data-agreement-saved="${esc(a.id)}"${a.stage?' data-agreement-stage':''}><p>${esc(a.text)}</p><small>${esc(a.people.map(id=>names.get(id)||id).join(', '))}</small> ${TaskViews.badge(a.stage?W.stageLane(a.task,a.stage,W.dateKey(new Date())):a.task.stage)} ${editing?`<button type="button" data-agreement-remove>Удалить пункт и ${a.stage?'этап':'задачу'}</button>`:`<button type="button" data-open="${esc(a.task.id)}">Открыть задачу</button>`}</li>`).join('')}</ul>${editing?'<div data-agreement-rows></div><button type="button" data-agreement-add>Добавить договорённость</button>':''}</section>`;
  }
  function form(op,s,p,people=[],agreements){
    if(op==='comment')return `<form id="work-stage-form"><p class="work-hint">${esc(s.title)}</p>${comments(s)}<label>Текст комментария<textarea name="comment" rows="3" maxlength="${W.maxComment}" required></textarea></label><div class="pills"><button class="primary">Добавить комментарий</button><button type="button" data-work-close>Отмена</button></div></form>`;
    if(op==='finish'||agreements)return `<form id="work-stage-form">${s?`<p class="work-hint">${esc(s.title)}</p>`:''}${op==='finish'||op==='finish-meeting'?`<label>${s?'Краткий итог этапа':'Итог встречи'} <small>(необязательно)</small><textarea name="outcome" rows="3" maxlength="${W.maxOutcome}">${esc(s?s.outcome||'':p||'')}</textarea></label>`:''}${agreements?protocol(agreements,people,true):''}<div class="pills"><button class="primary">${op==='finish'?'Завершить этап':op==='finish-meeting'?'Завершить встречу':op==='cancel'?'Отменить этап':op==='delete-stage'?'Удалить этап':'Сохранить протокол'}</button><button type="button" data-work-close>Отмена</button></div></form>`;
    if(op==='request')return `<form id="work-stage-form"><label>От кого ждём<select name="person" required>${TaskViews.opt('','Выберите сотрудника',s.request?.person)}${people.map(person=>TaskViews.opt(person.id,person.name,s.request?.person)).join('')}</select></label><label>Какие данные нужны<input name="text" maxlength="1000" value="${esc(s.request?.text||'')}" required></label><button class="primary">Перевести этап в ожидание</button></form>`;
    if(op==='correct')return `<form id="work-stage-form"><label>Фактическое начало<input name="start" type="datetime-local" step="0.001" value="${inputDate(p.start)}" required></label>${p.end===null?'':`<label>Фактическое окончание<input name="end" type="datetime-local" step="0.001" value="${inputDate(p.end)}" required></label>`}${intervalField(p,'start','end')}<button class="primary">Сохранить время</button></form>`;
    return `<form id="work-stage-form"><label>Название этапа<input name="title" maxlength="150" required value="${esc(s?.title||'')}"></label><label>План начала этапа<input name="plan" type="datetime-local" value="${inputDate(s?.plan).slice(0,16)}"></label><label>Описание этапа<textarea name="description" rows="3" maxlength="${W.maxDescription}" placeholder="Что нужно сделать на этом этапе">${esc(s?.description||'')}</textarea></label>${linkEditor(s?.links,'Ссылки этапа')}${op==='edit'?sessionFields(s):''}<button class="primary">${['add','begin'].includes(op)?'Добавить этап':'Сохранить этап'}</button></form>`;
  }
  function day(rows=[],plans=[],now,showPlans=false){
    const total=rows.reduce((sum,x)=>sum+x.end-x.start,0), running=rows.filter(x=>x.running).length;
    const actual=rows.length?`<details class="work-day" open><summary>Фактическая работа · <time${running?` data-work-base="${total}" data-work-anchor="${now}" data-work-rate="${running}"`:''}>${duration(total)}</time>${running>1?' · сумма этапов':''}</summary><ol>${rows.map(({t,stage,start,end,running})=>`<li data-work-session><time>${time(start)}–${running?'сейчас':time(end)}</time> · ${intervalMark(start,running?null:end,now)} ${open(t)} <span>· ${esc(stage.title)}</span></li>`).join('')}</ol></details>`:'';
    const planned=plans.length?`<details class="work-day work-day-planned"${showPlans?' open':''}><summary>План начала этапов · ${plans.length}</summary><ol>${plans.map(({t,stage,label,at})=>`<li><time>${time(at)}</time> ${label}: ${open(t)} <span>· ${esc(stage.title)}</span></li>`).join('')}</ol></details>`:'';
    return actual+planned;
  }
  const buckets=[['early','Раньше'],['ontime','В срок'],['late','Позже'],['unplanned','Без плана']];
  function report(ctx,period='30',bucket='all',opened=false){
    const since=new Date(ctx.now);since.setHours(0,0,0,0);since.setDate(since.getDate()-(Number(period)-1));
    const {rows,elapsed}=W.stats(ctx.tasks,ctx.now,period==='all'?-Infinity:since.getTime());
    const category=d=>d===null?'unplanned':d<0?'early':d>0?'late':'ontime';
    const counts=Object.fromEntries(buckets.map(([key])=>[key,rows.filter(r=>category(r.delta)===key).length]));
    const delta=n=>n===null?'—':!n?'В срок':`${n<0?'Раньше':'Позже'} на ${Math.abs(n)>=1440?`${Math.floor(Math.abs(n)/1440)} дн. `:''}${Math.abs(n)%1440?`${Math.abs(n)%1440} мин`:''}`;
    return `<details id="work-report" class="panel"${opened?' open':''}><summary>Учёт рабочего времени</summary><div class="work-report-tools"><label>Период<select id="work-period">${[['7','7 дней'],['30','30 дней'],['90','90 дней'],['all','Всё время']].map(([v,label])=>TaskViews.opt(v,label,period)).join('')}</select></label><strong>Фактическая работа: ${duration(elapsed)}</strong></div><p class="work-hint">Сравниваем день первого фактического запуска задачи с её датой начала, а не с дедлайном. Нажмите категорию, чтобы увидеть задачи.</p><div class="work-buckets"><button type="button" data-work-bucket="all" aria-pressed="${bucket==='all'}">Все · ${rows.length}</button>${buckets.map(([key,label])=>`<button type="button" data-work-bucket="${key}" aria-pressed="${bucket===key}">${label} · ${counts[key]}<meter min="0" max="${Math.max(1,rows.length)}" value="${counts[key]}" aria-label="${label}"></meter></button>`).join('')}</div><div class="work-report-table"><table><thead><tr><th>Задача</th><th>Дата начала</th><th>Факт начала</th><th>Отклонение</th><th>Работа за период</th></tr></thead><tbody>${rows.filter(r=>bucket==='all'||bucket===category(r.delta)).sort((a,b)=>b.first-a.first).map(r=>`<tr><td>${open(r.t)}</td><td>${esc(r.t.startDate||'—')}</td><td>${date(r.first)}</td><td>${delta(r.delta)}</td><td>${duration(W.stats([r.t],ctx.now,period==='all'?-Infinity:since.getTime()).elapsed)}</td></tr>`).join('')||'<tr><td colspan="5">Нет задач в этой выборке</td></tr>'}</tbody></table></div></details>`;
  }
  window.ReliefWorkViews={controlLegend,controlIcon,refreshStageDelays,panel,active,form,protocol,agreementRow,day,report,duration,intervalDuration,intervalMark,refreshIntervalFields,linkRow,linkEditor,linkValues,linkList,statusBadge};
})();
