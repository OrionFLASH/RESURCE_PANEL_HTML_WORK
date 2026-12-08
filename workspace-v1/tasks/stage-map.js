/* Focused branches off each task; inter-task prerequisites are rendered separately. */
(function () {
  'use strict';
  const M=TaskModel, {esc,open,badge,short,empty,assignmentLabel}=TaskViews;
  const dateTime=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'});
  const pendingRequest=s=>s.status==='paused'?s.request:null;

  function edge(kind,label,direction='forward') {
    const readable=direction==='reverse'?'От человека к задаче: ':kind==='request'?'От этапа к человеку: ':kind==='stage'?'От задачи к этапу: ':'От задачи к человеку: ';
    return `<div class="stage-map-edge" data-map-edge="${kind}" data-map-direction="${direction}"><span class="sr">${readable}</span><span>${label}</span><span class="stage-map-arrow" aria-hidden="true"></span></div>`;
  }

  function personNode(p) {
    return `<details class="stage-map-node stage-map-person" data-map-person="${esc(p.id)}"><summary>${esc(p.name)}</summary><p>${esc(p.team||'Без команды')}${p.sigma?`<br>Сигма: ${esc(p.sigma)}`:''}${p.alpha?`<br>Альфа: ${esc(p.alpha)}`:''}</p></details>`;
  }

  function stageBranch(s,contacts) {
    const request=pendingRequest(s), contact=request&&contacts.get(request.person);
    const facts=[s.plan===undefined?'':`Начало по плану: ${dateTime.format(s.plan)}`,`Рабочие интервалы: ${s.sessions.length}`];
    const requestBranch=contact?`<div class="stage-map-request stage-map-branch">${edge('request','Запрос данных')}<div>${personNode(contact)}<p>${esc(request.text)}</p></div></div>`:request?`<p class="stage-map-facts">Запрос данных: ${esc(request.text)} · Контакт недоступен</p>`:'';
    return `<li class="stage-map-branch">${edge('stage','Этап работы')}<details class="stage-map-stage" data-map-stage="${esc(s.id)}"${request?' open':''}><summary class="stage-map-node"><strong>${esc(s.title)}</strong><small>${esc(M.work.statuses[s.status])}${request?' · ждёт данные':''}</small></summary>${s.description?`<p class="work-stage-description">${esc(s.description)}</p>`:''}${requestBranch}<p class="stage-map-facts">${esc(facts.filter(Boolean).join(' · '))}</p></details></li>`;
  }

  function taskLinks(t,contacts) {
    const links=[...new Set(M.senders(t))].map(id=>({id,kind:'sender',label:'Поставил задачу',direction:'reverse'}));
    for(const a of M.assignments(t)){
      const relation=a.kind==='wait'
        ?{kind:'response',label:a.status==='open'?'Ждём ответа':'Ответ получен',direction:'reverse'}
        :{kind:'assignment',label:'Поручение',direction:'forward'};
      links.push({...relation,id:a.person,text:assignmentLabel(a)});
    }
    return links.flatMap(({id,...link})=>contacts.has(id)?[{...link,contact:contacts.get(id)}]:[]);
  }

  function render({tasks,people,today}) {
    const contacts=new Map(people.map(p=>[p.id,p]));
    const groups=tasks.map(t=>{
      // The model also provides a placeholder for starting work. It is not a saved stage.
      const stages=t.workStages||[];
      return {t,stages,requests:stages.filter(pendingRequest).length,links:taskLinks(t,contacts)};
    }).sort((a,b)=>Number(Boolean(b.requests))-Number(Boolean(a.requests)));
    const firstBranch=groups.find(group=>group.stages.length||group.links.length);
    const nodes=groups.map(group=>{
      const {t,stages,requests,links}=group;
      const lanes=today?M.work.lanes(t,today):[t.stage];
      const branches=stages.map(s=>stageBranch(s,contacts)).concat(links.map(({kind,label,direction,contact,text})=>
        `<li class="stage-map-branch">${edge(kind,label,direction)}<div>${personNode(contact)}${text?`<p>${esc(text)}</p>`:''}</div></li>`)).join('');
      const counts=[stages.length?`этапы: ${stages.length}`:'',links.length?`связи с людьми: ${links.length}`:'',requests?`запросы данных: ${requests}`:''].filter(Boolean).join(' · ');
      return `<article class="stage-map-task" data-map-task="${esc(t.id)}"><header class="stage-map-node"><span class="stage-map-kind">Задача</span>${open(t)}<div>${lanes.map(badge).join('')}${t.startDate?`<small>Начало: <time datetime="${esc(t.startDate)}">${esc(short(t.startDate))}</time></small>`:''}</div></header>${branches?`<details class="stage-map-branches"${requests||group===firstBranch?' open':''}><summary>Связи · ${counts}</summary><ul role="list">${branches}</ul></details>`:'<p class="stage-map-facts">Нет этапов и связей с людьми.</p>'}</article>`;
    }).join('');
    return `<section class="panel map-paper stage-map" aria-labelledby="stage-map-title"><div class="section-head"><h2 id="stage-map-title">Задачи, этапы и люди</h2><span>Стрелки показывают направление связи. Раскройте ветку, этап или контакт для деталей.</span></div><div class="stage-map-grid">${nodes||empty()}</div></section>`;
  }

  window.TaskStageMap={render};
})();