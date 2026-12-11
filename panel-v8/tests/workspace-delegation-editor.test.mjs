import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const {chromium,webkit}=createRequire(import.meta.url)('../../node_modules/playwright');
const rowLabel={sent:'Кому отправлено',wait:'От кого ждём'};

async function withWorkspace(run,{demo=false,hashDemo=false,origin}={}) {
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:950}});
    page.setDefaultTimeout(5000);
    const errors=[]; page.on('pageerror',e=>errors.push(e.message));
    const entry=origin?new URL('/',origin):new URL('../../workspace-v1/index.html',import.meta.url);
    if(demo)entry.search='?mode=demo';
    entry.hash=demo||hashDemo?'#demo':'#tasks';
    if(origin)await page.route(/^https?:\/\//,route=>new URL(route.request().url()).origin===entry.origin?route.continue():route.abort());
    await page.goto(entry.href);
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

test('Outlook imports folded MIME headers and decodes the text part even under a .msg extension',()=>withWorkspace(async({app})=>{
  const title='Проверка отчёта';
  const b64=value=>Buffer.from(value).toString('base64');
  const buffer=Buffer.from([
    `Subject: =?UTF-8?B?${b64('Проверка ')}?=`, ` =?UTF-8?B?${b64('отчёта')}?=`,
    'From: =?windows-1251?Q?=C0=ED=ED=E0?= <anna@example.test>',
    'To: Test <test@example.test>', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="mail;part"', '',
    '--mail;part', 'Content-Type: text/plain; charset=windows-1251', 'Content-Transfer-Encoding: quoted-printable', '',
    '=CF=F0=E8=E2=E5=F2,=', ' =EC=E8=F0!', '--mail;part', 'Content-Type: text/html; charset=utf-8', '',
    '<p>HTML alternative</p>', '--mail;part--', ''
  ].join('\r\n'));
  await app.locator('#outlook-file').setInputFiles({name:'mime.msg',mimeType:'application/vnd.ms-outlook',buffer});
  await app.locator('#mail-import-summary').waitFor();
  assert.equal(await app.locator('#task-form [name=title]').inputValue(),title);
  assert.equal(await app.locator('#task-form [name=context]').inputValue(),'Привет, мир!');
  await app.locator('#files details summary').click();
  assert.match(await app.locator('#files details > p').first().textContent(),/Анна · anna@example\.test/);
},{demo:true}));

test('Locally supplied Outlook EML keeps its title and Cyrillic body', {skip:!process.env.WORKSPACE_PRIVATE_EML},()=>withWorkspace(async({app,page})=>{
  const buffer=await readFile(process.env.WORKSPACE_PRIVATE_EML);
  await app.locator('#outlook-file').setInputFiles({name:'sample.eml',mimeType:'message/rfc822',buffer});
  await app.locator('#mail-import-summary').waitFor();
  assert.equal(await app.locator('#task-form [name=title]').inputValue(),process.env.WORKSPACE_PRIVATE_EML_SUBJECT);
  const body=await app.locator('#task-form [name=context]').inputValue();
  assert.match(body,/[А-ЯЁа-яё]{4,}/u);
  assert.doesNotMatch(body,/\uFFFD/);
  assert.equal(createHash('sha256').update(body).digest('hex'),process.env.WORKSPACE_PRIVATE_EML_BODY_SHA256);
  await app.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
  await app.getByRole('button',{name:process.env.WORKSPACE_PRIVATE_EML_SUBJECT,exact:true}).waitFor();
  if(process.env.WORKSPACE_PRIVATE_EML_ORIGIN){
    const title=process.env.WORKSPACE_PRIVATE_EML_SUBJECT;
    await page.waitForFunction(title=>NavigatorStore.acknowledged('tasks')&&NavigatorStore.state.data.tasks.tasks.some(t=>t.title===title),title,{timeout:7000});
    const saved=await page.evaluate(title=>NavigatorStore.state.data.tasks.tasks.find(t=>t.title===title),title);
    assert.equal(saved.context,body);
    assert.deepEqual(Buffer.from(saved.files[0].data,'base64'),buffer);
  }
},{demo:!process.env.WORKSPACE_PRIVATE_EML_ORIGIN,origin:process.env.WORKSPACE_PRIVATE_EML_ORIGIN}));

test('Outlook MSG reads Cyrillic ANSI names and text, with or without a declared code page',()=>withWorkspace(async({app,page})=>{
  await app.getByRole('button',{name:'+ Новая задача',exact:true}).click();
  const samples=await app.locator('body').evaluate(()=>{
    const {burn,TypeEnum}=TaskMsg;
    const cp=new TextDecoder('windows-1251').decode(Uint8Array.from({length:256},(_,i)=>i));
    const ansi=s=>Array.from(s,c=>cp.indexOf(c));
    const western=s=>Array.from(s,c=>c.charCodeAt(0));
    const doc=(name,bytes)=>({name,type:TypeEnum.DOCUMENT,length:bytes.length,binaryProvider:()=>bytes});
    return ['declared','legacy','html','utf8','misdeclared','misdeclared-utf8','internet-utf8','internet-1251','western'].map(mode=>{
      const encode=['utf8','misdeclared-utf8','internet-utf8'].includes(mode)?s=>new TextEncoder().encode(s):mode==='western'?western:ansi;
      const prop=(tag,s)=>doc('__substg1.0_'+tag,[...encode(s),0]);
      const internetOnly=mode.startsWith('internet-');
      const conflicting=['misdeclared','misdeclared-utf8','western'].includes(mode)||internetOnly;
      const props=new Uint8Array(conflicting?80:48),dv=new DataView(props.buffer);
      dv.setUint32(32,mode==='html'?0x3fde0003:0x3ffd0003,true); dv.setUint32(40,conflicting?1252:1251,true);
      if(conflicting){dv.setUint32(48,0x3fde0003,true);dv.setUint32(56,65001,true);dv.setUint32(64,0x3ff10003,true);dv.setUint32(72,1049,true);}
      if(internetOnly){props.copyWithin(32,48);props.fill(0,64);}
      if(mode==='internet-1251'){dv.setUint32(40,1251,true);dv.setUint32(56,1033,true);}
      const entries=[{name:'Root Entry',type:TypeEnum.ROOT,length:0,children:[1,2,3,4]},
        prop('0037001E',mode==='western'?'Mon résumé':'Проверка отчёта'),mode==='html'?doc('__substg1.0_10130102',ansi('<p>Пожалуйста, пришлите отчёт.</p>')):prop('1000001E',mode==='western'?'Merci, André.':'Пожалуйста, пришлите отчёт.'),prop('0C1A001E',mode==='western'?'André':'Анна Морозова'),
        {name:'__attach_version1.0_#00000000',type:TypeEnum.DIRECTORY,length:0,children:[5,6]},prop('3707001E',mode==='western'?'résumé.txt':'Отчёт.txt'),doc('__substg1.0_37010102',[65,66])];
      if(conflicting||['declared','html'].includes(mode)){entries[0].children.push(entries.length);entries.push(doc('__properties_version1.0',Array.from(props)));}
      return Array.from(burn(entries));
    });
  });
  await app.locator('#add-files').setInputFiles(samples.map((bytes,i)=>({name:`russian-${i}.msg`,mimeType:'application/vnd.ms-outlook',buffer:Buffer.from(bytes)})));
  await app.getByText('russian-8.msg',{exact:true}).waitFor();
  assert.equal(await app.getByLabel('Название',{exact:true}).inputValue(),'Проверка отчёта');
  assert.equal(await app.getByText('Отчёт.txt',{exact:true}).count(),8);
  assert.equal(await app.getByText('résumé.txt',{exact:true}).count(),1);
  const previews=app.locator('#files details');
  assert.deepEqual(await previews.locator('summary').allTextContents(),[...Array(8).fill('Проверка отчёта'),'Mon résumé']);
  assert.deepEqual(await previews.locator('.mail-body').allTextContents(),[...Array(8).fill('Пожалуйста, пришлите отчёт.'),'Merci, André.']);
  assert.equal(await previews.getByText('Анна Морозова',{exact:true}).count(),8);
},{demo:true}));

test('Outlook MSG keeps declared Shift_JIS when a sample splits a character',()=>withWorkspace(async({app})=>{
  const message=await app.locator('body').evaluate(()=>{
    const {burn,TypeEnum}=TaskMsg;
    const doc=(name,bytes)=>({name,type:TypeEnum.DOCUMENT,length:bytes.length,binaryProvider:()=>bytes});
    const props=new Uint8Array(48),dv=new DataView(props.buffer);
    dv.setUint32(32,0x3ffd0003,true); dv.setUint32(40,932,true);
    const body=[...Array(8191).fill(65),0x83,0x41,0];
    const {data}=ReliefMsg.read(burn([{name:'Root Entry',type:TypeEnum.ROOT,length:0,children:[1,2,3]},
      doc('__substg1.0_0037001E',[0x83,0x41,0]),doc('__substg1.0_1000001E',body),doc('__properties_version1.0',Array.from(props))]));
    return {subject:data.subject,body:data.body?.replace(/\0$/,'').slice(-2)};
  });
  assert.deepEqual(message,{subject:'ア',body:'Aア'});
},{demo:true}));

test('Outlook MSG HTML preview respects real charset metadata and preserves text around malformed bytes',()=>withWorkspace(async({app})=>{
  const previews=await app.locator('body').evaluate(()=>{
    const {burn,TypeEnum}=TaskMsg;
    const utf8=s=>Array.from(new TextEncoder().encode(s));
    const cp=new TextDecoder('windows-1251').decode(Uint8Array.from({length:256},(_,i)=>i));
    const ansi=s=>Array.from(s,c=>cp.indexOf(c));
    const doc=(name,bytes)=>({name,type:TypeEnum.DOCUMENT,length:bytes.length,binaryProvider:()=>bytes});
    const preview=(markup,internet,message)=>{
      const tags=[];
      if(internet)tags.push([0x3fde0003,internet]);
      if(message)tags.push([0x3ffd0003,message]);
      const props=new Uint8Array(32+16*tags.length), dv=new DataView(props.buffer);
      tags.forEach(([tag,value],i)=>{dv.setUint32(32+16*i,tag,true);dv.setUint32(40+16*i,value,true);});
      return ReliefMsg.read(burn([{name:'Root Entry',type:TypeEnum.ROOT,length:0,children:[1,2]},
        doc('__substg1.0_10130102',markup),doc('__properties_version1.0',Array.from(props))])).html();
    };
    return [
      preview(utf8('<meta data-charset="windows-1252"><p>Проверка</p>'),65001,1252),
      preview([...utf8('<p>До'),255,...utf8('после</p>')],65001,1252),
      preview(ansi('<meta data-charset="windows-1252" title=" charset=windows-1252" charset="windows-1251"><p>Проверка</p>'),0,1252),
      preview(ansi('<meta content="text/html; charset=windows-1251" http-equiv="Content-Type"><p>Проверка</p>'),0,1252),
    ];
  });
  assert.deepEqual(previews,[
    '<meta data-charset="windows-1252"><p>Проверка</p>',
    '<p>До�после</p>',
    '<meta data-charset="windows-1252" title=" charset=windows-1252" charset="windows-1251"><p>Проверка</p>',
    '<meta content="text/html; charset=windows-1251" http-equiv="Content-Type"><p>Проверка</p>',
  ]);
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

test('Task team combines manual and Outlook participants and saves only reviewed contacts',()=>withWorkspace(async({page,app,menu})=>{
  await menu(editTitle);
  const team=app.getByRole('region',{name:'Команда задачи'});
  const add=team.getByRole('button',{name:'Добавить участника'});
  const members=()=>team.getByLabel('Участник',{exact:true}).locator('option:checked').allTextContents();
  await add.click();
  await team.getByLabel('Участник',{exact:true}).selectOption('p3');

  const bytes=await app.locator('body').evaluate(()=>{
    const {burn,TypeEnum}=TaskMsg;
    const doc=(name,bytes)=>({name,type:TypeEnum.DOCUMENT,length:bytes.length,binaryProvider:()=>bytes});
    const prop=(tag,value)=>doc('__substg1.0_'+tag,Array.from(value+'\0').flatMap(ch=>[ch.charCodeAt(0)&255,ch.charCodeAt(0)>>8]));
    const entries=[{name:'Root Entry',type:TypeEnum.ROOT,length:0,children:[1,2,3,4,5]},
      prop('0037001F','Задача из письма с командой'),prop('1000001F','Тестовый текст'),
      prop('0C1A001F','Анна Морозова'),prop('0C1F001F','/o=Sandbox/ou=Test/cn=anna'),prop('5D01001F','P1@SIGMA.EXAMPLE')];
    function recipient(type,fields){
      const index=entries.length;
      entries[0].children.push(index);
      const properties=new Uint8Array(24),data=new DataView(properties.buffer);
      data.setUint32(8,0x0c150003,true); data.setUint32(16,type,true);
      const files=[doc('__properties_version1.0',properties),...fields.map(([tag,value])=>prop(tag,value))];
      entries.push({name:`__recip_version1.0_#${String(index).padStart(8,'0')}`,type:TypeEnum.DIRECTORY,length:0,
        children:files.map((_,offset)=>index+1+offset)},...files);
    }
    recipient(1,[['3001001F','Лина Смирнова'],['3002001F','EX'],['3003001F','/o=Sandbox/ou=Test/cn=lina'],
      ['39FE001F','lina@example.test'],['3A06001F','Лина'],['3A11001F','Смирнова'],['3A17001F','Аналитик']]);
    recipient(2,[['3001001F','Лина Смирнова'],['3003001F','LINA@EXAMPLE.TEST']]);
    recipient(2,[['3001001F','Павел Орлов'],['3003001F','pavel@example.test']]);
    recipient(3,[['3001001F','Скрытый получатель'],['3003001F','hidden@example.test']]);
    return Array.from(burn(entries));
  });
  const file={name:'team.msg',mimeType:'application/vnd.ms-outlook',buffer:Buffer.from(bytes)};
  await app.locator('#add-files').setInputFiles(file);
  await app.getByRole('button',{name:'Проверить команду задачи'}).click();
  assert.deepEqual((await members()).map(label=>label.split(' · ')[0]),['Мария Лебедева','Анна Морозова','Лина Смирнова','Павел Орлов']);
  assert.deepEqual(await senderValues(app),['p1'],'Only the matched sender also fills the existing sender role');
  assert.equal(await app.locator('.assignment-editor').count(),0);
  await page.setViewportSize({width:390,height:844});
  const layout=await team.evaluate(el=>({
    client:el.clientWidth,scroll:el.scrollWidth,
    overflowing:[...el.querySelectorAll('div,label,select,button,small')].filter(node=>node.scrollWidth>node.clientWidth+1)
      .map(node=>[node.tagName,node.clientWidth,node.scrollWidth])
  }));
  assert.ok(layout.scroll<=layout.client+1,`Long email labels must fit the team section on a narrow screen: ${JSON.stringify(layout)}`);
  await page.setViewportSize({width:1440,height:950});

  const lina=team.locator('[data-team-row]').filter({has:app.locator('option:checked',{hasText:'Лина Смирнова'})});
  await lina.getByRole('button',{name:'Проверить контакт'}).click();
  const contact=app.getByRole('dialog',{name:'Справочник людей',exact:true});
  assert.equal(await contact.getByLabel('Имя',{exact:true}).inputValue(),'Лина');
  assert.equal(await contact.getByLabel('Фамилия',{exact:true}).inputValue(),'Смирнова');
  assert.equal(await contact.getByLabel('Сигма-адрес',{exact:true}).inputValue(),'lina@example.test');
  assert.equal(await contact.getByLabel('Должность',{exact:true}).inputValue(),'Аналитик');
  await contact.getByLabel('Сигма-адрес',{exact:true}).fill('lina.checked@example.test');
  await contact.getByRole('button',{name:/Сохранить/}).click();
  const pavel=team.locator('[data-team-row]').filter({has:app.locator('option:checked',{hasText:'Павел Орлов'})});
  await pavel.getByRole('button',{name:'Убрать из команды'}).click();

  await app.getByRole('button',{name:'Добавить или изменить контакт'}).click();
  assert.equal(await contact.locator('.contact-list').getByText('Лина Смирнова',{exact:true}).count(),0);
  await contact.getByRole('button',{name:'Закрыть данные'}).click();
  await save(app);
  await app.getByRole('button',{name:'Задача из письма с командой',exact:true}).click();
  const dialog=preview(app);
  assert.match(await dialog.innerText(),/Команда задачи\s+Мария Лебедева, Анна Морозова, Лина Смирнова/);
  await dialog.getByRole('button',{name:'Закрыть данные'}).click();
  await app.locator('#search').fill('Лина Смирнова');
  await app.locator('.ticket').getByRole('button',{name:'Задача из письма с командой',exact:true}).waitFor();
  await app.locator('#search').clear();
  await menu('Люди и поручения');
  const linaDirectory=app.getByRole('button',{name:/Лина Смирнова/}).first();
  await linaDirectory.click();
  await app.getByRole('region',{name:'Участвует в задачах'}).getByText('Задача из письма с командой',{exact:true}).waitFor();
  assert.equal(await app.getByText('lina.checked@example.test',{exact:true}).count(),1);
  assert.equal(await app.getByRole('button',{name:/Павел Орлов|Скрытый получатель/}).count(),0);

  await menu(editTitle);
  await add.click();
  await team.getByRole('button',{name:'Новый контакт'}).click();
  await contact.getByLabel('Имя',{exact:true}).fill('Контакт отменённого черновика');
  await contact.getByRole('button',{name:/Сохранить/}).click();
  page.once('dialog',dialog=>dialog.accept());
  await app.getByRole('button',{name:'Назад без сохранения'}).click();
  await menu('Люди и поручения');
  assert.equal(await app.getByRole('button',{name:/Контакт отменённого черновика/}).count(),0);
},{demo:true}));
