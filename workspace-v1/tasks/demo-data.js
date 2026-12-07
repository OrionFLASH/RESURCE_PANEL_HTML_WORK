/* Fictional records. No real contacts, work items or attachments. */
(function(root){
  'use strict';
  function create(now=Date.now()) {
    const M=root.TaskModel, D=M.DAY, state=M.demo(now);
    const extra=[['p5','Софья Крылова','Обучение'],['p6','Артём Белов','Контроль качества'],['p7','Вера Соколова','Операции'],['p8','Олег Миронов','Поддержка']];
    state.contacts.push(...extra.map(([id,name,team])=>({id,name,team,sigma:`${id}@sigma.example`,alpha:`${id}@alpha.example`})));
    const scenarios=[
      ['Панель','Проверить ссылки','пройти контрольный список и отметить неактуальные адреса','mail'],
      ['Доступы','Сверить роли','проверить права просмотра и согласовать исключения с поддержкой','chat'],
      ['Отчётность','Собрать сводку','сверить источник, исключить дубли и проверить контрольные суммы','meeting'],
      ['Поддержка','Разобрать очередь','разделить обращения по причинам и уточнить ответственных','mail'],
      ['Обучение','Обновить памятку','перепроверить шаги и приложить обезличенные примеры','chat'],
      ['Качество','Пройти приёмку','зафиксировать результат на узком и настольном экранах','manual'],
      ['Отчётность','Проверить выгрузку','проверить названия полей и пересчитать три строки вручную','mail'],
      ['Панель','Согласовать навигацию','проверить названия пунктов на двух практических сценариях','meeting']
    ];
    const localDate=ms=>M.day(ms-new Date(ms).getTimezoneOffset()*60000);
    // Twelve cycles of eight tasks; recent work is active, older work fills the historical reports.
    for(let month=11;month>=0;month--) {
      for(let i=0;i<scenarios.length;i++) {
        const [project,title,step,source]=scenarios[(i+month)%scenarios.length];
        const age=month*30+3+i*4;
        const created=now-age*D;
        const close=month>1 || (month===1 && i<5);
        const end=close?'done':['inbox','ready','active','waiting','active','waiting','done','ready'][i];
        const from=`p${(i+month)%8+1}`, owner=`p${(i+month+2)%8+1}`;
        const id=`archive-${month}-${i}`, cycle=`${localDate(created).slice(0,7)} / ${String(i+1).padStart(2,'0')}`;
        const due=close ? age-9 : (i%2===0 ? -i : i-3);
        const t=M.task({id,title:`${title} — ${cycle}`,project,source,from,priority:i%3===0?'high':'normal',due:localDate(now-due*D),follow:end==='waiting'?localDate(now+(i%2===0?-2:2)*D):'',sent:['waiting','done'].includes(end)?owner:'',waitFor:end==='waiting'?owner:'',expect:end==='waiting'?'Ответ по спорному пункту и подтверждение срока':'',context:`Плановый цикл ${cycle}. Поступила задача по проекту «${project}»: ${step}.`,done:close?'Проверка выполнена, результат передан и принят.':end==='inbox'?'':'Собраны вводные; результат сверяется с ответственным.',next:end==='done'?'':step[0].toUpperCase()+step.slice(1),notes:`Демонстрационный цикл ${cycle}. Никаких реальных рабочих данных.`,depends: i%3===2?`archive-${month}-${i-1}`:''},created);
        if(end!=='inbox') M.move(t,'ready',created+D/4);
        if(!['inbox','ready'].includes(end)) M.move(t,'active',created+D);
        if(end==='waiting'||end==='done') M.move(t,end,created+Math.min(age-1,2+i%5)*D);
        if(end==='done'&&month>0&&i%4===0) {
          M.move(t,'active',created+8*D); M.move(t,'done',created+10*D);
        }
        if(month===0&&i===3) {
          t.senders=[from,'p8'];
          t.assignments=[
            {person:'p2',kind:'sent',text:'Разделить обращения по причинам',due:localDate(now-3*D),status:'done'},
            {person:owner,kind:'wait',text:'Прислать список повторных обращений',due:localDate(now-D),status:'open'},
            {person:'p8',kind:'sent',text:'Уточнить ответственных по открытым обращениям',due:localDate(now+2*D),status:'open'}
          ];
        }
        if(month===0&&i===5) {
          t.senders=[from,'p1'];
          t.assignments=[
            {person:'p1',kind:'sent',text:'Проверить контрольный список приёмки',due:'',status:'open'},
            {person:owner,kind:'wait',text:'Подтвердить результат проверки на узком экране',due:localDate(now+3*D),status:'open'}
          ];
        }
        t.type=Object.keys(M.types)[i%4];
        state.tasks.push(t);
      }
    }
    const today=localDate(now), offsetDate=offset=>M.day(Date.parse(today)+offset*D);
    // Keep the 14 base fixtures intact; extend only the generated archive tasks.
    for(const [id,offset,start,minutes] of [
      ['archive-0-0',0,'09:00',120],['archive-0-2',0,'09:45',60],['archive-0-3',0,'10:15',75],
      ['archive-0-4',0,'14:00',90],['archive-0-5',0,'16:30',45],['archive-0-7',0],
      ['archive-0-6',-1,'10:00',45],['archive-1-5',-1,'13:30',30],['archive-0-1',1,'09:30',75],
      ['archive-1-6',1,'12:00',45],['archive-1-7',2,'11:00',60],
      ['archive-1-3',-4],['archive-1-4',5,'10:30',60]
    ]) state.tasks.find(t=>t.id===id).plan={date:offsetDate(offset),...(start?{start,minutes}:{})};
    state.tasks.sort((a,b)=>b.created-a.created);
    return state;
  }
  root.WorkspaceDemo={create};
})(globalThis);
