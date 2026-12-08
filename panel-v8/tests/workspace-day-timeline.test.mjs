import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {isAbsolute,relative,resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
import M from '../../workspace-v1/tasks/model.js';
const {chromium,webkit}=createRequire(import.meta.url)('../../node_modules/playwright');
const root=resolve(process.env.WORKSPACE_ROOT || fileURLToPath(new URL('../../workspace-v1/',import.meta.url)));
const entry=pathToFileURL(resolve(root,'index.html'));
const today='2026-12-06', tomorrow='2026-12-07', deadline='2026-12-15';
const nav=(page,view)=>page.locator(`#task-sections [data-task-view="${view}"]`);
const at=(date,time)=>+new Date(`${date}T${time}+03:00`);
const stage={id:'main',title:'Сверить расчёт',status:'done',plan:at(today,'08:00'),due:at(today,'11:00'),sessions:[{start:at(today,'09:00'),end:at(today,'09:45')}]};
const snapshot={version:1,sample:false,contacts:[],tasks:[
  M.task({id:'first',title:'Рабочая задача',project:'Аналитика',due:deadline,workStages:[stage]}),
  M.task({id:'untimed',title:'Начало без времени',startDate:today}),
  M.task({id:'future',title:'Этап позже',workStages:[{id:'main',title:'Проверить результат',status:'ready',sessions:[],plan:at('2026-12-10','10:00')}]}),
  M.task({id:'backlog',title:'Старый план',due:today}),
]};
async function run(fn,{demo=false,seed=true,data=snapshot}={}) {
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900},timezoneId:'Europe/Moscow'});
    await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
    page.setDefaultTimeout(2500);
    await page.clock.setFixedTime(new Date(`${today}T09:00:00Z`));
    const errors=[], outside=[], failed=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('requestfailed',r=>failed.push(r.url()));
    page.on('request',r=>{
      const url=new URL(r.url());
      if(['data:','about:'].includes(url.protocol)) return;
      if(url.protocol!=='file:') { outside.push(url.href); return; }
      const path=relative(root,fileURLToPath(url));
      if(isAbsolute(path)||path==='..'||path.startsWith('../')) outside.push(url.href);
    });
    await page.route(/^https?:\/\//,r=>r.abort());
    await page.goto(entry.href+(demo?'?mode=demo#demo':'#tasks'));
    const app=page.frameLocator('#tasks-pane');
    await app.locator('[data-layout=board]').waitFor();
    if(!demo&&seed) {
      await restoreCopy(page,'test.json',JSON.stringify(data));
      await nav(page,'board').click();
      if(M.work.lanes(data.tasks[0],today,at(today,'12:00')).includes('done'))await app.locator('#board-done').click();
      await app.locator(`#surface [data-task="${data.tasks[0].id}"]`).first().waitFor();
    }
    await fn(page,app);
    assert.deepEqual(errors,[]); assert.deepEqual(outside,[]); assert.deepEqual(failed,[]);
  } finally { await browser.close(); }
}
const activeDay=app=>app.locator('[data-timeline-date]');
const daySection=(app,date)=>app.locator(`[data-timeline-day="${date}"]`);

test('Long task titles and stage labels stay inside their own halves of short timeline cards',()=>run(async(page,app)=>{
  await timeline(page,app);
  for(const width of [1440,1024,390]){
    await page.setViewportSize({width,height:900});
    const cards=daySection(app,today).locator('.timeline-actual-slot');
    assert.equal(await cards.count(),5);
    for(const [i,card] of (await cards.evaluateAll(nodes=>nodes.map(node=>{
      const left=node.querySelector('.timeline-actual-parent'),right=node.querySelector('.timeline-actual-stage');
      const box=el=>el.getBoundingClientRect();
      const outside=(el,owner)=>box(el).left<box(owner).left-1||box(el).right>box(owner).right+1;
      return {
        title:outside(left.querySelector('.task-title'),left),
        badges:[...left.querySelectorAll('.badge')].some(el=>outside(el,left)),
        stage:[...right.querySelectorAll('strong,button,time,.timeline-actual-status')].some(el=>outside(el,right)),
        ellipsis:getComputedStyle(left.querySelector('.task-title')).textOverflow
      };
    }))).entries()){
      assert.deepEqual(card,{title:false,badges:false,stage:false,ellipsis:'ellipsis'},`Card ${i+1} at ${width}px`);
    }
  }
},{data:{...snapshot,tasks:Array.from({length:5},(_,i)=>M.task({
  id:`short-${i}`,title:`ДлинноеНазваниеЗадачи${i}БезПробеловКотороеНеДолжноЗаходитьНаНазваниеЭтапа`,
  workStages:[{id:'main',title:`Длинное название этапа ${i} с пояснениями`,status:'done',sessions:[{start:at(today,'09:00')+i*60000,end:at(today,'09:00')+(i+1)*60000}]}]
}))}}));

test('Work-stage status badges keep semantic icons, labels, and muted context styling',()=>run(async(page,app)=>{
  await timeline(page,app);
  const card=daySection(app,today).locator('.timeline-actual-slot').first();
  const badge=card.locator('[data-work-status-badge="done"]');
  assert.equal(await badge.getAttribute('role'),'img');
  assert.equal(await badge.getAttribute('aria-label'),'Завершён');
  assert.equal(await badge.locator('svg[aria-hidden="true"] path').count(),1);
  await nav(page,'board').click();
  const ticket=app.locator('.lane[data-stage="done"] .ticket').filter({hasText:'Рабочая задача'}).first();
  await ticket.locator('[data-work-status-badge="done"]').waitFor();
  assert.equal(await ticket.locator('[data-work-status-badge="done"]').getAttribute('role'),'img');
},{data:snapshot}));

test('Both days share folded hours, including tomorrow’s late stage and the empty-day fallback',()=>run(async(page,app)=>{
  await timeline(page,app);
  const pair=app.locator('[data-pair-active]');
  const hours=()=>pair.locator('.timeline-clock').evaluateAll(clocks=>clocks.map(clock=>[...clock.querySelectorAll('.timeline-hour')].filter(hour=>hour.getBoundingClientRect().height>0).map(hour=>hour.textContent)));
  assert.deepEqual((await hours()).map(h=>[h[0],h.at(-1)]),[['08:00','19:00'],['08:00','19:00']]);
  const morning=pair.locator('[data-timeline-day] [data-fold-hours=morning]');
  const aligned=()=>pair.locator('[data-timeline-day] .timeline-clock').evaluate(clock=>{
    const hour=[...clock.querySelectorAll('.timeline-hour')].find(el=>el.textContent==='09:00');
    return Math.abs(hour.getBoundingClientRect().top-clock.querySelector('[data-work-session]').getBoundingClientRect().top)<1;
  });
  assert.ok(await aligned());
  await morning.click();
  assert.ok(await aligned());
  assert.deepEqual((await hours()).map(h=>h[0]),['00:00','00:00']);
  await morning.click();
  const evening=pair.locator('[data-timeline-next] [data-fold-hours=evening]');
  await evening.click();
  assert.deepEqual((await hours()).map(h=>h.at(-1)),['23:00','23:00']);
  await evening.click();
  assert.deepEqual((await hours()).map(h=>h.at(-1)),['19:00','19:00']);
  await app.locator('[data-timeline-picker]').fill('2026-12-31');
  assert.deepEqual((await hours()).map(h=>[h[0],h.at(-1)]),[['09:00','17:00'],['09:00','17:00']]);
},{data:{...snapshot,tasks:[...snapshot.tasks,M.task({id:'late-stage',title:'Вечерний этап',workStages:[{id:'main',title:'Встреча',status:'ready',sessions:[],plan:at(tomorrow,'19:30')}]})]}}));

test('Selected day and its successor share the full width and scroll on the same hour',()=>run(async(page,app)=>{
  await timeline(page,app);
  const row=app.locator(`[data-timeline-pair="${today}"]`), left=row.locator('[data-timeline-day]'), right=row.locator('[data-timeline-next]');
  await right.waitFor();
  assert.equal(await right.getAttribute('data-timeline-next'),tomorrow);
  const measure=()=>row.evaluate(el=>{
    const [a,b]=el.children;
    const box=el=>el.getBoundingClientRect();
    return {left:box(a).left,right:box(b).right,width:box(el).width,x:box(el).left,
      hours:[a,b].map(day=>box(day.querySelector('.timeline-clock > .timeline-hour')).top),
      fill:[a,b].map(day=>['.timeline-day-heading','.timeline-clock','.timeline-clock > .timeline-hour'].map(selector=>box(day.querySelector(selector)).width/box(day).width)),
      centers:[a,b].map(day=>box(day).left+box(day).width/2)};
  });
  const before=await measure();
  assert.ok(Math.abs(before.left-before.x)<2 && Math.abs(before.right-before.x-before.width)<2);
  assert.ok(before.fill.every(([heading,clock,hour])=>heading>.98&&clock>.98&&hour>.95),JSON.stringify(before.fill));
  assert.ok(Math.abs(before.hours[0]-before.hours[1])<2);
  const panel=app.locator('.timeline-scroll'), rect=await panel.boundingBox();
  const frame=page.frame({url:/\/task-view\.html/});
  for(const [side,delta] of [[1,120],[0,-80]]) {
    const previous=await panel.evaluate(el=>el.scrollTop);
    await page.mouse.move(before.centers[side]+rect.x-before.x,rect.y+rect.height/2);
    await page.mouse.wheel(0,delta);
    await frame.waitForFunction(([start,dir])=>(document.querySelector('.timeline-scroll').scrollTop-start)*dir>0,[previous,Math.sign(delta)]);
    const after=await measure();
    assert.ok(Math.abs(after.hours[0]-after.hours[1])<2);
    assert.equal(await left.getAttribute('data-timeline-day'),today);
  }
  await app.locator('[data-timeline-picker]').fill('2026-12-31');
  assert.equal(await app.locator('[data-timeline-pair="2026-12-31"] [data-timeline-next]').getAttribute('data-timeline-next'),'2027-01-01');
  await page.setViewportSize({width:390,height:844});
  const dimensions=await panel.evaluate(el=>({client:el.clientWidth,scroll:el.scrollWidth,page:document.documentElement.scrollWidth,viewport:innerWidth}));
  assert.ok(dimensions.scroll>dimensions.client && dimensions.page<=dimensions.viewport);
}));

test('Continuous timeline loads both edges without moving the visible point across New Year',()=>run(async(page,app)=>{
  await timeline(page,app);
  await app.locator('[data-timeline-picker]').fill('2026-12-31');
  await app.locator('[data-timeline-date="2026-12-31"]').waitFor();
  const panel=app.locator('.timeline-scroll');
  const edge=async side=>{
    const before=await panel.evaluate((el,side)=>{
      const anchors=el.querySelectorAll('[data-timeline-pair]');
      const first=anchors[0], last=anchors[anchors.length-1];
      const marker=side==='top'?first:last;
      el.scrollTop=side==='top'?20:el.scrollHeight-el.clientHeight-20;
      return {date:marker.dataset.timelinePair,y:marker.getBoundingClientRect().top};
    },side);
    const changed=side==='top'?panel.locator('[data-timeline-pair]').first():panel.locator('[data-timeline-pair]').last();
    await changed.locator(`xpath=self::*[not(@data-timeline-pair="${before.date}")]`).waitFor();
    assert.ok(Math.abs(await daySection(app,before.date).evaluate(el=>el.getBoundingClientRect().top)-before.y)<=1);
  };
  await daySection(app,'2027-01-01').waitFor({timeout:800});
  await panel.hover();
  const initial=await panel.evaluate(el=>el.scrollTop);
  await page.mouse.wheel(0,160);
  const frame=page.frame({url:/\/task-view\.html/});
  await frame.waitForFunction(start=>document.querySelector('.timeline-scroll').scrollTop>start,initial);
  await edge('bottom');
  assert.ok((await activeDay(app).getAttribute('data-timeline-date'))>'2026-12-31');
  await edge('top');
  assert.ok((await activeDay(app).getAttribute('data-timeline-date'))<'2026-12-31');
  await edge('top'); // Trim the far edge while keeping the anchor pixel fixed.
  await edge('bottom');
  const dates=await panel.locator('[data-timeline-day]').evaluateAll(els=>els.map(el=>el.dataset.timelineDay));
  assert.ok(dates.length<=9);
  assert.ok(dates.slice(1).every((date,i)=>Date.parse(date)-Date.parse(dates[i])===86400000));
}));

test('Calendar defaults to the actual first stage start and separates other date sources',()=>run(async(page,app)=>{
  await nav(page,'calendar').click();
  const source=app.getByLabel('Даты',{exact:true});
  assert.equal(await source.inputValue(),'actualStart');
  const day=d=>app.locator(`[data-calendar-week] .calendar-date[data-calendar-day="${d}"]`);
  const names=async(d)=>{
    await day(d).click();
    const dialog=app.locator('#utility');
    const titles=await dialog.locator('#calendar-day-tasks .task-title').allTextContents();
    await dialog.getByRole('button',{name:'Закрыть данные'}).click();
    return titles;
  };
  assert.deepEqual(await names(today),['Задача без срока']);
  assert.deepEqual(await names('2026-12-05'),[],'A later session is not the first start');
  assert.deepEqual(await names('2026-12-04'),['Работа через полночь']);
  for(const [value,date,expected] of [
    ['work','2026-12-05',['Работа через полночь','Работа через полночь']],
    ['actualEnd','2026-12-05',['Работа через полночь','Работа через полночь']],
    ['created','2026-12-03',['Работа через полночь']],
    ['startDate','2026-12-02',['Работа через полночь']],
    ['stagePlan','2026-12-01',['Работа через полночь']],
    ['done','2026-12-05',['Работа через полночь']]
  ]){
    await source.selectOption(value);
    assert.deepEqual(await names(date),expected,value);
  }
  await source.selectOption('actualStart');
  for(const scale of ['Месяц','Квартал','Год']){
    await app.getByRole('button',{name:scale,exact:true}).click();
    assert.match(await app.locator(`.calendar-date[data-calendar-day="${today}"]`).getAttribute('aria-label'),/задач: 1/);
  }
},{data:{...snapshot,tasks:[
  M.task({id:'today-actual',title:'Задача без срока',workStages:[{id:'main',title:'Начатая сегодня',status:'running',sessions:[{start:at(today,'12:00'),end:null}]}]},at(today,'10:00')),
  M.task({id:'overnight',title:'Работа через полночь',stage:'done',startDate:'2026-12-02',
    events:[{at:at('2026-12-03','09:00'),kind:'create',to:'inbox'},{at:at('2026-12-05','09:30'),kind:'move',from:'active',to:'done'}],
    workStages:[{id:'main',title:'Многодневный этап',status:'done',plan:at('2026-12-01','09:00'),due:at(today,'17:00'),sessions:[
      {start:at('2026-12-04','23:30'),end:at('2026-12-05','00:30')},{start:at('2026-12-05','09:00'),end:at('2026-12-05','09:30')}
    ]}]},at('2026-12-03','09:00'))
]}}));

test('Calendar agenda opens the selected empty date, not the current timeline date',()=>run(async(page,app)=>{
  await timeline(page,app);
  await nav(page,'calendar').click();
  await app.getByLabel('Даты',{exact:true}).selectOption('work');
  await app.getByRole('button',{name:'Месяц',exact:true}).click();
  const date=app.locator(`[data-calendar-month] .calendar-date[data-calendar-day="${tomorrow}"]`);
  await date.click();
  await app.getByRole('button',{name:'Открыть ленту дня',exact:true}).click();
  await app.locator(`[data-timeline-date="${tomorrow}"]`).waitFor();
  assert.equal(await app.locator('[data-pair-active] [data-timeline-day] [data-work-session]').count(),0);
  assert.equal(await app.locator('[data-timeline-picker]').inputValue(),tomorrow);
}));

async function timeline(page,app) {
  await nav(page,'timeline').click();
  await app.locator('[data-timeline-date]').waitFor();
}
async function restoreCopy(page,name,raw,scope='tasks'){
  await page.locator('#backup-nav').click();
  await page.locator(`[data-restore=${scope}]`).setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(raw)});
  await page.locator('#backup-confirm').click();
  await page.getByText(/Восстановление завершено/).waitFor();
}
test('New task saves planned stages without starting work; quick capture stays unscheduled',()=>run(async(page,app)=>{
  await nav(page,'editor').click();
  const form=app.locator('#task-form');
  await form.getByLabel('Название').fill('Из редактора');
  await form.getByLabel('Срок',{exact:true}).fill(deadline);
  assert.equal(await form.locator('#editor-plan').count(),0);
  await form.getByRole('button',{name:'Добавить этап',exact:true}).click();
  const work=app.locator('#work-stage-form');
  await work.getByLabel('Название этапа').fill('Подготовить материалы');
  await work.getByLabel('План начала этапа').fill(`${today}T09:00`);
  assert.equal(await work.getByLabel('Срок этапа').count(),0);
  await work.getByLabel('Описание этапа').fill('Проверить исходный список');
  await work.getByRole('button',{name:'Добавить этап',exact:true}).click();
  await form.getByText('Подготовить материалы',{exact:true}).waitFor();
  assert.equal(await form.locator('[data-work-op=start]').count(),0);
  await form.getByRole('button',{name:'Сохранить и вернуться'}).click();
  const ready=app.locator('.lane[data-stage=ready] .ticket').filter({hasText:'Из редактора'});
  await ready.getByText('Подготовить материалы',{exact:true}).waitFor();
  assert.equal(await app.locator('.lane[data-stage=active] .ticket').filter({hasText:'Из редактора'}).count(),0);
  await page.locator('[data-task-command=quick]').click();
  const quick=app.getByRole('dialog',{name:'Быстрая задача'});
  await quick.getByLabel('Что нужно сделать?').fill('Быстрый ввод');
  await quick.getByRole('button',{name:'Добавить во входящие'}).click();
  await app.locator('#notice').getByText('Задача добавлена во входящие.').waitFor();
  const tasks=JSON.parse(await exported(page)).tasks;
  const planned=tasks.find(t=>t.title==='Из редактора');
  assert.equal(planned.due,deadline);
  assert.equal(planned.workStages.length,1);
  assert.equal(planned.workStages[0].status,'ready');
  assert.equal(planned.workStages[0].description,'Проверить исходный список');
  assert.equal(Object.hasOwn(planned.workStages[0],'due'),false);
  assert.deepEqual(planned.workStages[0].sessions,[]);
  assert.equal(Object.hasOwn(tasks.find(t=>t.title==='Быстрый ввод'),'plan'),false);
}));


async function exported(page,js=false) {
  await page.locator('#backup-nav').click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:js?'Скачать tasks-data.js':'Только задачи · JSON',exact:true}).click()]);
  const raw=await readFile(await download.path(),'utf8');
  return js?raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1):raw;
}

test('Legacy task plan is absent from board, editor, timeline, calendar and fresh downloads',()=>run(async(page,app)=>{
  const oldCard=app.locator('.board [data-task-key="backlog"]');
  assert.equal(await oldCard.getByText(/План:/).count(),0);
  await oldCard.locator('.task-title').click();
  const preview=app.getByRole('dialog',{name:'Просмотр задачи'});
  await preview.waitFor();
  assert.equal(await preview.getByText('План',{exact:true}).count(),0);
  await preview.getByRole('button',{name:'Редактировать задачу'}).click();
  const form=app.locator('#task-form');
  assert.equal(await form.locator('#editor-plan,[name=planDate],[name=planStart],[name=planMinutes]').count(),0);
  await form.getByLabel('Название').fill('Сохранено без плана');
  await form.getByRole('button',{name:'Сохранить и вернуться'}).click();
  await app.locator('.board').getByRole('button',{name:'Сохранено без плана',exact:true}).waitFor();
  await timeline(page,app);
  const pair=app.locator('[data-pair-active]');
  await pair.locator('[data-work-session]').getByText('Сверить расчёт',{exact:true}).waitFor();
  await pair.locator('[data-timeline-start-date]').getByRole('button',{name:'Начало без времени',exact:true}).waitFor();
  assert.equal(await pair.locator('[data-slot],[data-plan-edit]').count(),0);
  const next=app.getByRole('button',{name:'Следующий день с задачами'});
  await next.click();
  await app.locator('[data-timeline-date="2026-12-10"]').waitFor();

  await app.locator('[data-pair-active] .work-day-planned').getByText(/Проверить результат/).waitFor();
  await nav(page,'calendar').click();
  const dates=app.getByLabel('Даты',{exact:true});
  assert.equal(await dates.locator('option[value=plan]').count(),0);
  await dates.selectOption('work');
  await app.locator('[data-calendar-week] [data-calendar-work-session]').getByText('Сверить расчёт',{exact:true}).waitFor();
  for(const js of [false,true]) {
    const {tasks}=JSON.parse(await exported(page,js));
    assert.ok(tasks.every(t=>!Object.hasOwn(t,'plan')));
    assert.deepEqual(tasks.find(t=>t.id==='first').workStages,[stage]);
    assert.equal(tasks.find(t=>t.id==='backlog').title,'Сохранено без плана');
  }
},{data:{...snapshot,tasks:snapshot.tasks.map(t=>({...t,plan:t.id==='first'?{date:today,start:'10:30',minutes:60}:{date:'некорректная старая дата'}}))}}));
