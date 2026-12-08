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
        const types=Object.keys(M.types);
        t.type=month===0?['access','approval','reporting','incident','docs','qa','review','meeting'][i]:types[(month*scenarios.length+i)%types.length];
        state.tasks.push(t);
      }
    }
    const today=localDate(now), offsetDate=offset=>M.day(Date.parse(today)+offset*D);
    const archive=new Map(state.tasks.map(t=>[t.id,t]));
    const at=(date,time)=>new Date(`${date}T${time}`).getTime();
    const session=(date,start,end)=>({start:at(date,start),end:at(date,end)});
    const stage=(id,title,status,sessions=[],extra={})=>({id,title,status,sessions,...extra});
    function stages(t,list){
      t.workStages=list;
      t.stageWorkflow=true;
      t.startDate=M.work.dateKey(new Date(list[0].sessions[0].start));
    }
    const historical=[
      ['Зафиксировать вводные','Сверить результат с источником','Передать результат'],
      ['Проверить текущие права','Согласовать исключения','Проверить доступ после изменения'],
      ['Подготовить данные','Разобрать расхождения','Передать сводку'],
      ['Разобрать обращения','Воспроизвести проблему','Зафиксировать решение'],
      ['Обновить черновик','Проверить инструкцию по шагам','Согласовать публикацию']
    ];
    // Four days between tasks within a cycle; the historical batches never overlap.
    for(let month=2;month<=11;month++)for(let i=0;i<historical.length;i++){
      const t=archive.get(`archive-${month}-${i}`), age=month*30+3+i*4;
      const first=offsetDate(1-age), next=offsetDate(2-age), last=offsetDate(3-age);
      const [prepare,check,deliver]=historical[i];
      stages(t,[
        stage('main',prepare,'done',[session(first,'10:00','10:30')]),
        stage('check',check,'done',i%2===0?[session(first,'15:10','15:35'),session(next,'09:20','10:05')]:[session(next,'13:15','14:05')]),
        stage('deliver',deliver,'done',[session(i%3===0?last:next,'16:00','16:25')]),
        ...(i===3?[stage('duplicate','Проверить повторную заявку','cancelled',[session(first,'11:00','11:10')])]:[])
      ]);
    }
    const yesterday=offsetDate(-1), earlier=offsetDate(-2);
    const recent={start:now-105*60000,end:now-75*60000};
    stages(archive.get('archive-0-6'),[
      stage('main','Собрать исходную выгрузку','done',[session(earlier,'10:00','10:35')]),
      stage('check','Пересчитать контрольные строки','done',[session(earlier,'14:00','14:30'),session(yesterday,'09:15','09:50')]),
      stage('deliver','Передать проверенную сводку','done',[session(yesterday,'11:10','11:30')])
    ]);
    stages(archive.get('archive-0-3'),[
      stage('main','Разобрать обращения по причинам','done',[session(yesterday,'13:00','13:40')]),
      stage('request','Проверить повторные обращения','paused',[recent],{request:{person:'p8',text:'Прислать список повторных обращений с номерами заявок.'}}),
      stage('follow','Сверить ответ с журналом','ready',[],{plan:at(offsetDate(1),'10:00'),due:at(offsetDate(1),'15:00')})
    ]);
    stages(archive.get('archive-0-5'),[
      stage('main','Подготовить список проверок','done',[session(earlier,'11:00','11:35')]),
      stage('accept','Перепроверить мобильный экран','paused',[session(yesterday,'15:15','16:00')]),
      stage('extra','Повторить проверку на старом стенде','cancelled',[session(yesterday,'16:10','16:25')])
    ]);
    // Date-only task starts are separate from planned stage dates.
    archive.get('archive-0-0').startDate=offsetDate(1);
    const meeting=archive.get('archive-0-7');
    meeting.startDate=today;
    meeting.title=`Принять участие в рабочей встрече — ${meeting.title.split(' — ').at(-1)}`;
    meeting.workStages=[stage('main','Подготовить вопросы к встрече','ready'),stage('visit','Участвовать во встрече','ready'),stage('notes','Зафиксировать решения','ready')];
    const examples=[
      ['Подготовить материалы к выпуску','Панель','release','ready','Проверить список изменений'],
      ['Проверить доступы перед приёмкой','Доступы','access','late','Сверить матрицу ролей'],
      ['Согласовать контрольные показатели','Отчётность','reporting','future','Уточнить методику расчёта'],
      ['Проверить повторные обращения','Поддержка','incident','request','Получить список от поддержки'],
      ['Сверить работу на узком экране','Качество','qa','paused','Повторить прерванную проверку'],
      ['Передать инструкцию на публикацию','Обучение','docs','done','Согласовать окончательный текст'],
      ['Остановить дубль заявки','Поддержка','support','cancelled','Проверить причину дубля'],
      ['Проверить изменения по частям','Качество','review','mixed','Подготовить вторую проверку'],
      ['Разобрать задачу без даты','Панель','coordination','inbox','Собрать вводные']
    ];
    for(const [index,[title,project,type,scenario,step]] of examples.entries()){
      for(const [variant,scope] of ['Команда','Поддержка'].entries()){
        const created=now-(4+index+variant)*D;
        const id=`stage-demo-${index}-${variant}`;
        const person=variant?'p8':'p6';
        const task=M.task({id,title:`${title} · ${scope}`,project,type,source:variant?'mail':'manual',
          context:`Демонстрационная задача. ${step}.`,next:step,teamMembers:['p5',person],
          ...(scenario==='mixed'?{depends:`stage-demo-0-${variant}`}:{})},created);
        const offset=(index*2+variant)*9;
        const slot=minute=>at(yesterday,`${String(17+Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`);
        const elapsed=[{start:slot(offset),end:slot(offset+7)}];
        const tomorrow=at(offsetDate(1),'10:00');
        const due=at(offsetDate(1),'15:00');
        const planned={plan:scenario==='future'?tomorrow:now-(scenario==='late'?90:10)*60000,due};
        if(scenario==='ready')task.startDate=today;
        const status={request:'paused',paused:'paused',done:'done',cancelled:'cancelled'}[scenario]||'ready';
        task.stageWorkflow=true;
        task.workStages=[stage('main',step,status,
          ['paused','done','cancelled'].includes(status)?elapsed:[],
          scenario==='inbox'?{}:scenario==='ready'?{due}:{...planned,...(scenario==='request'?{request:{person,text:'Подтвердить данные для следующего этапа'}}:{})})];
        if(scenario==='mixed'){
          task.workStages.push(stage('prepare','Собрать вводные','done',elapsed));
          task.workStages.push(stage('verify','Сверить результат с источником','ready',[],{plan:tomorrow,due:at(offsetDate(1),'16:00')}));
        }
        if(status==='done'||status==='cancelled')M.move(task,status,elapsed[0].end);
        else task.stage=M.work.lanes(task,today,now)[0];
        state.tasks.push(task);
      }
    }
    const active=archive.get('archive-0-2');
    const startedAt=now-20*60000;
    active.workStages=[
      stage('main','Сверить контрольные суммы','running',[{start:startedAt,end:null}],{plan:startedAt-5*60000,due:at(offsetDate(1),'12:00')}),
      stage('review','Передать сводку на проверку','ready',[],{plan:at(offsetDate(1),'14:00'),due:at(offsetDate(1),'17:00')})
    ];
    active.stageWorkflow=true;
    active.teamMembers=['p3','p6','p7'];
    for(const task of state.tasks)if(task.workStages)task.stage=M.work.lanes(task,today,now)[0];
    state.tasks.sort((a,b)=>b.created-a.created);
    return state;
  }
  root.WorkspaceDemo={create};
})(globalThis);
