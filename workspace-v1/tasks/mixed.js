/* Unified analytics: report data and drill-down stay keyed by report ID. */
(function () {
  'use strict';
  const V=TaskViews;
  const sections=[['board','Движение задач'],['projects','Проекты и риски'],['calendar','Сроки и нагрузка'],['map','Зависимости'],['people','Люди и источники']];
  function dashboard(context,project,opened,report) {
    const {tasks,today,all}=context;
    const projects=[...new Set(all.map(t=>t.project||'Без проекта'))].sort((a,b)=>a.localeCompare(b,'ru'));
    const filter=`<div class="dashboard-filter"><label>Проект для всех отчётов<select id="dashboard-project" aria-label="Проект для всех отчётов">${V.opt('','Все проекты',project)}${projects.map(p=>V.opt(p,p,project)).join('')}</select></label><p><strong>${tasks.length}</strong> в выборке на ${V.short(today)}<small>Поиск и стадия тоже действуют на все отчёты.</small></p></div>`;
    const nav=`<nav class="dashboard-index" aria-label="Оглавление статистики">${sections.map(([id,title],i)=>`<button type="button" data-dashboard-jump="${id}"><small>0${i+1}</small><strong>${title}</strong></button>`).join('')}</nav>`;
    const blocks=sections.map(([id,title])=>{
      const calendar=id==='calendar'?'<div class="pills dashboard-week"><span>Неделя отчёта</span><button type="button" data-week="-1">← Предыдущая</button><button type="button" data-week="0">Текущая неделя</button><button type="button" data-week="1">Следующая →</button></div>':'';
      return `<details class="mixed-report dashboard-report" data-stat-view="${id}" ${(opened[id] ?? (id==='board'))?'open':''}><summary><span>${title}</span><strong>${TaskStatistics.titles[id]}</strong></summary>${calendar}<div class="mixed-report-body" data-report-body>${report(id).html}</div><section class="mixed-selection" data-stat-drill hidden><div class="section-head"><h3 tabindex="-1" data-stat-title></h3><button type="button" data-action="close-stat-drill" aria-label="Закрыть выборку отчёта">×</button></div><div data-stat-list></div></section></details>`;
    }).join('');
    return `<div class="dashboard" data-layout="statistics">${filter}${TaskStatistics.delegationSummary(context)}${nav}<div class="pills dashboard-disclosure"><button type="button" data-dashboard-all="open">Развернуть все отчёты</button><button type="button" data-dashboard-all="close">Свернуть все отчёты</button></div>${blocks}</div>`;
  }
  window.TaskMixed={dashboard};
})();
