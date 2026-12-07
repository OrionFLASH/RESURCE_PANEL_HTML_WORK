import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium,webkit}=createRequire(import.meta.url)('../../node_modules/playwright');

test('Task and date hover previews are concise, dismissible and preserve click behavior',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(5000);
    const errors=[]; page.on('pageerror',e=>errors.push(e.message));
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    const app=page.frameLocator('#tasks-pane'), tip=app.getByRole('tooltip');
    const card=app.locator('.ticket[data-task-key=demo-4]');
    await card.hover({position:{x:8,y:8}});
    await tip.getByText(/Просрочено/).waitFor();
    await tip.getByText('Ожидание',{exact:true}).waitFor();
    assert.equal(await tip.locator('button,input').count(),0);
    await page.keyboard.press('Escape');
    await tip.waitFor({state:'hidden'});
    const task=card.locator('.task-title');
    await task.focus();
    await tip.getByText(/Просрочено/).waitFor();
    await task.click();
    await tip.waitFor({state:'hidden'});
    await app.getByRole('dialog',{name:'Просмотр задачи'}).waitFor();
    await app.getByRole('button',{name:'Закрыть данные'}).click();
    await card.locator('[data-hover-assignment]').first().hover();
    await tip.getByText(/Илья Волков/).waitFor();
    await app.locator('#search').hover();
    await tip.getByText(/Поиск по задачам/).waitFor();
    await page.locator('[data-task-view=calendar]').click();
    await app.getByRole('button',{name:'Год',exact:true}).click();
    const today=app.locator('.calendar-year-grid [aria-current=date]');
    await today.hover();
    await tip.getByText(/Задач:/).waitFor();
    await tip.getByText(/Поручений:/).waitFor();
    await tip.getByText('Обновить недельный отчёт',{exact:true}).waitFor();
    assert.ok(await tip.locator('.hover-item').count()<=3);
    const layout=await tip.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;});
    assert.equal(layout,true);
    if(process.env.TASK_QA_DIR) await page.screenshot({path:`${process.env.TASK_QA_DIR}/relief-date-hover.png`});
    await today.click();
    await tip.waitFor({state:'hidden'});
    await app.locator('#calendar-day-tasks').waitFor();
    await app.getByRole('button',{name:'Закрыть данные'}).click();
    await app.locator('#search').fill('Несуществующая задача');
    await today.hover();
    await tip.getByText('На эту дату записей нет.',{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});

test('Kanban hover cannot cover work stage controls or reappear inside an expanded card',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(3500);
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    const app=page.frameLocator('#tasks-pane'), tip=app.locator('#workspace-hover');
    const card=app.locator('.ticket[data-task-key=demo-4]');
    await card.locator('.task-title').hover();
    await tip.waitFor();
    assert.equal(await tip.evaluate(el=>getComputedStyle(el).pointerEvents),'none');
    const summary=card.locator('.work-disclosure > summary');
    await summary.hover();
    await tip.waitFor({state:'hidden'});
    await summary.click();
    const start=card.getByRole('button',{name:'В работу',exact:true});
    await start.hover();
    await page.waitForTimeout(350); // exceed the preview delay
    assert.equal(await tip.isVisible(),false);
    await start.click();
    const pause=card.getByRole('button',{name:'Пауза',exact:true});
    await pause.click();
    await card.getByRole('button',{name:'Продолжить',exact:true}).waitFor();
  }finally{await browser.close();}
});
