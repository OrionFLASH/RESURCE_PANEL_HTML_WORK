/* The task → work stage → person branch of the dependency map. */
(function () {
  'use strict';
  const M=TaskModel, {esc,open,badge,short,empty,assignmentLabel}=TaskViews;

  function render({tasks,people,today}) {
    const contacts=new Map(people.map(p=>[p.id,p]));
    function person(id) {
      const p=contacts.get(id);
      if(!p) return '<span>Контакт недоступен</span>';
      return `<details class="stage-map-person" data-map-person="${esc(id)}"><summary>${esc(p.name)}</summary><p>${esc(p.team||'Без команды')}${p.sigma?`<br>Сигма: ${esc(p.sigma)}`:''}${p.alpha?`<br>Альфа: ${esc(p.alpha)}`:''}</p></details>`;
    }
    const arrow='<span class="stage-map-arrow" aria-hidden="true">→</span>';
    const relation=(label,id,text='')=>`<div class="stage-map-relation"><span>${esc(label)}</span>${arrow}${person(id)}${text?`<p>${esc(text)}</p>`:''}</div>`;
    const waiting=s=>s.status==='paused'&&s.request;
    const groups=tasks.map(t=>{
      const stages=M.work.items(t);
      return {t,stages,requests:stages.filter(waiting).length};
    }).sort((a,b)=>Number(Boolean(b.requests))-Number(Boolean(a.requests)));
    const nodes=groups.map(({t,stages,requests})=>{
      const senders=M.senders(t), assignments=M.assignments(t);
      const stageNodes=stages.map(s=>{
        const request=waiting(s);
        return `<li><details class="stage-map-stage" data-map-stage="${esc(s.id)}"${request?' open':''}><summary><strong>${esc(s.title)}</strong> <small>${esc(M.work.statuses[s.status])}${request?' · ждёт данные':''}</small></summary>${request?relation('Запрос данных этапа',request.person,request.text):'<p class="stage-map-no-request">У этапа нет открытого запроса данных.</p>'}</details></li>`;
      }).join('');
      const taskLinks=senders.map(id=>relation('Поставил задачу',id)).concat(assignments.map(a=>relation(a.kind==='wait'?(a.status==='open'?'Ждём ответа по задаче':'Ответ по задаче получен'):'Поручение по задаче',a.person,assignmentLabel(a)))).join('');
      const lanes=today?M.work.lanes(t,today):[t.stage];
      return `<article class="map-node stage-map-task" data-map-task="${esc(t.id)}"><header>${open(t)}${lanes.map(badge).join('')}${t.startDate?`<small>Начало: <time datetime="${esc(t.startDate)}">${esc(short(t.startDate))}</time></small>`:''}</header><details class="stage-map-branches"${requests?' open':''}><summary>Этапы · ${stages.length}${requests?` · запросы данных: ${requests}`:''}</summary><ul aria-label="Этапы работы">${stageNodes}</ul>${taskLinks?`<details class="stage-map-task-people"><summary>Люди, связанные с задачей</summary>${taskLinks}</details>`:''}</details></article>`;
    }).join('');
    return `<section class="panel map-paper stage-map" aria-labelledby="stage-map-title"><div class="section-head"><h2 id="stage-map-title">Задачи, этапы и люди</h2><span>Раскройте этап или контакт, чтобы увидеть детали</span></div><div class="stage-map-grid">${nodes||empty()}</div></section>`;
  }

  window.TaskStageMap={render};
})();