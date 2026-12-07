/* Read-only previews: mouse and keyboard use the same tooltip. */
(function () {
  'use strict';
  const selector='[data-hover-hint],[data-hover-assignment],[data-calendar-day],[data-task],[data-task-key],[data-stat-pick],[data-drill]';
  const esc=TaskViews.esc;
  function mount(resolve) {
    const tip=document.createElement('div');
    tip.id='workspace-hover'; tip.className='workspace-hover'; tip.setAttribute('role','tooltip'); tip.hidden=true;
    document.body.append(tip);
    let active=null, timer, closeTimer, described;
    const blocksPreview=node=>node?.closest?.('.lane .work-disclosure')||node?.closest?.('.lane .ticket:has(.work-disclosure[open])');
    const clear=()=>{clearTimeout(timer);clearTimeout(closeTimer);};
    const hide=()=>{
      clear();
      if(described) {
        const ids=(described.getAttribute('aria-describedby')||'').split(/\s+/).filter(id=>id&&id!==tip.id);
        if(ids.length) described.setAttribute('aria-describedby',ids.join(' ')); else described.removeAttribute('aria-describedby');
      }
      described=null;active=null;tip.hidden=true;
    };
    function schedule(target,anchor=target) {
      if(!target||target.closest('[hidden]')) return;
      if(active===target&&!tip.hidden) {clearTimeout(closeTimer);return;}
      hide();active=target;
      timer=setTimeout(()=>{
        if(!target.isConnected||!target.getClientRects().length||target.closest('[data-dragging]')||blocksPreview(target)){hide();return;}
        const content=resolve(target);
        if(!content){hide();return;}
        const host=[...document.querySelectorAll('dialog[open]')].find(d=>d.contains(target))||document.body;
        if(tip.parentNode!==host) host.append(tip);
        tip.innerHTML=content;tip.hidden=false;
        const r=anchor.getBoundingClientRect(), box=tip.getBoundingClientRect(), gap=6;
        const left=Math.max(gap,Math.min(r.left,innerWidth-box.width-gap));
        const candidate=r.bottom+gap+box.height<=innerHeight?r.bottom+gap:r.top-gap-box.height;
        const top=Math.max(gap,Math.min(candidate,innerHeight-box.height-gap));
        tip.style.left=`${left}px`;tip.style.top=`${top}px`;
        if(target.matches('button,input,select,summary,textarea')) {
          described=target;
          const old=target.getAttribute('aria-describedby');
          target.setAttribute('aria-describedby',old?`${old} ${tip.id}`:tip.id);
        }
      },280);
    }
    const targetOf=node=>node?.closest?.(selector);
    const outside=()=>{clearTimeout(timer);clearTimeout(closeTimer);closeTimer=setTimeout(hide,180);};
    document.addEventListener('pointerover',e=>{
      if(e.pointerType==='touch'||e.buttons||tip.contains(e.target))return;
      if(blocksPreview(e.target)){hide();return;}
      const target=targetOf(e.target);
      if(target) schedule(target,target.matches('[data-task-key]')?target.querySelector('.task-title')||target:target);
    });
    document.addEventListener('pointerout',e=>{
      if(e.pointerType==='touch'||!active||tip.contains(e.relatedTarget))return;
      if(active.contains(e.target)&&!active.contains(e.relatedTarget)) outside();
    });
    tip.addEventListener('pointerenter',()=>clearTimeout(closeTimer));
    tip.addEventListener('pointerleave',e=>{if(!active?.contains(e.relatedTarget))outside();});
    document.addEventListener('focusin',e=>{
      if(blocksPreview(e.target)){hide();return;}
      const target=targetOf(e.target);
      if(target===e.target&&target.matches(':focus-visible'))schedule(target);
    });
    document.addEventListener('focusout',e=>{if(active===e.target)hide();});
    document.addEventListener('pointerdown',e=>{if(e.target.closest('[data-slot]')) hide();},true);
    document.addEventListener('click',hide,true);
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&active){const visible=!tip.hidden;hide();if(visible){e.preventDefault();e.stopPropagation();}}},true);
    window.addEventListener('scroll',hide,true);
    window.addEventListener('resize',hide);
    window.addEventListener('blur',hide);
    return hide;
  }
  const detail=(title,body)=>`<div class="hover-title">${esc(title)}</div>${body}`;
  const excerpt=text=>{const s=text.trim().replace(/\s+/g,' ');return s.length>115?s.slice(0,112)+'…':s;};
  function task(t,ctx) {
    const {badge,dueMark,signals}=TaskViews, rows=TaskModel.assignments(t);
    const next=excerpt(t.next||'');
    return detail(t.title,`<div class="hover-meta">${badge(t.stage)} ${dueMark(t,signals(t,ctx))}${t.priority==='high'?'<span class="task-urgent">↑ Срочная</span>':''}</div>${t.plan?`<p>План: ${esc(TaskModel.planLabel(t.plan))}</p>`:''}${t.project?`<p>Проект: ${esc(t.project)}</p>`:''}${next?`<p><strong>Следующий шаг:</strong> ${esc(next)}</p>`:''}${rows.length?`<p>Открытых поручений: ${rows.filter(a=>a.status==='open').length} из ${rows.length}</p>`:''}<small>Нажмите, чтобы открыть задачу</small>`);
  }
  function assignment(a,t,ctx) {
    const {assignmentLabel,assignmentFacts}=TaskViews;
    return detail(excerpt(assignmentLabel(a)),`<div class="hover-meta">${assignmentFacts(a,ctx.today,ctx.people.find(p=>p.id===a.person)?.name)}</div><p>Задача: ${esc(excerpt(t.title))}</p><p>${a.kind==='wait'?'Ожидание ответа или результата':'Поручение отправлено'}</p>`);
  }
  function date(d,ctx) {
    const {badge,assignmentLabel}=TaskViews;
    const {items,delegated}=WorkspaceCalendar.records(d,ctx), done=ctx.ui.calendarBasis==='done';
    const byId=new Map(ctx.people.map(p=>[p.id,p.name]));
    const cards=items.slice(0,3).map(t=>`<li class="hover-item"><span>${esc(excerpt(t.title))}</span>${done?'<span class="badge done"><i></i>Завершена</span>':badge(t.stage)}</li>`);
    const orders=delegated.slice(0,3).map(([,a])=>`<li class="hover-item"><span>${esc(excerpt(assignmentLabel(a)))}${byId.has(a.person)?` <small>· ${esc(byId.get(a.person))}</small>`:''}</span><span class="badge ${a.status==='done'?'done':'waiting'}"><i></i>${a.status==='done'?'Выполнено':'Поручение'}</span></li>`);
    const shown=cards.length&&orders.length?[cards[0],orders[0],cards[1]||orders[1]].filter(Boolean):[...cards,...orders].slice(0,3);
    const rest=items.length+delegated.length-shown.length;
    const byDue=!ctx.ui.calendarBasis||ctx.ui.calendarBasis==='due';
    const overdue=byDue?items.filter(t=>t.stage!=='done'&&d<ctx.today).length+delegated.filter(([,a])=>a.status==='open'&&d<ctx.today).length:0;
    return detail(WorkspaceCalendar.dateTitle(d),`<div class="hover-meta"><strong>${done?'Завершений':'Задач'}: ${items.length}</strong>${byDue?`<strong>Поручений: ${delegated.length}</strong>`:''}${overdue?`<span class="task-deadline" data-deadline="overdue">Просрочено: ${overdue}</span>`:''}</div>${shown.length?`<ul>${shown.join('')}</ul>`:'<p>На эту дату записей нет.</p>'}${rest?`<small>Ещё ${rest} · нажмите дату для полного списка</small>`:shown.length?'<small>Нажмите дату для полного списка</small>':''}`);
  }
  window.WorkspaceHover={mount,detail,task,assignment,date};
})();
