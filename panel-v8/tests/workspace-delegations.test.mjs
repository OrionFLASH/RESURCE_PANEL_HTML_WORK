import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
const require=createRequire(import.meta.url), M=require('../../workspace-v1/tasks/model.js');
const {chromium,webkit}=require('../../node_modules/playwright');
test('Legacy participants remain visible and invalid delegation contacts are rejected',()=>{
 const s=M.demo(), t=s.tasks.find(x=>x.waitFor&&x.sent);
 assert.ok(t);
 const restored=M.decode(M.encode(s)).tasks.find(x=>x.id===t.id);
 assert.deepEqual(restored,t);
 assert.deepEqual(M.senders(restored),[t.from]);
 assert.deepEqual(M.assignments(restored),[
   {person:t.sent,kind:'sent',text:t.next,due:t.due,status:'open'},
   {person:t.waitFor,kind:'wait',text:t.expect,due:t.follow,status:'open'}
 ]);
 const done=s.tasks.find(x=>x.stage==='done'&&x.sent);
 assert.equal(M.assignments(done)[0].status,'done');
 assert.deepEqual(M.senders(M.task()),[]);
 assert.deepEqual(M.assignments(M.task()),[]);
 t.assignments=[{person:'missing',kind:'sent',text:'Проверка',due:'',status:'open'}];
 assert.throws(()=>M.decode(M.encode(s)));
});
test('Task team and neutral contact email round-trip without changing legacy roles',()=>{
 const stored=M.demo();
 const task=stored.tasks[0];
 const legacySenders=M.senders(task);
 assert.deepEqual(M.teamMembers(task),[]);
 task.teamMembers=['p1','p3'];
 stored.contacts[2].email='third@example.test';
 const restored=M.decode(M.encode(stored));
 assert.deepEqual(M.teamMembers(restored.tasks[0]),['p1','p3']);
 assert.deepEqual(M.senders(restored.tasks[0]),legacySenders);
 assert.equal(restored.contacts[2].email,'third@example.test');
 const globals={window:{}};
 runInNewContext(readFileSync(new URL('../../workspace-v1/contacts/contacts.js',import.meta.url),'utf8'),globals);
 const directory=globals.window.ReliefContacts;
 const contactCopy=directory.decode(JSON.stringify(directory.archive(stored.contacts)));
 assert.equal(contactCopy[2].email,'third@example.test');
 assert.equal(directory.addresses(contactCopy[2]).at(-1),'third@example.test');
 assert.equal(Object.hasOwn(contactCopy[0],'email'),false);
 for(const domain of ['sberbank.ru','sber.ru','sba.ru','sberfactoring.ru','example.test','sbrf.ru.example.test'])assert.equal(directory.mailContour(`omega@${domain}`),'sigma');
 for(const domain of ['OMEGA.SBRF.RU','sbrf.ru','omega.example.test','омега.example.test'])assert.equal(directory.mailContour(`person@${domain}`),'alpha');
 const legacy={...stored.contacts[0],alpha:'',email:'person@omega.sbrf.ru'};
 const migrated=directory.decode(JSON.stringify({format:'relief-contacts-v1',contacts:[legacy]}))[0];
 assert.equal(migrated.alpha,legacy.email);
 assert.equal(migrated.sigma,legacy.sigma);
 assert.equal(Object.hasOwn(migrated,'email'),false);
 for(const teamMembers of [null,['missing'],['p1','p1']]){
   task.teamMembers=teamMembers;
   assert.throws(()=>M.decode(M.encode(stored)));
 }
});

test('Legacy v1 format round-trips multiple senders and independent assignments in JSON and JS',()=>{
 const s=M.demo(), t=s.tasks[0];
 delete t.from; delete t.sent; delete t.waitFor; delete t.expect;
 t.senders=['p2','p1'];
 t.assignments=[
   {person:'p1',kind:'sent',text:'Сверить роли',due:'2027-01-04',status:'done'},
   {person:'p2',kind:'wait',text:'Прислать отчёт',due:'2027-01-08',status:'open'},
   {person:'p2',kind:'sent',text:'Проверить исключения',due:'',status:'open'}
 ];
 for(const js of [false,true]){
   const restored=M.decode(M.encode(s,js));
   assert.deepEqual(restored,s);
   assert.deepEqual(M.senders(restored.tasks[0]),t.senders);
   assert.deepEqual(M.assignments(restored.tasks[0]),t.assignments);
 }
});
test('Legacy fields do not repopulate explicitly empty new arrays',()=>{
 const s=M.demo(), t=s.tasks.find(x=>x.from&&x.sent&&x.waitFor);
 t.senders=[]; t.assignments=[];
 const restored=M.decode(M.encode(s)).tasks.find(x=>x.id===t.id);
 assert.deepEqual(restored,t);
 assert.deepEqual(M.senders(restored),[]);
 assert.deepEqual(M.assignments(restored),[]);
});
test('Legacy v1 format rejects invalid references and malformed new fields',()=>{
 const row={person:'p1',kind:'sent',text:'Сверить роли',due:'2027-01-04',status:'open'};
 for(const fields of [
   {senders:['p1','missing']}, {senders:['p1','p1']}, {senders:null}, {senders:'p1'},
   {assignments:null}, {assignments:[null]}, {assignments:[{...row,person:['p1','p2']}]},
   {assignments:[{...row,kind:'other'}]}, {assignments:[{...row,text:42}]},
   {assignments:[{...row,due:'2027-02-29'}]}, {assignments:[{...row,status:'ready'}]},
   {senders:['p1'],from:'missing'}, {assignments:[],waitFor:'missing'}
 ]){
   const s=M.demo(); Object.assign(s.tasks[0],fields);
   assert.throws(()=>M.decode(M.encode(s)),/Снимок повреждён/,JSON.stringify(fields));
 }
});
test('Legacy demo fixtures remain unchanged alongside examples of multiple participants',()=>{
 const now=Date.UTC(2027,0,6,12), sandbox={TaskModel:M};
 runInNewContext(readFileSync(new URL('../../workspace-v1/data/demo-data.js',import.meta.url),'utf8'),sandbox);
 const demo=M.decode(M.encode(sandbox.WorkspaceDemo.create(now)));
 assert.equal(demo.tasks.length,128);
 assert.equal(demo.contacts.length,8);
 assert.deepEqual(M.demo(now).tasks.map(t=>demo.tasks.find(x=>x.id===t.id)),M.demo(now).tasks);
 const example=demo.tasks.find(t=>t.id==='archive-0-3');
 assert.ok(M.senders(example).length>1);
 const rows=M.assignments(example);
 assert.deepEqual(new Set(rows.map(a=>a.kind)),new Set(['sent','wait']));
 assert.deepEqual(new Set(rows.map(a=>a.status)),new Set(['open','done']));
 assert.equal(new Set(rows.map(a=>a.person)).size,rows.length);
 assert.equal(new Set(rows.map(a=>a.text)).size,rows.length);
 assert.equal(new Set(rows.map(a=>a.due)).size,rows.length);
 assert.ok(rows.some(a=>a.status==='open'&&Date.parse(a.due)<now));
});
test('Saved delegations appear in every workspace view without becoming parent tasks',async()=>{
 const b=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
 try {
 const p=await b.newPage({viewport:{width:1440,height:950}});p.setDefaultTimeout(5000);
 const errors=[], external=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route(/^https?:\/\//,r=>{external.push(r.request().url());return r.abort();});
 await p.clock.setFixedTime(new Date(2027,0,6,12));
 await p.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
 const a=p.frameLocator('#tasks-pane'), nav=p.locator('#task-sections');
 const title='Совместная проверка', search=a.getByLabel('Поиск',{exact:true});
 const today='2027-01-06';
 await a.getByText('Задач: 128 из 128',{exact:true}).waitFor();
 await nav.getByRole('button',{name:'Создание и редактирование задач'}).click();
 await a.getByLabel('Название',{exact:true}).fill(title);
 await a.getByLabel('Зависит от задачи').selectOption('demo-1');
 const senders=a.locator('[data-sender-group]');
 for(const [i,id] of ['p1','p2'].entries()){
   await senders.getByRole('button',{name:'Добавить строку'}).click();
   await senders.locator('select').nth(i).selectOption(id);
 }
 for(const [kind,person,text] of [['sent','p1','Сверить роли'],['wait','p2','Прислать отчёт']]){
   await a.locator(`[data-add-assignment=${kind}]`).click();
   const row=a.locator('.assignment-editor').last();
   await row.getByLabel('Ответственный').selectOption(person);
   await row.getByLabel('Что нужно сделать',{exact:true}).fill(text);
   await row.getByLabel('Срок').fill(today);
 }
 if(process.env.TASK_QA_DIR) await p.screenshot({path:`${process.env.TASK_QA_DIR}/relief-delegations.png`});
 await a.getByRole('button',{name:'Сохранить и вернуться'}).click();
 const card=a.locator('.ticket').filter({hasText:title});
 await a.getByText('Задач: 129 из 129',{exact:true}).waitFor();
 await card.getByText('Сверить роли',{exact:true}).waitFor();
 await card.getByText('Прислать отчёт',{exact:true}).waitFor();
 assert.equal(await card.count(),1);
 assert.equal(await card.locator('.ticket-assignments button').count(),0,'Поручения меняются только в редакторе');
 await card.getByText('2 из 2 открыто',{exact:true}).waitFor();
 const sentRow=card.getByRole('listitem').filter({hasText:'Сверить роли'});
 assert.match(await sentRow.innerText(),/Анна Морозова.*Открыто/s);
 assert.equal(await sentRow.locator('time').getAttribute('datetime'),today);
 await card.getByRole('button',{name:title}).click();
 const preview=a.getByRole('dialog',{name:'Просмотр задачи'});
 assert.match(await preview.innerText(),/Анна.+Илья/s);
 await preview.getByRole('button',{name:'Редактировать задачу'}).click();
 await a.locator('.assignment-editor').first().getByLabel('Статус').selectOption('done');
 await a.getByRole('button',{name:'Сохранить и вернуться'}).click();
 await card.getByText('1 из 2 открыто',{exact:true}).waitFor();
 await search.fill(title);
 await nav.getByRole('button',{name:'Люди и поручения'}).click();
 const person=a.locator('.person-detail');
 const people=a.locator('.person-row');
 await people.filter({hasText:'Анна Морозова'}).click();
 await person.getByText('Сверить роли',{exact:true}).waitFor();
 assert.equal(await person.getByText('Прислать отчёт',{exact:true}).count(),0);
 await person.getByText('Выполнено',{exact:true}).first().waitFor();
 await people.filter({hasText:'Илья Волков'}).click();
 await person.getByText('Прислать отчёт',{exact:true}).waitFor();
 assert.equal(await person.getByText('Сверить роли',{exact:true}).count(),0);
 for(const name of ['Анна Морозова','Илья Волков']){
   await people.filter({hasText:name}).click();
   await person.getByRole('region',{name:'Поставил задачи'}).getByRole('button',{name:title,exact:true}).waitFor();
 }

 await nav.getByRole('button',{name:'Карта зависимостей'}).click();
 await a.locator('.map-node').filter({hasText:title}).getByText(/Поручения: 1 из 2 открыто/).waitFor();
 await nav.getByRole('button',{name:'Календарь',exact:true}).click();
 await a.getByLabel('Даты',{exact:true}).selectOption('due');
 const week=a.locator('[data-calendar-week]');
 const deadline=week.locator(`[data-date="${today}"]`);
 await deadline.getByRole('button',{name:/Поручение: Прислать отчёт/}).click();
 await preview.getByText(title,{exact:true}).waitFor();
 await preview.getByRole('button',{name:'Закрыть данные'}).click();
 await a.getByRole('button',{name:'Месяц',exact:true}).click();
 const month=a.locator(`[data-month-date="${today}"]`);
 await month.getByRole('button',{name:/Поручение: Прислать отчёт/}).waitFor();
 for(const scale of ['Квартал','Год']){
   await a.getByRole('button',{name:scale,exact:true}).click();
   const date=a.locator(`.calendar-mini [data-calendar-day="${today}"]`);
   assert.equal(await date.getAttribute('data-load'),'0');
   assert.match(await date.getAttribute('aria-label'),/задач: 0 · поручений: 2$/);
 }
 await a.locator(`.calendar-mini [data-calendar-day="${today}"]`).click();
 const agenda=a.getByRole('dialog');
 await agenda.getByText('Сроки задач и поручений · задач: 0',{exact:true}).waitFor();
 await agenda.getByRole('heading',{name:'Сроки поручений · 2'}).waitFor();
 await agenda.getByRole('listitem').filter({hasText:'Сверить роли'}).getByRole('button',{name:title,exact:true}).click();
 await preview.getByText(title,{exact:true}).waitFor();
 await preview.getByRole('button',{name:'Закрыть данные'}).click();
 await a.getByLabel('Даты',{exact:true}).selectOption('done');
 await a.locator(`.calendar-mini [data-calendar-day="${today}"]`).click();
 await agenda.getByText('Завершение задачи · задач: 0',{exact:true}).waitFor();
 assert.equal(await agenda.getByRole('heading',{name:/Сроки поручений/}).count(),0);
 await agenda.getByRole('button',{name:'Закрыть данные'}).click();
 await nav.getByRole('button',{name:'Статистика',exact:true}).click();
 const stats=a.getByRole('region',{name:'Делегированные подзадачи',exact:true});
 await stats.getByText('Всего: 2',{exact:true}).waitFor();
 await stats.getByText('Открыто: 1',{exact:true}).waitFor();
 await stats.getByText('Выполнено: 1',{exact:true}).waitFor();
 await stats.getByText('Просрочено: 0',{exact:true}).waitFor();
 assert.match(await a.locator('.dashboard-filter p').innerText(),/^1 в выборке/);
 await a.getByRole('button',{name:/Люди и источники/}).click();
 await a.getByRole('button',{name:'Связанные задачи: 1',exact:true}).click();
 const uniqueParents=a.locator('[data-stat-view="people"] [data-stat-list]');
 assert.equal(await uniqueParents.getByRole('button',{name:title,exact:true}).count(),1);
 await a.getByRole('button',{name:'Илья Волков · Ждём ответа: 1',exact:true}).waitFor();
 await a.getByRole('button',{name:'Илья Волков · Отправлено: 0',exact:true}).waitFor();
 await a.getByLabel('Стадия',{exact:true}).selectOption('waiting');
 await stats.getByText('Всего: 0',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 assert.deepEqual(external,[]);
 } finally {await b.close();}
});
