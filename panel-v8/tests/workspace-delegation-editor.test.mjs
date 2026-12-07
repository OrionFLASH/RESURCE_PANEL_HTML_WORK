import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium,webkit}=createRequire(import.meta.url)('../../node_modules/playwright');
const rowLabel={sent:'Кому отправлено',wait:'От кого ждём'};

async function withWorkspace(run,{demo=false,hashDemo=false}={}) {
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:950}});
    page.setDefaultTimeout(5000);
    const errors=[]; page.on('pageerror',e=>errors.push(e.message));
    await page.goto(new URL(`../../workspace-v1/index.html${hashDemo?'#demo':demo?'?mode=demo#demo':'#tasks'}`,import.meta.url).href);
    const app=page.frameLocator('#tasks-pane'), nav=page.locator('#task-sections');
    const menu=name=>nav.getByRole('button',{name,exact:true}).click();
    await app.locator('#count').waitFor();
    await run({page,app,menu});
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}

async function addRow(app,{kind,person,text,due,status='open'}) {
  await app.locator(`[data-add-assignment=${kind}]`).click();
  const row=app.getByRole('group',{name:rowLabel[kind],exact:true}).locator('.assignment-editor').last();
  if(person) await row.getByLabel('Ответственный',{exact:true}).selectOption(person);
  await row.getByLabel('Что нужно сделать',{exact:true}).fill(text);
  await row.getByLabel('Срок',{exact:true}).fill(due);
  await row.getByLabel('Статус',{exact:true}).selectOption(status);
  return row;
}

const editTitle='Создание и редактирование задач';
const senderGroup=app=>app.locator('[data-sender-group]');
const senderValues=app=>senderGroup(app).locator('select').evaluateAll(rows=>rows.map(row=>row.value));
async function setSenders(app, ids){
  const group=senderGroup(app), rows=group.locator('select');
  while(await rows.count()>ids.length) await group.getByRole('button',{name:'Убрать строку'}).last().click();
  while(await rows.count()<ids.length) await group.getByRole('button',{name:'Добавить строку'}).click();
  for(const [i,id] of ids.entries())await rows.nth(i).selectOption(id);
}
const save=app=>app.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
const preview=app=>app.getByRole('dialog',{name:'Просмотр задачи',exact:true});
const edit=app=>preview(app).getByRole('button',{name:'Редактировать задачу',exact:true}).click();
const open=app=>app.getByRole('button',{name:'Получить подтверждение от поддержки',exact:true}).click();

test('Editor persists repeated assignments and legacy data; preview and search use canonical participants',()=>withWorkspace(async({page,app})=>{
  const snapshot=await app.locator('body').evaluate(()=>{
    const legacy=TaskModel.demo().tasks.find(t=>t.id==='demo-4');
    const contacts=TaskModel.demo().contacts.map(p=>({...p,name:p.name+' ▷'}));
    const isolated=TaskModel.task({title:'Отдельная задача',expect:'Самостоятельное ожидание без контакта'});
    return TaskModel.encode({version:1,sample:false,tasks:[legacy,isolated],contacts});
  });
  await page.getByRole('button',{name:'Резервные копии',exact:true}).click();
  const archive={format:'relief-workspace-backup-v1',mode:'work',tasks:JSON.parse(snapshot),notes:{format:'relief-knowledge-v1',notes:[]}};
  await page.locator('#backup-file-all').setInputFiles({name:'tasks.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(archive))});
  await page.getByRole('button',{name:'Подтвердить восстановление'}).click();
  await page.getByText(/Восстановление завершено/).waitFor();
  await page.getByRole('button',{name:'Канбан',exact:true}).click();
  await open(app);
  await preview(app).getByText('Подтверждение заявки',{exact:true}).waitFor();
  await edit(app);
  assert.deepEqual(await senderValues(app),['p1']);
  const rows=app.locator('.assignment-editor');
  assert.equal(await rows.count(),2);
  assert.equal(await rows.first().getByLabel('Что нужно сделать',{exact:true}).inputValue(),'Напомнить Илье');
  await setSenders(app,['p1','p3']);
  const incomplete=await addRow(app,{kind:'sent',text:'Подготовить macromarker',due:'2027-01-19',status:'done'});
  await save(app);
  assert.equal(await incomplete.getByLabel('Ответственный',{exact:true}).evaluate(s=>s.validity.valueMissing),true);
  await incomplete.getByLabel('Ответственный',{exact:true}).selectOption('p4');
  await addRow(app,{kind:'wait',person:'p3',text:'Вернуть <результат>',due:'2027-01-21'});
  await page.setViewportSize({width:390,height:844});
  assert.ok(await app.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await save(app);
  await open(app);
  const dialog=preview(app);
  assert.match(await dialog.innerText(),/Анна Морозова ▷, Мария Лебедева ▷/);
  for(const text of ['Денис Орлов ▷','Подготовить macromarker','Выполнено','Вернуть <результат>','Открыто','Подтверждение заявки']) {
    await dialog.getByText(text,{exact:true}).first().waitFor();
  }
  assert.equal(await dialog.locator('.assignment-preview').filter({hasText:'Вернуть <результат>'}).locator('time').getAttribute('datetime'),'2027-01-21');
  await dialog.getByRole('button',{name:'Закрыть данные',exact:true}).click();
  for(const query of ['macromarker','Мария Лебедева','Денис Орлов','Самостоятельное ожидание без контакта']) {
    await app.locator('#search').fill(query);
    await app.getByText('Задач: 1 из 2',{exact:true}).waitFor();
  }
  await app.locator('#search').clear();
  await app.getByText('Сохранено локально',{exact:true}).waitFor({state:'attached'});
  await page.reload();
  await open(app); await edit(app);
  assert.deepEqual(await senderValues(app),['p1','p3']);
  assert.equal(await rows.count(),4);
  assert.equal(await incomplete.getByLabel('Статус',{exact:true}).inputValue(),'done');
  assert.equal(await app.getByLabel('Следующий шаг',{exact:true}).inputValue(),'Напомнить Илье');
  await setSenders(app,[]);
  for(let i=0;i<4;i++) await rows.first().getByRole('button',{name:'Убрать строку',exact:true}).click();
  await save(app); await open(app);
  assert.equal(await dialog.getByText('Кто прислал',{exact:true}).count(),0);
  assert.equal(await dialog.locator('.assignment-preview').count(),0);
  await dialog.getByRole('button',{name:'Закрыть данные',exact:true}).click();
  await app.locator('#search').fill('Подтверждение заявки');
  await app.getByText('Задач: 0 из 2',{exact:true}).waitFor();
  await app.locator('#search').clear();
  await open(app);
  await edit(app);
  assert.equal(await rows.count(),0);
}));

test('Editor protects unsaved sender and row edits on navigation and unload',()=>withWorkspace(async({page,app,menu})=>{
  await menu(editTitle);
  const shouldWarn=()=>app.locator('body').evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
  assert.equal(await shouldWarn(),false);
  await setSenders(app,['p1','p2']);
  assert.equal(await shouldWarn(),true);
  await setSenders(app,[]);
  assert.equal(await shouldWarn(),false);
  const row=await addRow(app,{kind:'wait',person:'p3',text:'Не терять строку',due:'2027-01-25'});
  await menu('Календарь');
  await app.locator('body[data-view=calendar]').waitFor();
  await menu(editTitle);
  assert.equal(await row.getByLabel('Срок',{exact:true}).inputValue(),'2027-01-25');
  assert.equal(await shouldWarn(),true);
  await setSenders(app,['p1','p2']);
  await app.getByRole('button',{name:'Добавить или изменить контакт',exact:true}).click();
  await app.getByLabel('Имя',{exact:true}).fill('Новый контакт для поручения');
  await app.getByRole('button',{name:'Сохранить контакт',exact:true}).click();
  await app.getByRole('button',{name:'Закрыть данные',exact:true}).click();
  assert.deepEqual(await senderValues(app),['p1','p2']);
  assert.equal(await row.getByLabel('Ответственный',{exact:true}).inputValue(),'p3');
  assert.equal(await row.getByLabel('Ответственный',{exact:true}).getByRole('option',{name:'Новый контакт для поручения'}).count(),1);
  const dialogs=[];
  const accept=d=>{dialogs.push(d.type());return d.accept();};
  page.on('dialog',accept);
  await page.getByRole('link',{name:'Вернуться к рабочим данным'}).click();
  await page.waitForURL(url=>url.hash==='#tasks');
  await app.getByText('Задач: 0 из 0',{exact:true}).waitFor();
  page.off('dialog',accept);
  assert.deepEqual(dialogs,['confirm']);
},{hashDemo:true}));

test('Outlook imports add unique matching senders without replacing a manual selection',()=>withWorkspace(async({app,menu})=>{
  await menu(editTitle);
  await setSenders(app,['p3']);
  const mail=await app.locator('body').evaluate(()=>{
    const {burn,TypeEnum}=TaskMsg;
    const doc=(tag,value)=>{
      const bytes=value instanceof Array?value:Array.from(value+'\0').flatMap(c=>[c.charCodeAt(0)&255,c.charCodeAt(0)>>8]);
      return {name:'__substg1.0_'+tag,type:TypeEnum.DOCUMENT,length:bytes.length,binaryProvider:()=>bytes};
    };
    return ['p1@sigma.example','P2@ALPHA.EXAMPLE','p1@alpha.example','unknown@example.test'].map(address=>Array.from(burn([
      {name:'Root Entry',type:TypeEnum.ROOT,length:0,children:[1,2,3,4]},doc('0037001F','Проверка импорта Outlook'),doc('1000001F','Текст из тестового письма'),doc('0C1F001F',address),
      {name:'__attach_version1.0_#00000000',type:TypeEnum.DIRECTORY,length:0,children:[5,6]},doc('3707001F','details.txt'),doc('37010102',[65,66])
    ])));
  });
  await app.locator('#add-files').setInputFiles(mail.map((bytes,i)=>({name:`sample-${i}.msg`,mimeType:'application/vnd.ms-outlook',buffer:Buffer.from(bytes)})));
  await app.getByText('sample-3.msg',{exact:true}).waitFor();
  assert.deepEqual(await senderValues(app),['p3','p1','p2']);
  assert.equal(await app.getByLabel('Название',{exact:true}).inputValue(),'Проверка импорта Outlook');
  assert.equal(await app.locator('#task-form [name=source]').inputValue(),'mail');
  assert.equal(await app.getByText('details.txt',{exact:true}).count(),4);
  await save(app);
  await app.getByRole('button',{name:'Проверка импорта Outlook',exact:true}).click();
  assert.match(await preview(app).innerText(),/Мария Лебедева, Анна Морозова, Илья Волков/);
},{demo:true}));

test('Outlook MSG reads Cyrillic ANSI names and text, with or without a declared code page',()=>withWorkspace(async({app,menu})=>{
  await menu(editTitle);
  const samples=await app.locator('body').evaluate(()=>{
    const {burn,TypeEnum}=TaskMsg;
    const cp=new TextDecoder('windows-1251').decode(Uint8Array.from({length:256},(_,i)=>i));
    const ansi=s=>Array.from(s,c=>cp.indexOf(c));
    const western=s=>Array.from(s,c=>c.charCodeAt(0));
    const doc=(name,bytes)=>({name,type:TypeEnum.DOCUMENT,length:bytes.length,binaryProvider:()=>bytes});
    return ['declared','legacy','html','utf8','western'].map(mode=>{
      const encode=mode==='utf8'?s=>new TextEncoder().encode(s):mode==='western'?western:ansi;
      const prop=(tag,s)=>doc('__substg1.0_'+tag,[...encode(s),0]);
      const props=new Uint8Array(48),dv=new DataView(props.buffer);
      dv.setUint32(32,mode==='html'?0x3fde0003:0x3ffd0003,true); dv.setUint32(40,1251,true);
      const entries=[{name:'Root Entry',type:TypeEnum.ROOT,length:0,children:[1,2,3,4]},
        prop('0037001E',mode==='western'?'Mon résumé':'Проверка отчёта'),mode==='html'?doc('__substg1.0_10130102',ansi('<p>Пожалуйста, пришлите отчёт.</p>')):prop('1000001E',mode==='western'?'Merci, André.':'Пожалуйста, пришлите отчёт.'),prop('0C1A001E',mode==='western'?'André':'Анна Морозова'),
        {name:'__attach_version1.0_#00000000',type:TypeEnum.DIRECTORY,length:0,children:[5,6]},prop('3707001E',mode==='western'?'résumé.txt':'Отчёт.txt'),doc('__substg1.0_37010102',[65,66])];
      if(['declared','html'].includes(mode)){entries[0].children.push(entries.length);entries.push(doc('__properties_version1.0',Array.from(props)));}
      return Array.from(burn(entries));
    });
  });
  await app.locator('#add-files').setInputFiles(samples.map((bytes,i)=>({name:`russian-${i}.msg`,mimeType:'application/vnd.ms-outlook',buffer:Buffer.from(bytes)})));
  await app.getByText('russian-4.msg',{exact:true}).waitFor();
  assert.equal(await app.getByLabel('Название',{exact:true}).inputValue(),'Проверка отчёта');
  assert.equal(await app.getByText('Отчёт.txt',{exact:true}).count(),4);
  assert.equal(await app.getByText('résumé.txt',{exact:true}).count(),1);
  const previews=app.locator('#files details');
  assert.deepEqual(await previews.locator('summary').allTextContents(),[...Array(4).fill('Проверка отчёта'),'Mon résumé']);
  assert.deepEqual(await previews.locator('.mail-body').allTextContents(),[...Array(4).fill('Пожалуйста, пришлите отчёт.'),'Merci, André.']);
  assert.equal(await previews.getByText('Анна Морозова',{exact:true}).count(),4);
},{demo:true}));

test('Task mail includes all roles from unsaved edits and supports an external CC',()=>withWorkspace(async({app,menu})=>{
  await menu(editTitle);
  await app.getByLabel('Название',{exact:true}).fill('Тема из редактора');
  await setSenders(app,['p1','p2']);
  await addRow(app,{kind:'sent',person:'p4',text:'Отдельное действие для Дениса',due:''});
  await addRow(app,{kind:'wait',person:'p1',text:'Уже получено',due:'',status:'done'});
  const openWait=await addRow(app,{kind:'wait',person:'p3',text:'Ожидаемый результат для Марии',due:''});
  const sent=app.getByRole('group',{name:rowLabel.sent,exact:true}).locator('.assignment-editor');
  const mail=app.getByRole('dialog',{name:'Черновик письма',exact:true});
  const startMail=()=>app.getByRole('button',{name:'Письмо по задаче',exact:true}).click();
  const closeMail=()=>mail.getByRole('button',{name:'Закрыть данные',exact:true}).click();
  const recipient=mail.locator('[name=to]'), body=mail.locator('[name=body]');
  await startMail();
  const expected=['p1@sigma.example','p2@sigma.example','p3@sigma.example','p4@sigma.example','p4@alpha.example'].sort();
  const to=async()=> (await recipient.inputValue()).split(',').map(x=>x.trim()).sort();
  assert.deepEqual(await to(),expected);
  await mail.getByLabel('Добавить в копию из справочника').selectOption('p5@sigma.example');
  assert.equal(await mail.getByLabel('Копия (Cc)',{exact:true}).inputValue(),'p5@sigma.example');
  const uri=await mail.locator('form').evaluate(form=>{
    const data=new FormData(form);
    return ReliefContacts.mailto(data.get('to'),data.get('subject'),data.get('body'),data.get('cc')+', P1@SIGMA.EXAMPLE, p5@sigma.example');
  });
  assert.equal(new URL(uri).searchParams.get('cc'),'p5@sigma.example');
  assert.equal(await mail.getByLabel('Тема',{exact:true}).inputValue(),'Тема из редактора');
  assert.match(await body.inputValue(),/Ожидаю: Ожидаемый результат для Марии[\s\S]*Стадия: Входящие/);
  await closeMail();
  await openWait.getByLabel('Статус',{exact:true}).selectOption('done');
  await startMail();
  assert.deepEqual(await to(),expected);
  assert.match(await body.inputValue(),/Что нужно сделать: Отдельное действие для Дениса/);
  await closeMail();
  await sent.getByLabel('Статус',{exact:true}).selectOption('done');
  await startMail();
  assert.deepEqual(await to(),expected);
  assert.match(await body.inputValue(),/Задача: Тема из редактора/);
  assert.doesNotMatch(await body.inputValue(),/Ожидаю:|Что нужно сделать:/);
  await closeMail();
  await save(app);
  await app.getByRole('button',{name:'Тема из редактора',exact:true}).click();
  await preview(app).getByRole('button',{name:'Письмо по задаче',exact:true}).click();
  assert.deepEqual(await to(),expected);
  assert.equal(await mail.getByLabel('Копия (Cc)',{exact:true}).inputValue(),'');
},{demo:true}));
