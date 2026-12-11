(function (root) {
  'use strict';
  const work=typeof module!=='undefined'&&module.exports?require('./work-model.js'):root.ReliefWorkModel;
  const stages = { inbox: 'Входящие', ready: 'На сегодня', active: 'В работе', waiting: 'Ожидание', done: 'Готово', cancelled: 'Отменено/Удалено' };
  const channels = { manual: 'Вручную', mail: 'Почта', chat: 'Чат', meeting: 'Встреча', knowledge: 'Памятка' };
  const channelIcons={manual:'·',mail:'✉',chat:'≡',meeting:'◇',knowledge:'▤'};
  const channelEntries=state=>state?.taskChannels??Object.entries(channels).map(([id,name])=>({id,name,icon:channelIcons[id],color:''}));
  const channelChoices=state=>channelEntries(state).map(({id,name})=>[id,name]);
  const automaticChannel=(state,id)=>channelEntries(state).some(row=>row.id===id)?id:'manual';
  const validChannelLook=({icon,color})=>typeof icon==='string'&&icon.length>0&&icon.length<=16&&!/[\p{Cc}\p{Bidi_Control}]/u.test(icon)&&typeof color==='string'&&(color===''||/^#[\da-f]{6}$/i.test(color));
  const types = { analysis:'Бизнес-анализ', dev:'Разработка', qa:'Тестирование', ops:'Операции', incident:'Инцидент', defect:'Дефект / ошибка', support:'Поддержка', access:'Доступы и роли', review:'Проверка / ревью', approval:'Согласование', reporting:'Отчётность', research:'Исследование', docs:'Документация', release:'Внедрение / релиз', meeting:'Встреча', coordination:'Координация', training:'Обучение', improvement:'Улучшение процесса', tournament_update:'Обновление турнирв', tournament_setup:'Настройка турниров' };
  const cleanName = text => text.trim().replace(/\s+/gu,' ');
  const maxLinks=30;
  function linkUrl(value){
    if(typeof value!=='string'||value.length>4096||!/^https?:\/\//i.test(value)||/[\u0000-\u001f\u007f]/u.test(value))return '';
    try{
      const url=new URL(value);
      return !url.username&&!url.password&&url.href.length<=4096?url.href:'';
    }catch{return '';}
  }
  const validLinks=links=>links===undefined||(Array.isArray(links)&&links.length<=maxLinks&&links.every(link=>link&&typeof link.label==='string'&&link.label.length<=160&&linkUrl(link.url)));
  const nameKey = text => cleanName(text).normalize('NFC').toLocaleLowerCase('ru').replaceAll('ё','е');
  const typeChoices = state => [...Object.entries(types).map(([id,name])=>[id,state.taskTypeNames?.[id]??name]),...(state.taskTypes||[]).map(({id,name})=>[id,name])];
  const stageType=(task,stage)=>stage?.type??task.type;
  const stageMeeting=(task,stage)=>Boolean(stage&&task.type!=='meeting'&&stageType(task,stage)==='meeting');
  const priorities={normal:'Обычный',high:'Высокий',low:'Низкий'};
  const priorityChoices=state=>[...Object.entries(priorities).map(([id,name])=>[id,state.taskPriorityNames?.[id]??name]),...(state.taskPriorities||[]).map(({id,name})=>[id,name])];
  const knowledgeOriginValid=o=>Boolean(o&&typeof o.noteId==='string'&&o.noteId.length>0&&o.noteId.length<=80&&typeof o.noteTitle==='string'&&o.noteTitle.length<=160&&((o.stepId===undefined&&o.stepTitle===undefined)||(typeof o.stepId==='string'&&/^[\w-]{1,80}$/.test(o.stepId)&&typeof o.stepTitle==='string'&&o.stepTitle.length<=160)));
  const DAY = 86400000;
  const uid = () => globalThis.crypto.randomUUID();
  const day = time => new Date(time).toISOString().slice(0, 10);
  const validDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && day(Date.parse(v)) === v;
  const taskDue = t => t.due || t.startDate || '';
  const reminderDays = Object.freeze([0,1,3,7,14]);
  function reminderDate(t,days=t.reminder?.days){
    const due=taskDue(t);
    if(!validDay(due)||!reminderDays.includes(days))return '';
    const date=day(Date.parse(due)-days*DAY);
    return validDay(date)?date:'';
  }
  function reminderPending(t,today,now=Date.now()){
    const date=reminderDate(t);
    return Boolean(date&&date<=today&&t.reminder.seen!==date&&work.lanes(t,today,now).some(lane=>lane!=='done'&&lane!=='cancelled'));
  }
  const reminderOptions=(t,today)=>reminderDays.filter(days=>days<t.reminder?.days&&reminderDate(t,days)>today).reverse();
  const reminderIcon='<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>';
  const clock = minute => `${String(Math.floor(minute / 60)).padStart(2,'0')}:${String(minute % 60).padStart(2,'0')}`;
  function task(fields = {}, at = Date.now()) {
    return { id: uid(), title: '', stage: 'inbox', source: 'manual', project: '', priority: 'normal', context: '', done: '', next: '', from: '', sent: '', waitFor: '', expect: '', due: '', follow: '', depends: '', notes: '', files: [], created: at, events: [{ at, kind: 'create', to: 'inbox' }], ...fields };
  }
  const maxAgreementText=1000, maxAgreements=100;
  function followupAgreements(t){
    if(t.deleted||!t.meetingOrigin?.agreements)return [];
    const stages=new Map(work.items(t).map(s=>[s.id,s]));
    return t.meetingOrigin.agreements.flatMap(row=>{
      const stage=stages.get(row.stageId);
      return stage&&stage.status!=='deleted'?[{...row,id:stage.id,task:t,stage}]:[];
    });
  }
  const fromMeeting=(t,id,stageId)=>t.meetingOrigin?.taskId===id&&t.meetingOrigin.stageId===stageId;
  const meetingAgreements=(tasks,id,stageId)=>tasks.filter(t=>!t.deleted&&fromMeeting(t,id,stageId)).sort((a,b)=>a.created-b.created).flatMap(t=>
    t.meetingOrigin.agreements?followupAgreements(t):[{id:t.id,task:t,text:t.meetingOrigin.text,people:t.meetingOrigin.people}]);
  function syncFollowupTeam(t,previous=[]){
    const former=new Set(previous.flatMap(row=>row.people));
    t.teamMembers=[...new Set([...teamMembers(t).filter(id=>!former.has(id)),...followupAgreements(t).flatMap(row=>row.people)])];
  }
  function detachFollowups(linked){
    const detached=linked.map(task=>[task,task.meetingOrigin.agreements?assignments(task).map(({stageId,...row})=>row):null]);
    if(detached.some(([,rows])=>rows?.length>1000))return false;
    for(const [task,rows] of detached){
      if(rows)task.assignments=rows;
      delete task.meetingOrigin;
    }
    return true;
  }
  function purgeArchive(snapshot,id,stageId){
    const t=snapshot.tasks.find(task=>task.id===id);
    if(!t)return false;
    if(stageId!==undefined){
      const stage=work.items(t).find(s=>s.id===stageId);
      if(!stage||!['cancelled','deleted'].includes(stage.status))return false;
      if(!detachFollowups(snapshot.tasks.filter(task=>fromMeeting(task,id,stageId))))return false;
      const people=t.meetingOrigin?.agreements?.find(a=>a.stageId===stageId)?.people||[];
      t.workStages=t.workStages.filter(s=>s.id!==stageId);
      if(t.meetingOrigin?.agreements){
        t.meetingOrigin.agreements=t.meetingOrigin.agreements.filter(a=>a.stageId!==stageId);
        syncFollowupTeam(t,[{people}]);
      }
      return true;
    }
    if(!work.lanes(t,work.dateKey(new Date())).includes('cancelled')&&!work.items(t).some(s=>s.status==='cancelled'))return false;
    if(!detachFollowups(snapshot.tasks.filter(task=>task.meetingOrigin?.taskId===id)))return false;
    for(const task of snapshot.tasks)if(task.depends===id)task.depends='';
    snapshot.tasks=snapshot.tasks.filter(task=>task.id!==id);
    return true;
  }
  function meetingFinishes(t,id,action='finish',now=Date.now()){
    if(t.type!=='meeting'||t.deleted||t.stage==='done')return false;
    const copy=structuredClone(t);
    const changed=action==='delete-stage'?work.remove(copy,id):work.action([copy],copy,id,action,now);
    return changed&&work.lanes(copy,work.dateKey(new Date(now)),now)[0]==='done';
  }
  function saveMeetingProtocol(state,meeting,rows,removed,now=Date.now(),stageId){
    const {tasks,contacts}=state;
    const stage=stageId===undefined?undefined:work.items(meeting).find(s=>s.id===stageId);
    if(meeting.deleted||!tasks.includes(meeting)||(stageId===undefined?meeting.type!=='meeting':!stageMeeting(meeting,stage)||stage.status!=='done'))return false;
    const children=new Map(meetingAgreements(tasks,meeting.id,stageId).map(row=>[row.id,row]));
    const drop=new Set(removed), people=new Set(contacts.map(p=>p.id));
    let follow=tasks.find(t=>!t.deleted&&fromMeeting(t,meeting.id,stageId)&&t.meetingOrigin.agreements);
    if([...drop].some(id=>!children.has(id))||children.size-drop.size+rows.length>maxAgreements||rows.some(row=>
      typeof row.text!=='string'||!row.text.trim()||row.text.length>maxAgreementText||!row.people.length||row.people.some(id=>!people.has(id)))||
      (follow?work.items(follow).length:0)+rows.length>maxAgreements)return false;
    function discard(child){
      const from=child.stage;
      work.deleteTask(child);
      if(from!==child.stage)child.events.push({at:now,kind:'move',from,to:child.stage});
      child.events.push({at:now,kind:'edit',text:'Удалено из протокола встречи'});
    }
    const previous=follow?followupAgreements(follow):[];
    for(const id of drop){
      const row=children.get(id);
      if(row.stage)work.remove(row.task,row.stage.id);else discard(row.task);
    }
    if(rows.length&&!follow){
      follow=task({title:`По итогам встречи: ${stage?.title??meeting.title}`.slice(0,180).trimEnd(),project:meeting.project,source:automaticChannel(state,'meeting'),stageWorkflow:true,
        meetingOrigin:{taskId:meeting.id,...(stage?{stageId}:{}),agreements:[]}},now);
      tasks.unshift(follow);
    }
    if(follow&&(rows.length||drop.size)){
      const links=follow.meetingOrigin.agreements;
      for(const row of rows){
        const text=row.text.trim(), stage=work.add(follow,text.slice(0,150).trimEnd(),undefined,text);
        links.push({stageId:stage.id,text,people:[...new Set(row.people)]});
      }
      const remaining=followupAgreements(follow);
      syncFollowupTeam(follow,previous);
      if(!remaining.length&&work.items(follow).every(s=>s.status==='deleted'))discard(follow);
    }
    return true;
  }
  // Explicit arrays (even empty ones) override legacy fields; reading never rewrites the snapshot.
  function senders(t) {
    return Object.hasOwn(t, 'senders') ? t.senders : t.from ? [t.from] : [];
  }
  const teamMembers = t => t.teamMembers ?? [];
  function manualAssignments(t) {
    if (Object.hasOwn(t, 'assignments')) return t.assignments;
    const status = t.stage === 'done' ? 'done' : 'open';
    const rows = [];
    if (t.sent) rows.push({ person: t.sent, kind: 'sent', text: t.next, due: t.due, status });
    if (t.waitFor) rows.push({ person: t.waitFor, kind: 'wait', text: t.expect, due: t.follow || t.due, status });
    return rows;
  }
  function assignments(t){
    const rows=followupAgreements(t).filter(a=>a.stage.status!=='cancelled').flatMap(a=>a.people.map(person=>({person,kind:'sent',text:a.text,due:'',status:a.stage.status==='done'?'done':'open',stageId:a.id})));
    return rows.length?[...manualAssignments(t),...rows]:manualAssignments(t);
  }
  function move(item, to, at = Date.now()) {
    if (!Object.hasOwn(stages, to) || item.stage === to) return false;
    item.events.push({ at, kind: 'move', from: item.stage, to });
    item.stage = to;
    return true;
  }
  function demo(now = Date.now()) {
    const contacts = [['p1','Анна Морозова','Операции'],['p2','Илья Волков','Поддержка'],['p3','Мария Лебедева','Аналитика'],['p4','Денис Орлов','Согласование']].map(([id,name,team]) => ({id,name,team,sigma:`${id}@sigma.example`,alpha:`${id}@alpha.example`}));
    const rows = [
      ['Сверить список доступов','mail','Панель','inbox','p2','','','Уточнить перечень ролей',1],
      ['Добавить ссылки для нового стенда','chat','Панель','ready','p1','','','Сравнить адреса с каталогом',3],
      ['Обновить недельный отчёт','meeting','Отчётность','active','p3','','','Сверить итоги с выгрузкой',0],
      ['Получить подтверждение от поддержки','mail','Доступы','waiting','p1','p2','Подтверждение заявки','Напомнить Илье',-1],
      ['Проверить отображение каталога','manual','Панель','done','','','','',-3],
      ['Согласовать шаблон рассылки','mail','Отчётность','waiting','p3','p4','Правки к шаблону','Подготовить письмо-напоминание',2],
      ['Разобрать вопросы из рабочего чата','chat','Поддержка','inbox','p2','','','Выделить отдельные задачи',5],
      ['Запросить выгрузку за месяц','meeting','Отчётность','ready','p3','','','Уточнить период',4],
      ['Выпустить памятку по доступам','manual','Доступы','active','p1','','','Приложить ответы поддержки',6],
      ['Убрать устаревшие ссылки','manual','Панель','done','','','','',-6],
      ['Согласовать список наблюдателей','chat','Доступы','waiting','p2','p1','Список сотрудников','Сверить роли',8],
      ['Передать итоги проверки','mail','Поддержка','done','p4','','','',-9],
      ['Собрать вопросы к встрече','meeting','Отчётность','inbox','p1','','','Скопировать пункты из чата',7],
      ['Проверить список упоминаний','chat','Поддержка','ready','p2','','','Выделить повторяющиеся запросы',9]
    ];
    // In row order: actual request, progress, hand-off notes, age in days, and elapsed stage changes in hours.
    const stories = [
      ['Письмо Ильи: «С понедельника к пилоту подключаются операторы. Проверь, кому нужна роль просмотра, и пришли замечания до 15:00».','Список из письма приложен к карточке.','Гостевые учётные записи не включать.',1,[]],
      ['Анна в чате #панель: «После выкладки у тестового стенда новый адрес. Старый ведёт на страницу входа без объяснения».','Старые адреса отмечены в каталоге.','Проверять из тестового контура, не из продакшена.',3,[[6,'ready']]],
      ['Мария на планёрке: «В недельной сводке 18 заявок, а в выгрузке 21. Нужна причина расхождения до отправки».','Найдены две повторные заявки; осталась одна строка без идентификатора.','До отправки приложить сверку по трём спорным строкам.',4,[[4,'ready'],[25,'active']]],
      ['Анна попросила подтвердить права для группы «Пилот». Запрос отправлен Илье; без его ответа памятку публиковать нельзя.','Переданы список из 5 ролей и номер заявки DEMO-104.','Достаточно ответа «проверено» с перечнем исключений.',7,[[5,'ready'],[22,'active'],[45,'waiting']]],
      ['Перед обновлением каталога нужно проверить: поиск, плотность карточек, видимость избранного.','Проверены настольный экран и окно шириной 390 px; найденный перенос заголовка исправлен.','После проверки можно добавлять ссылки нового стенда.',8,[[3,'ready'],[38,'active'],[107,'done']]],
      ['Мария передала текст рассылки: предупреждаем, что ежемесячная выгрузка переезжает в новый раздел.','Черновик с таблицей «было / стало» отправлен Денису.','Нужны правки к формулировке про получателей и срок рассылки.',6,[[12,'ready'],[26,'active'],[80,'waiting']]],
      ['Илья в чате #поддержка: «Три человека не видят вкладку отчётов после смены роли; ещё двое спрашивают про старую ссылку».','','Разделить проблемы с правами и навигацией, чтобы не потерять ни одну.',0.5,[]],
      ['На встрече решили запросить выгрузку с разбивкой по источникам заявок. Пока не согласован шаблон рассылки, состав полей предварительный.','Собраны обязательные поля: дата, источник и признак дубля.','Для запроса нужны только обезличенные строки.',2,[[2,'ready']]],
      ['Анна просит сделать памятку для пилотной группы: куда обращаться и как проверить две базовые роли.','Первую версию с четырьмя шагами передали Анне для предварительной проверки. Раздел про права не утверждён.','Публикация зависит от ответа по заявке DEMO-104.',10,[[17,'ready'],[51,'active'],[92,'waiting'],[190,'active']]],
      ['При ревизии нашли три ссылки на отключённую документацию.','Две заменены актуальными, одна удалена. Фильтры и избранное перепроверены.','Каталог передан Анне на утреннем созвоне.',12,[[5,'ready'],[48,'active'],[148,'done']]],
      ['Илья попросил уточнить, кто будет наблюдать за пилотом без прав на изменение.','Отправлен черновой список из шести ролей.','Анна подтвердит людей на своей стороне; срок напоминания пока не назначен.',3,[[4,'ready'],[14,'active'],[35,'waiting']]],
      ['Денис попросил прислать краткий итог приёмки: что проверено, что осталось и кто ответственный.','Отправлен итог с тремя результатами. После уточнения по роли просмотра письмо дополнено.','Закрыто после второго подтверждения.',11,[[10,'ready'],[27,'active'],[84,'done'],[109,'active'],[142,'done']]],
      ['Анна на встрече: «На следующем синке не возвращаемся к старому спору про колонки. Собери вопросы по выгрузке и ответственным».','','Проверить повестку с Марией перед встречей.',2,[]],
      ['Илья попросил свести повторяющиеся упоминания о недоступных отчётах из двух рабочих чатов.','Собраны ссылки на шесть сообщений.','Без фиксированного срока: сделать после разбора обращений.',5,[[8,'ready']]]
    ];
    const localDay = at => day(at - new Date(at).getTimezoneOffset() * 60000);
    const tasks = rows.map(([title,source,project,stage,from,waitFor,expect,next,due], i) => {
      const [context,done,notes,age,history] = stories[i];
      const created = now - age * DAY;
      const depends = {1:'demo-5',7:'demo-6',8:'demo-4',10:'demo-8',12:'demo-4'}[i] || '';
      const item = task({ id: `demo-${i + 1}`, title, source, project, priority: [0,2,3,8].includes(i) ? 'high' : [4,13].includes(i) ? 'low' : 'normal', from, sent: waitFor || (i === 11 ? 'p4' : i === 8 ? 'p1' : ''), waitFor, expect, next, due: i === 13 ? '' : localDay(now + due * DAY), follow: !waitFor || i === 10 ? '' : localDay(now + (i === 3 ? -1 : 2) * DAY), context, done, notes, depends }, created);
      for (const [hour,to] of history) move(item, to, created + hour * DAY / 24);
      if (item.stage !== stage) throw Error(`Некорректная стадия демозадачи: ${item.id}`);
      if (i === 0) {
        const bytes = [...new TextEncoder().encode('Role,Count\nViewer,5\nOperator,2\n')];
        item.files.push({id:'demo-file-roles',name:'roster-pilot.csv',type:'text/csv',data:btoa(String.fromCharCode(...bytes)),at:created});
        item.events.push({at:created,kind:'file',text:'Приложен roster-pilot.csv из письма Ильи'});
      }
      return item;
    });
    return { version: 1, sample: true, tasks, contacts };
  }
  const prefix = '/* Маршруты · Задачи — снимок данных v1 */\nconst TASKS_SNAPSHOT = ';
  function withoutStageDeadlines(t){
    if(Array.isArray(t.workStages))t.workStages=t.workStages.map(stage=>{
      if(!stage||typeof stage!=='object'||!Object.hasOwn(stage,'due'))return stage;
      const {due,...current}=stage;return current;
    });
    return t;
  }
  const encode = (s, js = false) => (js ? prefix : '') + JSON.stringify({...s,tasks:s.tasks.map(({plan,...t})=>withoutStageDeadlines(t))}, null, 2) + (js ? ';\n' : '\n');
  function decode(raw) {
    if (typeof raw !== 'string' || raw.length > 48 * 1024 * 1024) throw Error('Снимок слишком большой.');
    const s = JSON.parse(raw.startsWith(prefix) && raw.endsWith(';\n') ? raw.slice(prefix.length, -2) : raw);
    const str = (value, max = 100000) => typeof value === 'string' && value.length <= max;
    const array = (value, max) => Array.isArray(value) && value.length <= max;
    const id = v => str(v, 80) && /^[\w-]+$/.test(v);
    const date = v => v === '' || validDay(v);
    const timestamp = v => Number.isSafeInteger(v) && v >= 0 && v <= 8640000000000000;
    const fail = () => { throw Error('Снимок повреждён или использует неподдерживаемую схему.'); };
    if (!s || s.version !== 1 || typeof s.sample !== 'boolean' || !array(s.tasks, 5000) || !array(s.contacts, 5000)) fail();
    const named = value => str(value,150) && !!cleanName(value) && cleanName(value)===value;
    for(const [field,builtins] of [['taskTypeNames',types],['taskPriorityNames',priorities]])if(Object.hasOwn(s,field)){
      const map=s[field];
      if(!map||typeof map!=='object'||Array.isArray(map)||Object.entries(map).some(([key,value])=>!Object.hasOwn(builtins,key)||!named(value)))fail();
    }
    const channelIds=new Set(),channelNames=new Set();
    if(Object.hasOwn(s,'taskChannels')&&!array(s.taskChannels,100))fail();
    for(const row of channelEntries(s)){
      if(!row||!id(row.id)||channelIds.has(row.id)||!named(row.name)||channelNames.has(nameKey(row.name))||!validChannelLook(row))fail();
      channelIds.add(row.id);channelNames.add(nameKey(row.name));
    }
    if(!channelIds.has('manual'))fail();
    // Keep custom IDs readable when a matching label is added to the built-in directory.
    const addedTypes=new Set(['meeting','tournament_update','tournament_setup']);
    const typeIds=new Set(Object.keys(types)), typeNames=new Set();
    for(const [id,name] of typeChoices({...s,taskTypes:[]}))if(!addedTypes.has(id)||Object.hasOwn(s.taskTypeNames||{},id)){
      if(typeNames.has(nameKey(name)))fail();
      typeNames.add(nameKey(name));
    }
    if(Object.hasOwn(s,'taskTypes')){
      if(!array(s.taskTypes,500))fail();
      for(const entry of s.taskTypes){
        if(!entry||!id(entry.id)||!named(entry.name)||typeIds.has(entry.id)||typeNames.has(nameKey(entry.name)))fail();
        typeIds.add(entry.id);typeNames.add(nameKey(entry.name));
      }
    }
    const priorityIds=new Set(Object.keys(priorities)), priorityNames=new Set(priorityChoices({...s,taskPriorities:[]}).map(([,name])=>nameKey(name)));
    if(priorityNames.size!==priorityIds.size)fail();
    if(Object.hasOwn(s,'taskPriorities')){
      if(!array(s.taskPriorities,100))fail();
      for(const entry of s.taskPriorities){
        if(!entry||!id(entry.id)||!named(entry.name)||priorityIds.has(entry.id)||priorityNames.has(nameKey(entry.name)))fail();
        priorityIds.add(entry.id);priorityNames.add(nameKey(entry.name));
      }
    }
    for(const [field,ids] of [['hiddenTaskTypes',typeIds],['hiddenTaskPriorities',priorityIds]]){
      if(Object.hasOwn(s,field)&&(!array(s[field],ids.size)||new Set(s[field]).size!==s[field].length||!s[field].every(x=>ids.has(x)&&!(field==='hiddenTaskPriorities'&&x==='normal'))))fail();
    }
    if(Object.hasOwn(s,'noteTopics')&&(!array(s.noteTopics,500)||s.noteTopics.some(x=>!named(x)||x.length>80)||new Set(s.noteTopics.map(nameKey)).size!==s.noteTopics.length))fail();
    if(Object.hasOwn(s,'projects')&&(!array(s.projects,5000)||!s.projects.every(named)||new Set(s.projects.map(nameKey)).size!==s.projects.length))fail();
    const contactIds = new Set(), personnelNumbers = new Set(), taskIds = new Set(), fileIds = new Set();
    for (const p of s.contacts) {
      if (!p || !id(p.id) || contactIds.has(p.id) || !str(p.name, 150) || !p.name.trim() || !['team','sigma','alpha'].every(k => str(p[k], 254))) fail();
      if ([['firstName',150],['lastName',150],['email',254],['position',150],['comment',2000],['mobile',80],['sberChat',500]].some(([key,max])=>Object.hasOwn(p,key)&&!str(p[key],max))) fail();
      contactIds.add(p.id);
      if(Object.hasOwn(p,'middleName')&&!str(p.middleName,150))fail();
      if(Object.hasOwn(p,'personnelNumber')) {
        if(typeof p.personnelNumber!=='string'||!/^[0-9]{20}$/.test(p.personnelNumber)||personnelNumbers.has(p.personnelNumber))fail();
        personnelNumbers.add(p.personnelNumber);
      }
    }
    if(typeof window!=='undefined'&&window.ReliefContacts)s.contacts=s.contacts.map(window.ReliefContacts.migrateMail);
    for (const t of s.tasks) {
      if (!t || !id(t.id) || taskIds.has(t.id) || !str(t.title, 180) || !t.title.trim() || !Object.hasOwn(stages, t.stage) || !channelIds.has(t.source) || !priorityIds.has(t.priority) || !timestamp(t.created) || !date(t.due) || !date(t.follow) || !str(t.depends, 80) || !['project','context','done','next','notes'].every(k => str(t[k])) || !array(t.files, 120) || !array(t.events, 10000) || !t.events.length) fail();
      if(t.knowledgeOrigin!==undefined&&!knowledgeOriginValid(t.knowledgeOrigin))fail();
      const origin=t.meetingOrigin;
      if(origin!==undefined){
        const rowValid=row=>row&&str(row.text,maxAgreementText)&&row.text.trim()&&array(row.people,contactIds.size)&&row.people.length&&row.people.every(id=>contactIds.has(id))&&new Set(row.people).size===row.people.length;
        if(!origin||!id(origin.taskId)||origin.taskId===t.id)fail();
        if(origin.stageId!==undefined&&(!id(origin.stageId)||!Object.hasOwn(origin,'agreements')))fail();
        if(Object.hasOwn(origin,'agreements')){
          const stages=Array.isArray(t.workStages)?new Set(t.workStages.map(s=>s?.id)):new Set();
          if(!array(origin.agreements,maxAgreements)||!origin.agreements.every(a=>rowValid(a)&&stages.has(a.stageId))||new Set(origin.agreements.map(a=>a.stageId)).size!==origin.agreements.length)fail();
        }else if(!rowValid(origin))fail();
      }
      delete t.plan;
      if(!validLinks(t.links)||(Array.isArray(t.workStages)&&t.workStages.some(stage=>!validLinks(stage?.links))))fail();
      withoutStageDeadlines(t);
      if(t.reminder!=null&&(!reminderDays.includes(t.reminder.days)||('seen' in t.reminder&&!validDay(t.reminder.seen))))fail();
      if (Object.hasOwn(t,'startDate') && !validDay(t.startDate)) fail();
      if (Object.hasOwn(t,'stageWorkflow') && typeof t.stageWorkflow!=='boolean') fail();
      if (Object.hasOwn(t,'type') && !typeIds.has(t.type)) fail();
      if(Array.isArray(t.workStages)&&t.workStages.some(stage=>stage&&Object.hasOwn(stage,'type')&&!typeIds.has(stage.type)))fail();
      const hasSenders = Object.hasOwn(t, 'senders'), hasAssignments = Object.hasOwn(t, 'assignments');
      const legacyContact = (field, replaced) => (replaced && !Object.hasOwn(t, field)) || t[field] === '' || contactIds.has(t[field]);
      if (!legacyContact('from', hasSenders) || !['sent','waitFor'].every(k => legacyContact(k, hasAssignments)) ||
          ((!hasAssignments || Object.hasOwn(t, 'expect')) && !str(t.expect))) fail();
      for (const field of ['senders','teamMembers']) {
        const people=t[field];
        if (Object.hasOwn(t,field) && (!array(people,contactIds.size) || !people.every(id=>contactIds.has(id)) ||
            new Set(people).size!==people.length)) fail();
      }
      if (hasAssignments && (!array(t.assignments, 1000) || !t.assignments.every(a =>
        a && contactIds.has(a.person) && ['sent','wait'].includes(a.kind) && str(a.text) && date(a.due) && ['open','done'].includes(a.status)
      ))) fail();
      taskIds.add(t.id);
      for (const e of t.events) {
        if (!e || !timestamp(e.at) || !['create','move','edit','file','transfer'].includes(e.kind) || ![e.from,e.to].every(v => v === undefined || Object.hasOwn(stages, v)) || (e.kind === 'move' && (!e.from || !e.to || e.from === e.to)) || !(e.text === undefined || str(e.text))) fail();
      }
      for (const f of t.files) {
        if (!f || !id(f.id) || fileIds.has(f.id) || !str(f.name, 512) || !str(f.type, 255) || !str(f.data, 10 * 1024 * 1024) || !/^[A-Za-z0-9+/]*={0,2}$/.test(f.data) || f.data.length % 4 || !timestamp(f.at) || ![undefined, 'mail', 'attachment'].includes(f.role) || !(f.mail === undefined || (f.mail && ['subject','sender','recipients','date','body','error'].every(k => str(f.mail[k]))))) fail();
        fileIds.add(f.id);
      }
    }
    if (!work.valid(s.tasks)||s.tasks.some(t=>t.meetingOrigin&&!taskIds.has(t.meetingOrigin.taskId))) fail();
    const originStages=new Map(s.tasks.filter(t=>t.workStages?.length).map(t=>[t.id,new Set(t.workStages.map(s=>s.id))]));
    if(s.tasks.some(t=>t.meetingOrigin?.stageId!==undefined&&!originStages.get(t.meetingOrigin.taskId)?.has(t.meetingOrigin.stageId)))fail();
    if (s.tasks.some(t=>work.items(t).some(stage=>stage.request&&!contactIds.has(stage.request.person)))) fail();
    const dependencies = new Map(s.tasks.map(t => [t.id, t.depends]));
    const visited = new Set();
    for (const t of s.tasks) {
      const path = new Set();
      for (let i = t.id; i && !visited.has(i); i = dependencies.get(i)) {
        if (!taskIds.has(i) || path.has(i)) fail();
        path.add(i);
      }
      for (const i of path) visited.add(i);
    }
    return s;
  }
  function stats(tasks, since, until = Date.now()) {
    const transitions = new Map(), completed = new Map();
    const series = new Map();
    for (const t of tasks) for (const e of t.events) {
      if (e.at < since || e.at > until || !['create','move'].includes(e.kind)) continue;
      const label = day(e.at);
      if (!series.has(label)) series.set(label, { in: new Set(), out: new Set() });
      if (e.kind === 'create') series.get(label).in.add(t.id);
      if (e.to === 'done' && e.kind === 'move') { completed.set(t.id, (e.at - t.created) / DAY); series.get(label).out.add(t.id); }
      if (e.kind === 'move') {
        const key = `${e.from}:${e.to}`;
        if (!transitions.has(key)) transitions.set(key, { count: 0, ids: new Set() });
        transitions.get(key).count++;
        transitions.get(key).ids.add(t.id);
      }
    }
    const lengths = [...completed.values()].sort((a,b) => a - b), middle = Math.floor(lengths.length / 2);
    const median = lengths.length ? (lengths[middle] + lengths[Math.floor((lengths.length - 1) / 2)]) / 2 : null;
    return { transitions, completed, series, median };
  }
  const api = { stages, channels, types, typeChoices, stageType, stageMeeting, priorities, priorityChoices, knowledgeOriginValid, cleanName, nameKey, DAY, uid, day, demo, task, senders, teamMembers, assignments, move, encode, decode, stats, validDay, clock, work, maxLinks, linkUrl, validLinks, taskDue, reminderDays, reminderDate, reminderPending, reminderOptions, reminderIcon,
    channelEntries,channelChoices,automaticChannel,validChannelLook,meetingAgreements,followupAgreements,syncFollowupTeam,manualAssignments,meetingFinishes,saveMeetingProtocol,purgeArchive,maxAgreementText,maxAgreements };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TaskModel = api;
})(globalThis);
