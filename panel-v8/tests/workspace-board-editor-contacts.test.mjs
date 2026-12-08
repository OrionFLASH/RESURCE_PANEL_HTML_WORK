import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';

async function scenario(run){
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:950}});
    page.setDefaultTimeout(2500);
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    await run(page,page.frameLocator('#tasks-pane'));
  } finally {await browser.close();}
}

test('Kanban moves cards by mouse without native drag events and by a stage control',()=>scenario(async(page,app)=>{
  const card=app.locator('.lane[data-stage=inbox] .ticket').first();
  const id=await card.getAttribute('data-task-key');
  const from=await card.locator('.task-title').boundingBox();
  const to=await app.locator('.lane[data-stage=active] .lane-title').boundingBox();
  await page.mouse.move(from.x+15,from.y+8);
  await page.mouse.down();
  await page.mouse.move(to.x+30,to.y+12,{steps:14});
  await page.mouse.up();
  const moved=app.locator(`[data-stage=active] [data-task-key="${id}"]`);
  await moved.waitFor();
  assert.equal(await moved.getByRole('combobox',{name:'Переместить задачу'}).count(),0);
  await moved.locator('.task-title').click();
  const dialog=app.getByRole('dialog');
  const stages=dialog.getByRole('group',{name:'Стадия задачи'});
  await stages.waitFor();
  assert.equal(await stages.getByRole('button').count(),5);
  assert.equal(await stages.getByRole('button',{name:'В работе'}).getAttribute('aria-pressed'),'true');
  const unexpected=[];
  page.on('dialog',async prompt=>{unexpected.push(prompt.type());await prompt.dismiss();});
  await stages.getByRole('button',{name:'Ожидание'}).click();
  assert.equal(await stages.getByRole('button',{name:'Ожидание'}).getAttribute('aria-pressed'),'true');
  assert.deepEqual(unexpected,[]);
  await dialog.getByRole('button',{name:'Закрыть данные',exact:true}).click();
  await app.locator(`[data-stage=waiting] [data-task-key="${id}"]`).waitFor();
}));

test('Kanban opens task details on a single click and edits directly on a double click',()=>scenario(async(page,app)=>{
  const card=app.locator('.board .ticket[data-task-key="demo-1"]').first();
  const title=card.locator('.task-title');
  const expected=await title.textContent();
  const preview=app.getByRole('dialog',{name:'Просмотр задачи'});
  await title.click();
  await preview.waitFor();
  await preview.getByRole('button',{name:'Закрыть данные'}).click();
  for(const target of [title,card.locator('.ticket-meta')]) {
    await target.dblclick({delay:110});
    await app.getByRole('heading',{name:'Редактирование задачи',exact:true}).waitFor();
    assert.equal(await app.getByLabel('Название',{exact:true}).inputValue(),expected);
    assert.equal(await preview.isVisible(),false);
    await app.getByRole('button',{name:'Назад без сохранения',exact:true}).click();
  }
}));

test('Discarding an Outlook draft lets the Kanban double click edit the selected task',()=>scenario(async(page,app)=>{
  const card=app.locator('.board .ticket[data-task-key="demo-1"]').first();
  const title=card.locator('.task-title'), expected=await title.textContent();
  const field=app.getByLabel('Название',{exact:true});
  const subject='Черновик из Outlook';
  const buffer=await app.locator('body').evaluate((_,subject)=>{
    const {burn,TypeEnum}=TaskMsg;
    const bytes=Array.from(subject+'\0').flatMap(ch=>[ch.charCodeAt(0)&255,ch.charCodeAt(0)>>8]);
    return Array.from(burn([{name:'Root Entry',type:TypeEnum.ROOT,length:0,children:[1]},
      {name:'__substg1.0_0037001F',type:TypeEnum.DOCUMENT,length:bytes.length,binaryProvider:()=>bytes}]));
  },subject);
  const importMail=async()=>{
    await app.locator('#outlook-file').setInputFiles({name:'discard.msg',mimeType:'application/vnd.ms-outlook',buffer:Buffer.from(buffer)});
    await app.locator('#files').getByText('discard.msg',{exact:true}).waitFor();
    assert.equal(await field.inputValue(),subject);
  };
  const edit=async()=>{
    await app.getByRole('heading',{name:'Редактирование задачи',exact:true}).waitFor();
    assert.equal(await field.inputValue(),expected);
    assert.equal(await app.locator('#files').getByText('discard.msg',{exact:true}).count(),0);
  };
  const back=app.getByRole('button',{name:'Назад без сохранения',exact:true});
  const doubleClick=()=>title.dblclick({delay:110});

  await importMail();
  page.once('dialog',prompt=>prompt.accept());
  await back.click();
  await doubleClick();
  await edit();
  await back.click();

  // The sidebar intentionally preserves drafts. Opening another task must offer a choice.
  await importMail();
  await page.getByRole('button',{name:'Канбан',exact:true}).click();
  await title.waitFor();
  const [declined]=await Promise.all([
    page.waitForEvent('dialog',{timeout:2500}).then(async prompt=>{await prompt.dismiss();return prompt.type();}),doubleClick()
  ]);
  assert.equal(declined,'confirm');
  await title.waitFor();
  await page.getByRole('button',{name:'Создание и редактирование задач'}).click();
  await app.locator('#files').getByText('discard.msg',{exact:true}).waitFor();
  assert.equal(await field.inputValue(),subject);
  await page.getByRole('button',{name:'Канбан',exact:true}).click();
  const [accepted]=await Promise.all([
    page.waitForEvent('dialog',{timeout:2500}).then(async prompt=>{await prompt.accept();return prompt.type();}),doubleClick()
  ]);
  assert.equal(accepted,'confirm');
  await edit();
}));

test('Switching to Links or Kanban keeps the same unfinished task and its uploaded material',()=>scenario(async(page,app)=>{
  const editor=page.getByRole('button',{name:'Создание и редактирование задач'});
  await editor.click();
  await app.getByLabel('Название',{exact:true}).fill('Не потерять черновик');
  await app.locator('#add-files').setInputFiles({name:'example.txt',mimeType:'text/plain',buffer:Buffer.from('test')});
  await app.locator('#files').getByText('example.txt',{exact:true}).waitFor();
  await page.locator('#links-nav > summary').click();
  await page.locator('body[data-area=links]').waitFor();
  await page.locator('#tasks-nav > summary').click();
  await app.getByLabel('Название',{exact:true}).waitFor();
  assert.equal(await app.getByLabel('Название',{exact:true}).inputValue(),'Не потерять черновик');
  await page.getByRole('button',{name:'Канбан',exact:true}).click();
  await app.locator('.lane').first().waitFor();
  await editor.click();
  await app.locator('#files').getByText('example.txt',{exact:true}).waitFor();
  assert.equal(await app.getByLabel('Название',{exact:true}).inputValue(),'Не потерять черновик');
}));

test('Add an employee from an assignment, preselect them, and keep a unique padded personnel number',()=>scenario(async(page,app)=>{
  await page.getByRole('button',{name:'Создание и редактирование задач'}).click();
  await app.getByLabel('Название',{exact:true}).fill('Новая задача');
  const group=app.locator('[data-assignment-kind=sent]');
  await group.getByRole('button',{name:'Добавить строку'}).click();
  const row=group.locator('.assignment-editor');
  await row.getByLabel('Что нужно сделать',{exact:true}).fill('Сверить отчёт');
  await row.getByRole('button',{name:'Новый сотрудник'}).click();
  await app.getByLabel('Имя',{exact:true}).fill('Тестовый');
  await app.getByLabel('Отчество',{exact:true}).fill('Иванович');
  const mobile=app.getByLabel('Мобильный телефон',{exact:true});
  await mobile.pressSequentially('9107100456');
  assert.equal(await mobile.inputValue(),'+7 (910) 710-04-56');
  await app.getByLabel('Табельный номер',{exact:true}).fill('123');
  await app.getByRole('button',{name:'Сохранить контакт'}).click();
  assert.equal(await row.locator('[data-contact-picker] option:checked').textContent(),'Тестовый Иванович');
  assert.equal(await row.getByLabel('Что нужно сделать',{exact:true}).inputValue(),'Сверить отчёт');
  await row.getByRole('button',{name:'Новый сотрудник'}).click();
  await app.getByLabel('Имя',{exact:true}).fill('Дубликат');
  await app.getByLabel('Табельный номер',{exact:true}).fill('00000123');
  await app.getByRole('button',{name:'Сохранить контакт'}).click();
  await app.getByText('Этот табельный номер уже используется.',{exact:true}).waitFor();
  assert.deepEqual(await app.locator('#contact-form').evaluate(()=>{
    const P=window.ReliefContacts;
    const contact={id:'p1',name:'Тестовый',team:'',sigma:'',alpha:'',personnelNumber:'123'};
    const decode=(...contacts)=>P.decode(JSON.stringify({format:'relief-contacts-v1',contacts}));
    let rejected=false;
    try{decode(contact,{...contact,id:'p2',personnelNumber:'00000123'});}catch{rejected=true;}
    return [decode(contact)[0].personnelNumber,P.displayPersonnelNumber('00000000000000000123'),P.displayPersonnelNumber('00000000123456789012'),P.personnelNumber(''),P.personnelNumber('1e3'),rejected];
  }),['00000000000000000123','00000123','123456789012','',null,true]);
  await app.getByRole('button',{name:'Закрыть данные',exact:true}).click();
  const senders=app.locator('[data-sender-group]');
  await senders.getByRole('button',{name:'Добавить строку'}).click();
  await senders.getByLabel('Отправитель',{exact:true}).first().selectOption('p1');
  await senders.getByRole('button',{name:'Добавить строку'}).click();
  await senders.getByRole('button',{name:'Новый отправитель'}).last().click();
  await app.getByLabel('Имя',{exact:true}).fill('Отправитель');
  await app.getByLabel('Табельный номер',{exact:true}).fill('123456789012');
  await app.getByRole('button',{name:'Сохранить контакт'}).click();
  assert.equal(await senders.locator('select option:checked').last().textContent(),'Отправитель');
  assert.equal(await senders.getByLabel('Отправитель',{exact:true}).first().inputValue(),'p1');
  assert.equal(await app.getByLabel('Название',{exact:true}).inputValue(),'Новая задача');
}));
