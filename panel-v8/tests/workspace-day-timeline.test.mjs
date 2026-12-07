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
const plan=(start,minutes,date=today)=>({date,start,minutes});
const nav=(page,view)=>page.locator(`#task-sections [data-task-view="${view}"]`);
const snapshot={version:1,sample:false,contacts:[],tasks:[
  M.task({id:'first',title:'Первый слот',project:'Аналитика',next:'Сверить данные',due:deadline,plan:plan('09:00',90)}),
  M.task({id:'second',title:'Второй слот',plan:plan('09:30',30)}),
  M.task({id:'third',title:'Третий слот',plan:plan('09:45',75)}),
  M.task({id:'untimed',title:'Без времени',plan:{date:today}}),
  M.task({id:'backlog',title:'Без даты',due:today}),
]};
async function run(fn,{demo=false,seed=true,data=snapshot}={}) {
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900},timezoneId:'Europe/Moscow'});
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
      await restoreCopy(page,'test.json',M.encode(data));
      await nav(page,'board').click();
      await app.locator(`[data-task="${data.tasks[0].id}"]`).waitFor();
    }
    await fn(page,app);
    assert.deepEqual(errors,[]); assert.deepEqual(outside,[]); assert.deepEqual(failed,[]);
  } finally { await browser.close(); }
}
const slot=(app,id='first')=>app.locator(`[data-pair-active] [data-slot="${id}"]`);
const confirmation=app=>app.getByRole('dialog',{name:'Подтверждение плана'});
const activeDay=app=>app.locator('[data-timeline-date]');
const daySection=(app,date)=>app.locator(`[data-timeline-day="${date}"]`);

test('The shared header opens the card legend and timeline icons explain the current task',()=>run(async(page,app)=>{
  await timeline(page,app);
  await page.getByRole('button',{name:'Легенда',exact:true}).click();
  const legend=app.getByRole('dialog',{name:'Легенда карточек'});
  await legend.getByRole('heading',{name:'Срок и срочность'}).waitFor();
  await legend.getByRole('heading',{name:'Расписание'}).waitFor();
  await page.setViewportSize({width:1280,height:720});
  const dimensions=await legend.evaluate(el=>({scroll:el.scrollHeight,height:el.clientHeight,bottom:el.getBoundingClientRect().bottom,viewport:innerHeight,width:el.clientWidth,columns:getComputedStyle(el.querySelector('.card-legend')).gridTemplateColumns}));
  assert.ok(dimensions.scroll<=dimensions.height+1&&dimensions.bottom<=dimensions.viewport,JSON.stringify(dimensions));
  await legend.getByRole('heading',{name:'Источник и возраст'}).waitFor();
  await page.setViewportSize({width:1440,height:900});
  await legend.press('Escape');
  await slot(app).getByRole('button',{name:'Стадия: Входящие'}).click();
  const stage=app.getByRole('dialog',{name:'Стадия задачи'});
  await stage.getByText('Переходов между стадиями пока нет.').waitFor();
  await stage.press('Escape');
  await slot(app).locator('.slot-deadline-icon').click();
  const facts=app.getByRole('dialog',{name:'Срок задачи'});
  await facts.getByText('Первый слот',{exact:true}).waitFor();
  await facts.getByText(/Срок не наступил/).waitFor();
  await facts.press('Escape');
  await slot(app).locator('.slot-conflict').click();
  const conflicts=app.getByRole('dialog',{name:'Пересечение по времени'});
  await conflicts.getByRole('button',{name:'Второй слот'}).click();
  const preview=app.getByRole('dialog',{name:'Просмотр задачи'});
  await preview.getByRole('heading',{name:'Второй слот'}).waitFor();
  await preview.press('Escape');
  await drag(page,slot(app).locator('.task-title'),34);
  await slot(app).getByRole('button',{name:'Черновик расписания'}).click();
  const draft=app.getByRole('dialog',{name:'Черновик расписания'});
  await draft.getByText(/Было:.*09:00–10:30/).waitFor();
  await draft.getByText(/Стало:.*09:15–10:45/).waitFor();
  await draft.press('Escape');
  assert.equal(await savedSnapshot(page),M.encode(snapshot));
}));

test('Timeline starts below two compact desktop tool rows without losing filters or indicators',()=>run(async(page,app)=>{
  await page.setViewportSize({width:1920,height:1080});
  await timeline(page,app);
  const layout=await activeDay(app).evaluate(el=>{
    const rect=selector=>document.querySelector(selector).getBoundingClientRect();
    return {entry:rect('#quick').top,search:rect('#search').top,date:rect('[data-timeline-picker]').top,
      load:rect('[data-plan-busy]').top,height:rect('.timeline-scroll').top-rect('#main').top,
      name:el.querySelector('h2')?.textContent};
  });
  assert.ok(Math.abs(layout.entry-layout.search)<8,JSON.stringify(layout));
  assert.ok(Math.abs(layout.date-layout.load)<10,JSON.stringify(layout));
  assert.ok(layout.height<112,JSON.stringify(layout));
  assert.notEqual(layout.name,'Лента дня');
  await app.locator('[data-timeline-save]').waitFor({state:'hidden'});
  await app.getByText('По стадиям',{exact:true}).click();
  await app.locator('[data-plan-stage=inbox]').waitFor();
}));

test('Selected day and its successor share the full width and scroll on the same hour',()=>run(async(page,app)=>{
  await timeline(page,app);
  const row=app.locator(`[data-timeline-pair="${today}"]`), left=row.locator('[data-timeline-day]'), right=row.locator('[data-timeline-next]');
  await right.waitFor();
  assert.equal(await right.getAttribute('data-timeline-next'),tomorrow);
  const measure=()=>row.evaluate(el=>{
    const [a,b]=el.children;
    const box=el=>el.getBoundingClientRect();
    return {left:box(a).left,right:box(b).right,width:box(el).width,x:box(el).left,
      hours:[a,b].map(day=>box(day.querySelector('.timeline-hour:nth-child(10)')).top),
      fill:[a,b].map(day=>['.timeline-day-heading','.timeline-clock','.timeline-hour'].map(selector=>box(day.querySelector(selector)).width/box(day).width)),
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

test('Mini calendar selects a date across New Year and skips empty or filtered-out plans',()=>run(async(page,app)=>{
  await timeline(page,app);
  const picker=app.locator('[data-timeline-picker]');
  const later='2027-01-03', empty='2027-01-02';
  const mini=app.getByText('Мини-календарь',{exact:true});
  const gridDay=date=>app.locator(`[data-timeline-select="${date}"]`);
  const next=app.getByRole('button',{name:'Следующий день с задачами',exact:true});
  const previous=app.getByRole('button',{name:'Предыдущий день с задачами',exact:true});
  await picker.fill('2026-12-31');
  await mini.click({timeout:800});
  assert.equal(await gridDay(today).getAttribute('data-timeline-count'),'4');
  await app.getByRole('button',{name:'Следующий месяц',exact:true}).click();
  assert.equal(await gridDay(later).getAttribute('data-timeline-count'),'1');
  assert.equal(await gridDay(empty).getAttribute('data-timeline-count'),'0');
  await gridDay(empty).click();
  assert.equal(await picker.inputValue(),empty);
  assert.equal(await app.locator('[data-plan-busy]').getAttribute('data-plan-busy'),'0');
  await next.click();
  assert.equal(await picker.inputValue(),later);
  await app.getByRole('button',{name:'Без времени: 1',exact:true}).click();
  await daySection(app,later).locator('[data-timeline-untimed] [data-task=later]').waitFor();
  assert.equal(await next.isDisabled(),true);
  await previous.click();
  assert.equal(await picker.inputValue(),today);
  assert.equal(await previous.isDisabled(),true);
  await app.locator('#search').fill('Первый слот');
  assert.equal(await next.isDisabled(),true);
  await mini.click();
  assert.equal(await gridDay(today).getAttribute('data-timeline-count'),'1');
  await app.getByRole('button',{name:'Следующий месяц',exact:true}).click();
  assert.equal(await gridDay(later).getAttribute('data-timeline-count'),'0');
  await gridDay(later).press('Escape');
  assert.equal(await gridDay(later).isVisible(),false);
  await app.locator('#search').fill('');
  await app.locator('#stage-filter').selectOption('active');
  assert.equal(await next.isDisabled(),true);
  await mini.click();
  assert.equal(await gridDay(today).getAttribute('data-timeline-count'),'0');
},{data:{...snapshot,tasks:[...snapshot.tasks,M.task({id:'deadline-only',title:'Январский срок без плана',due:'2027-01-02'}),M.task({id:'later',title:'Январская задача без времени',plan:{date:'2027-01-03'}})]}}));

test('Calendar agenda opens the selected empty date, not the current timeline date',()=>run(async(page,app)=>{
  await timeline(page,app);
  await nav(page,'calendar').click();
  await app.getByLabel('Даты',{exact:true}).selectOption('plan');
  const date=app.locator(`[data-calendar-month] [data-calendar-day="${tomorrow}"]`);
  await date.click();
  await app.getByRole('button',{name:'Открыть ленту дня',exact:true}).click();
  await app.locator(`[data-timeline-date="${tomorrow}"]`).waitFor();
  assert.equal(await app.locator('[data-plan-busy]').getAttribute('data-plan-busy'),'0');
  assert.equal(await app.locator('[data-timeline-picker]').inputValue(),tomorrow);
}));

test('Day Timeline is a separate workspace section and counts simultaneous time only once',()=>run(async(page,app)=>{
  assert.equal(await nav(page,'timeline').count(),1);
  assert.equal(await nav(page,'timeline').evaluate(el=>el.nextElementSibling.dataset.taskView),'calendar');
  await nav(page,'timeline').click();
  await app.locator(`[data-timeline-date="${today}"]`).waitFor();
  assert.equal(await app.locator('[data-plan-busy]').getAttribute('data-plan-busy'),'120');
  assert.equal(await app.locator('[data-plan-overlap]').getAttribute('data-plan-overlap'),'60');
  await app.getByRole('button',{name:'Без времени: 1',exact:true}).click();
  await daySection(app,today).locator('[data-timeline-untimed] [data-task=untimed]').waitFor();
  await app.locator('[data-timeline-backlog] [data-task=backlog]').waitFor();
  await app.getByRole('button',{name:'Следующий день',exact:true}).click();
  await app.locator(`[data-timeline-date="${tomorrow}"]`).waitFor();
  await app.getByRole('button',{name:'Сегодня',exact:true}).click();
  await slot(app).waitFor();
}));

async function timeline(page,app) {
  await nav(page,'timeline').click();
  await app.locator('[data-timeline-date]').waitFor();
}
async function restoreCopy(page,name,raw){
  await page.locator('#backup-nav').click();
  await page.locator('#backup-file').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(raw)});
  await page.locator('#backup-confirm').click();
  await page.getByText(/Восстановление завершено/).waitFor();
}
async function savedSnapshot(page){
  const snapshot=await page.evaluate(()=>new Promise((resolve,reject)=>{
    const target=document.querySelector('#tasks-pane').contentWindow;
    const request='test-saved-snapshot', channel='routes-relief-v2';
    const onMessage=e=>{if(e.source!==target||e.data?.channel!==channel||e.data.backupReply!==request)return;window.removeEventListener('message',onMessage);e.data.error?reject(Error(e.data.error)):resolve(e.data.result.data);};
    window.addEventListener('message',onMessage);
    setTimeout(()=>{window.removeEventListener('message',onMessage);reject(Error('Snapshot timeout'));},3000);
    target.postMessage({channel,command:'backup',request,operation:'read'},'*');
  }));
  return M.encode(snapshot);
}
async function exported(page) {
  const previous=await page.locator('[data-task-view][aria-pressed=true]').getAttribute('data-task-view');
  await page.locator('#backup-nav').click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Только задачи · JSON'}).click()]);
  const raw=await readFile(await download.path(),'utf8');
  await nav(page,previous).click();
  await page.locator(`[data-task-view="${previous}"][aria-pressed=true]`).waitFor();
  if(previous==='timeline')await page.frameLocator('#tasks-pane').locator('[data-timeline-mini]').waitFor();
  return M.encode(M.decode(raw));
}

test('Keyboard draft discard and save-on-exit preserve the right plan on reload',()=>run(async(page,app)=>{
  await timeline(page,app);
  const edit=slot(app).getByRole('button',{name:'Изменить план: Первый слот'});
  await edit.press('Enter');
  const form=app.getByRole('dialog',{name:'Изменение плана'});
  await form.getByLabel('Плановая дата').fill(tomorrow);
  await form.getByRole('button',{name:'Применить к ленте'}).press('Enter');
  await nav(page,'calendar').click();
  const leave=app.getByRole('dialog',{name:'Несохранённые изменения'});
  assert.match(await leave.textContent(),/06\.12\.2026.*→.*07\.12\.2026/s);
  await leave.getByRole('button',{name:'Выйти без сохранения'}).press('Enter');
  assert.equal(await exported(page,app),M.encode(snapshot));
  await timeline(page,app);
  await app.getByRole('button',{name:'Сегодня',exact:true}).click();
  await edit.press('Enter');
  await form.getByLabel('Плановая дата').fill(tomorrow);
  await form.getByRole('button',{name:'Применить к ленте'}).press('Enter');
  await app.locator(`[data-timeline-date="${tomorrow}"]`).waitFor();
  await slot(app).waitFor();
  await nav(page,'calendar').click();
  await leave.getByRole('button',{name:'Сохранить и выйти'}).press('Enter');
  await app.locator('#storage').filter({hasText:'Сохранено локально'}).waitFor({state:'attached'});
  await page.reload();
  await timeline(page,app);
  await app.getByRole('button',{name:'Следующий день',exact:true}).click();
  assert.equal(await slot(app).getAttribute('data-start'),'540');
  const saved=M.decode(await exported(page,app));
  assert.deepEqual(saved.tasks[0],{...snapshot.tasks[0],plan:plan('09:00',90,tomorrow)});
  assert.deepEqual(saved.tasks.slice(1),snapshot.tasks.slice(1));
}));

async function drag(page,handle,target,beforeDrop) {
  await handle.scrollIntoViewIfNeeded();
  await handle.evaluate(el=>{
    const panel=el.closest('.timeline-scroll'), viewport=panel.getBoundingClientRect(), rect=el.getBoundingClientRect();
    panel.scrollTop+=rect.top+rect.height/2-viewport.top-viewport.height*.45;
  });
  const box=await handle.boundingBox(), x=box.x+box.width/2, y=box.y+box.height/2;
  assert.equal(await handle.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),true,`Pointer must hit ${await handle.getAttribute('class')} at ${x}, ${y}`);
  const end=typeof target==='number'?{x,y:y+target}:typeof target.x==='number'?{x:target.x,y:y+(target.dy||0)}:await target.boundingBox();
  await page.mouse.move(x,y); await page.mouse.down();
  await page.mouse.move(end.x+(end.width||0)/2,end.y+(end.height||0)/2,{steps:8});
  await beforeDrop?.();
  await page.mouse.up();
}

test('Crowded slots wrap complete metadata and retain deadline icons while dragging',()=>run(async(page,app)=>{
  await page.setViewportSize({width:1920,height:1080});
  await timeline(page,app);
  const ids=['crowd-late','crowd-today','crowd-soon','crowd-normal'];
  const states=['overdue','today','soon','normal'];
  const inspect=async(index)=>{
    const card=slot(app,ids[index]);
    const layout=await card.evaluate(el=>{
      const content=el.querySelector('.slot-content').getBoundingClientRect();
      return ['.slot-time','.badge span','.slot-plan','.slot-conflict','.slot-deadline-icon'].map(selector=>{
        const node=el.querySelector(selector);
        if(!node) return null;
        const rect=node.getBoundingClientRect();
        const text=document.createRange(); text.selectNodeContents(node);
        return {top:rect.top,fit:rect.width>0&&rect.left>=content.left-1&&rect.right<=content.right+1&&rect.bottom<=content.bottom+1&&text.getBoundingClientRect().right<=rect.right+1};
      });
    });
    assert.ok(layout.every(item=>item?.fit),JSON.stringify(layout));
    assert.ok(new Set(layout.map(item=>Math.round(item.top/5))).size>1,JSON.stringify(layout));
    assert.equal(await card.locator('.slot-deadline-icon').getAttribute('data-deadline'),states[index]);
  };
  for(let i=0;i<ids.length;i++) await inspect(i);
  const card=slot(app,ids[0]);
  await drag(page,card.locator('.task-title'),30,()=>inspect(0));
  await inspect(0);
  assert.equal(await card.locator('.slot-time').textContent(),'09:15–10:45');
  if(process.env.TIMELINE_STATUS_SCREENSHOT) await card.screenshot({path:process.env.TIMELINE_STATUS_SCREENSHOT});
},{data:{...snapshot,tasks:[
  M.task({id:'crowd-late',title:'Просроченная задача',stage:'waiting',due:'2026-12-05',plan:plan('09:00',90)}),
  M.task({id:'crowd-today',title:'Срок сегодня',stage:'active',due:today,plan:plan('09:15',90)}),
  M.task({id:'crowd-soon',title:'Скоро срок',stage:'ready',due:tomorrow,plan:plan('09:30',90)}),
  M.task({id:'crowd-normal',title:'Срок не горит',stage:'inbox',due:deadline,plan:plan('09:45',90)})
]}}));

test('The December 7 noon demo card uses the right side for the completed result',()=>run(async(page,app)=>{
  await page.setViewportSize({width:1920,height:1080});
  await timeline(page,app);
  const card=app.locator(`[data-pair-active] [data-timeline-next="${tomorrow}"] [data-slot="archive-1-6"]`);
  assert.equal(await card.locator('.slot-time').textContent(),'12:00–12:45');
  const layout=await card.evaluate(el=>{
    const rect=selector=>el.querySelector(selector)?.getBoundingClientRect();
    const title=rect('.task-title'), details=rect('.slot-details'), result=rect('.slot-result');
    return {titleLeft:title.left,titleRight:title.right,detailsLeft:details.left,resultTop:result?.top,titleTop:title.top,
      end:rect('.slot-content').bottom,resultEnd:result?.bottom};
  });
  await card.locator('.slot-result').getByText('Собраны вводные; результат сверяется с ответственным.',{exact:true}).waitFor();
  assert.ok(layout.detailsLeft>=layout.titleRight-1 && Math.abs(layout.resultTop-layout.titleTop)<24 && layout.resultEnd<=layout.end+1,JSON.stringify(layout));
  if(process.env.TIMELINE_NOON_SCREENSHOT) await card.screenshot({path:process.env.TIMELINE_NOON_SCREENSHOT});
},{demo:true}));

test('A wide 45-minute card keeps its project and next action legible and adapts during resize',()=>run(async(page,app)=>{
  await timeline(page,app);
  const card=slot(app,'compact');
  const fits=async selector=>{
    const value=await card.evaluate((el,selector)=>{
      const row=el.querySelector(selector);
      if(!row||!row.getClientRects().length) return el.querySelector('.slot-content').innerHTML;
      const box=row.getBoundingClientRect(), content=el.querySelector('.slot-content').getBoundingClientRect();
      return [box.top-content.top,content.bottom-box.bottom];
    },selector);
    assert.ok(Array.isArray(value)&&value.every(gap=>gap>=-1),`${selector}: ${JSON.stringify(value)}`);
  };
  await fits('.task-title');
  await fits('.slot-project');
  await fits('.slot-next');
  const resize=card.locator('[data-slot-drag=end]');
  const compact=async()=>{
    await fits('.task-title');
    assert.match(await card.locator('.slot-time').textContent(),/12:00–12:15/);
    await fits('.slot-next');
  };
  await drag(page,resize,-60,compact);
  await compact();
  await drag(page,resize,60,()=>fits('.slot-next'));
  await fits('.slot-next');
  await fits('.slot-due');
  if(process.env.TIMELINE_CARD_SCREENSHOT) {
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({path:process.env.TIMELINE_CARD_SCREENSHOT});
  }
  await card.locator('.task-title').click();
  await app.getByRole('dialog',{name:'Просмотр задачи'}).getByText('Проверить итоговые замечания', {exact:true}).waitFor();
},{data:{...snapshot,tasks:[...snapshot.tasks,M.task({id:'compact',title:'Согласовать навигацию и показать итоговый вариант коллегам',project:'Навигация',next:'Проверить итоговые замечания',due:deadline,stage:'done',plan:plan('12:00',45,tomorrow)})]}}));

test('Whole-card moves and both edges accumulate until explicitly saved',()=>run(async(page,app)=>{
  await timeline(page,app);
  const handle=kind=>slot(app).locator(`[data-slot-drag=${kind}]`);
  await slot(app).getByText('Аналитика',{exact:true}).waitFor();
  await slot(app).locator('.slot-next').filter({hasText:'Сверить данные'}).waitFor();
  await drag(page,slot(app).locator('.task-title'),34,async()=>{
    await app.locator('#workspace-hover').waitFor({state:'hidden'});
  });
  assert.equal(await slot(app).getAttribute('data-start'),'555');
  await app.getByRole('button',{name:'Подтвердить изменения (1)',exact:true}).waitFor();
  assert.equal(await confirmation(app).count(),0);
  assert.equal(await slot(app).getAttribute('data-start'),'555');
  assert.equal(await slot(app).getAttribute('data-end'),'645');
  await drag(page,handle('start'),27);
  await app.locator('#search').fill('Первый слот');
  assert.equal(await slot(app,'second').count(),0);
  assert.equal(await slot(app).getAttribute('data-overlap'),'');
  await app.locator('#search').clear();
  assert.equal(await slot(app).getAttribute('data-start'),'570');
  assert.equal(await slot(app).getAttribute('data-end'),'645');
  await drag(page,handle('end'),-28);
  assert.equal(await slot(app).getAttribute('data-start'),'570');
  assert.equal(await slot(app).getAttribute('data-end'),'630');
  await drag(page,slot(app,'second').locator('[data-slot-drag=end]'),30);
  await app.getByRole('button',{name:'Подтвердить изменения (2)',exact:true}).waitFor();
  assert.equal(await savedSnapshot(page),M.encode(snapshot));
  const right=app.locator(`[data-pair-active] [data-timeline-next="${tomorrow}"]`);
  const target=await right.boundingBox();
  await drag(page,handle('move'),{x:target.x+target.width/2});
  await right.locator('[data-slot=first]').waitFor();
  assert.equal(await activeDay(app).getAttribute('data-timeline-date'),today);
  await nav(page,'calendar').click();
  const leave=app.getByRole('dialog',{name:'Несохранённые изменения'});
  await leave.getByRole('button',{name:'Остаться'}).click();
  await app.getByRole('button',{name:'Подтвердить изменения (2)',exact:true}).click();
  const saved=M.decode(await exported(page,app));
  assert.deepEqual(saved.tasks[0],{...snapshot.tasks[0],plan:plan('09:30',60,tomorrow)});
  assert.deepEqual(saved.tasks[1].plan,plan('09:30',45));
}));

test('Full editor validates, reviews and saves a plan; quick capture does not ask for review',()=>run(async(page,app)=>{
  await nav(page,'editor').click();
  const form=app.locator('#task-form');
  await form.getByLabel('Название').fill('Из редактора');
  await form.getByLabel('Срок',{exact:true}).fill(deadline);
  await form.getByLabel('Плановая дата').fill(today);
  await form.getByLabel('Начало',{exact:true}).fill('23:45');
  await form.getByLabel('Длительность, мин').fill('30');
  const save=form.getByRole('button',{name:'Сохранить и вернуться'});
  await save.click();
  await form.getByText(/не позже 24:00/).waitFor();
  assert.equal(await confirmation(app).count(),0);
  await form.getByLabel('Длительность, мин').fill('15');
  await save.click();
  await confirmation(app).getByRole('button',{name:'Отмена'}).click();
  assert.equal(await form.getByLabel('Название').inputValue(),'Из редактора');
  await save.click();
  await confirmation(app).getByRole('button',{name:'Подтвердить'}).click();
  const ticket=app.locator('.ticket').filter({hasText:'Из редактора'});
  await ticket.getByText(/План:.*23:45–24:00/).waitFor();
  await ticket.getByRole('button',{name:'Из редактора'}).click();
  const preview=app.getByRole('dialog',{name:'Просмотр задачи'});
  await preview.getByText('План',{exact:true}).waitFor();
  await preview.getByText('Срок',{exact:true}).waitFor();
  await preview.getByRole('button',{name:'Закрыть данные'}).click();
  await page.locator('[data-task-command=quick]').click();
  const quick=app.getByRole('dialog',{name:'Быстрая задача'});
  await quick.getByLabel('Что нужно сделать?').fill('Быстрый ввод');
  await quick.getByRole('button',{name:'Добавить во входящие'}).click();
  await app.locator('#notice').getByText('Задача добавлена во входящие.').waitFor();
  assert.equal(await confirmation(app).count(),0);
  const tasks=M.decode(await exported(page,app)).tasks;
  assert.equal(tasks.find(t=>t.title==='Из редактора').due,deadline);
  assert.equal(Object.hasOwn(tasks.find(t=>t.title==='Быстрый ввод'),'plan'),false);
}));

test('Demo has overlapping and adjacent-day plans; the calendar stays a separate read-only overview',()=>run(async(page,app)=>{
  await timeline(page,app);
  assert.ok(Number(await app.locator('[data-plan-overlap]').getAttribute('data-plan-overlap'))>0);
  await app.getByRole('button',{name:'Предыдущий день',exact:true}).click();
  await daySection(app,'2026-12-05').locator('[data-slot]').first().waitFor();
  await app.getByRole('button',{name:'Предыдущий день с задачами',exact:true}).click();
  await app.locator('[data-timeline-date="2026-12-04"]').waitFor();
  await app.getByRole('button',{name:'Сегодня',exact:true}).click();
  await app.getByRole('button',{name:'Следующий день',exact:true}).click();
  await daySection(app,tomorrow).locator('[data-slot]').first().waitFor();
  await app.getByRole('button',{name:'Следующий день с задачами',exact:true}).click();
  await app.locator('[data-timeline-date="2026-12-08"]').waitFor();
  await app.getByRole('button',{name:'Следующий день с задачами',exact:true}).click({timeout:800});
  await app.locator('[data-timeline-date="2026-12-11"]').waitFor();
  await nav(page,'calendar').click();
  await app.getByLabel('Даты',{exact:true}).selectOption('plan');
  const date=app.locator(`[data-calendar-week] [data-calendar-day="${today}"]`);
  await date.click();
  await app.getByRole('button',{name:'Открыть ленту дня'}).click();
  await app.locator(`[data-timeline-date="${today}"]`).waitFor();
  const data=M.decode(await savedSnapshot(page));
  assert.equal(data.tasks.length,110);
  assert.equal(data.contacts.length,8);
  const base=M.demo(Date.parse(`${today}T09:00:00Z`)).tasks;
  assert.deepEqual(base.map(fixture=>data.tasks.find(t=>t.id===fixture.id)),base);
  if(process.env.TASK_QA_DIR) await page.screenshot({path:resolve(process.env.TASK_QA_DIR,'day-timeline.png')});
  await page.setViewportSize({width:390,height:844});
  await app.locator('[data-timeline-mini] summary').click();
  await app.locator(`[data-timeline-select="${today}"]`).waitFor();
  assert.ok(await app.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth),'Only the time grid may scroll horizontally');
  if(process.env.TASK_QA_DIR) await page.screenshot({path:resolve(process.env.TASK_QA_DIR,'day-timeline-narrow.png')});
},{demo:true}));

test('Old JSON and JS snapshots import without deriving schedules from deadlines or rewriting records',()=>run(async(page,app)=>{
  const legacy={...M.demo(Date.parse(today)),sample:false};
  for(const js of [false,true]) {
    const raw=M.encode(legacy,js);
    await restoreCopy(page,js?'legacy.js':'legacy.json',raw);
    await timeline(page,app);
    assert.equal(await slot(app).count(),0);
    assert.equal(await app.locator('[data-plan-busy]').getAttribute('data-plan-busy'),'0');
    assert.equal(await exported(page,app),M.encode(legacy));
  }
},{seed:false}));
