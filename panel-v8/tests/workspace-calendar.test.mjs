import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium,webkit}=require('../../node_modules/playwright');

test('Calendar shows a full-height standalone week and links compact overviews to read-only day details',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(4000);
    await page.route(/^https?:\/\//,r=>r.abort());
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    const app=page.frameLocator('#tasks-pane');
    const nav=page.locator('#task-sections');
    await nav.getByRole('button',{name:'Календарь',exact:true}).click();
    const week=app.locator('[data-calendar-week]'), month=app.locator('[data-calendar-month]');
    await week.waitFor();
    await app.getByLabel('Даты',{exact:true}).selectOption('due');
    assert.equal(await week.locator('[data-date]').count(),7);
    assert.equal(await month.count(),0,'Week never renders a month underneath');
    const weekGeometry=()=>week.evaluate(el=>{
      const grid=el.querySelector('.calendar').getBoundingClientRect();
      const footer=el.querySelector('.calendar-pager').getBoundingClientRect();
      return {gridHeight:grid.height,gridBottom:grid.bottom,footerTop:footer.top,footerBottom:footer.bottom,
        viewport:innerHeight,scroll:document.documentElement.scrollHeight};
    });
    const frame=await (await page.locator('#tasks-pane').elementHandle()).contentFrame();
    for(const [width,height,minGrid] of [[1280,720,300],[1920,1080,600],[1440,900,480]]) {
      const previousHeight=await frame.evaluate(()=>innerHeight);
      await page.setViewportSize({width,height});
      await frame.waitForFunction(previous=>Math.abs(innerHeight-previous)>80,previousHeight);
      const desktop=await weekGeometry();
      assert.ok(desktop.gridHeight>minGrid&&desktop.footerTop>=desktop.gridBottom&&desktop.footerBottom<=desktop.viewport&&desktop.viewport-desktop.footerBottom<32&&desktop.scroll<=desktop.viewport+1,JSON.stringify({width,height,...desktop}));
    }
    const today=await week.locator('[aria-current=date]').getAttribute('data-calendar-day');
    if(process.env.TASK_QA_DIR) await page.screenshot({path:`${process.env.TASK_QA_DIR}/relief-calendar-week.png`});
    const renderDate=week.locator('[data-current-period]');
    const initialPeriod=await renderDate.textContent();
    const nextWeek=week.getByRole('button',{name:'Следующая неделя'});
    await nextWeek.press('Enter');
    assert.notEqual(await renderDate.textContent(),initialPeriod);
    assert.ok(await nextWeek.evaluate(el=>el===document.activeElement),'Week navigation retains keyboard focus');
    await week.getByRole('button',{name:'Предыдущая неделя'}).click();
    assert.equal(await renderDate.textContent(),initialPeriod);
    await nextWeek.click();
    await app.getByRole('button',{name:'Сегодня',exact:true}).click();
    assert.equal(await renderDate.textContent(),initialPeriod);
    const q=await app.getByLabel('Поиск',{exact:true}).boundingBox();
    const scale=await app.getByRole('group',{name:'Масштаб календаря'}).boundingBox();
    assert.ok(Math.abs(q.y-scale.y)<40,'Calendar navigation should sit next to the filters on desktop');
    await app.getByRole('button',{name:'Месяц',exact:true}).click();
    await month.waitFor();
    assert.ok(await month.locator('[data-month-date]').count()>=28);
    assert.ok(await month.locator('.calendar-task').count()>0);
    await app.getByLabel('Поиск',{exact:true}).fill('Обновить недельный отчёт');
    assert.equal(await month.locator('.calendar-task').count(),1);
    await app.getByLabel('Стадия',{exact:true}).selectOption('waiting');
    assert.equal(await month.locator('.calendar-task').count(),0);
    await app.getByRole('button',{name:'Сбросить',exact:true}).click();
    await app.getByRole('button',{name:'Месяц',exact:true}).click();
    assert.equal(await week.count(),0);
    const fits=()=>app.locator('html').evaluate(el=>el.scrollHeight<=el.clientHeight+1);
    assert.ok(await fits(),'Month fits within the work area');
    if(process.env.TASK_QA_DIR) await page.screenshot({path:`${process.env.TASK_QA_DIR}/relief-calendar-month.png`});
    await month.locator(`[data-month-date="${today}"] .calendar-date`).click();
    const day=app.getByRole('dialog');
    await day.getByRole('button',{name:'Обновить недельный отчёт',exact:true}).click();
    await app.getByRole('dialog',{name:'Просмотр задачи'}).waitFor();
    await app.getByRole('button',{name:'Закрыть данные'}).click();
    await app.getByRole('button',{name:'Квартал',exact:true}).click();
    const quarters=app.locator('[data-calendar-quarter]');
    assert.equal(await quarters.count(),3);
    assert.equal(await quarters.nth(1).locator('.calendar-mini').count(),3);
    const [previous,selected,next]=await Promise.all([0,1,2].map(i=>quarters.nth(i).boundingBox()));
    assert.ok(selected.width>previous.width&&selected.width>next.width);
    assert.ok(await quarters.nth(1).evaluate(el=>innerHeight-el.getBoundingClientRect().bottom<32),'Quarter uses the available height');
    assert.ok(await fits(),'Quarter fits within the work area');
    const middle=await quarters.nth(1).getAttribute('data-calendar-quarter');
    const following=await quarters.nth(2).getAttribute('data-calendar-quarter');
    await app.getByRole('button',{name:'Следующий период'}).click();
    assert.equal(await quarters.nth(0).getAttribute('data-calendar-quarter'),middle);
    assert.equal(await quarters.nth(1).getAttribute('data-calendar-quarter'),following);
    await app.getByRole('button',{name:'Сегодня',exact:true}).click();
    if(process.env.TASK_QA_DIR) await page.screenshot({path:`${process.env.TASK_QA_DIR}/relief-quarter-wide.png`});
    await app.getByRole('button',{name:'Год',exact:true}).click();
    assert.equal(await app.locator('.calendar-mini').count(),12);
    const yearDay=app.locator(`.calendar-mini [data-calendar-day="${today}"]`);
    assert.ok((await yearDay.boundingBox()).height>=14);
    assert.ok(await fits(),'Year fits within the work area');
    await yearDay.locator('.calendar-date-metrics').waitFor();
    await app.getByLabel('Даты',{exact:true}).selectOption('done');
    assert.ok(await app.locator('.calendar-mini [data-load]:not([data-load="0"])').count()>0);
    if(process.env.TASK_QA_DIR) await page.screenshot({path:`${process.env.TASK_QA_DIR}/relief-calendar-year.png`});
    await app.locator('.calendar-mini button[data-calendar-month-open]').first().click();
    await month.waitFor();
    assert.equal(await month.locator('[data-date]').count(),0);
    await app.getByLabel('Даты',{exact:true}).selectOption('due');
    await app.getByRole('button',{name:'Сегодня',exact:true}).click();
    const busyCells=()=>month.locator('.calendar-month-items').evaluateAll(lists=>lists.map(list=>({
      visible:list.querySelectorAll(':scope > :not([hidden]):not(.calendar-more)').length,
      hidden:list.querySelectorAll(':scope > [hidden]:not(.calendar-more)').length,
      more:list.querySelector('.calendar-more').hidden?null:list.querySelector('.calendar-more').textContent,
      clipped:list.scrollHeight>list.clientHeight+1
    })));
    await page.setViewportSize({width:1920,height:1080});
    await month.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const large=await busyCells();
    assert.ok(large.some(d=>d.visible>2),'A crowded day can show more than two entries');
    for(const [width,height] of [[1280,720],[390,844],[1920,1080]]) {
      await page.setViewportSize({width,height});
      for(const scale of ['Квартал','Год','Месяц']) {
        await app.getByRole('button',{name:scale,exact:true}).click();
        const geometry=await app.locator('html').evaluate(el=>({
          height:el.clientHeight,scroll:el.scrollHeight,
          bottom:el.querySelector('.calendar-quarter-grid,.calendar-year-grid,.calendar-month-scroll').getBoundingClientRect().bottom,
          minDay:Math.min(...[...el.querySelectorAll('.calendar-date')].filter(d=>d.getClientRects().length).map(d=>d.getBoundingClientRect().height))
        }));
        assert.ok(geometry.scroll<=geometry.height+1&&geometry.bottom<=geometry.height+1&&Math.round(geometry.minDay)>=9,JSON.stringify({width,height,scale,...geometry}));
      }
      const days=await busyCells();
      assert.ok(days.every(d=>!d.clipped));
      if(width===1280) {
        assert.ok(days.some((d,i)=>d.visible<large[i].visible&&d.more===`+${d.hidden} ещё`));
        await month.locator('.calendar-month-items > .calendar-more:visible').first().click();
        await app.locator('#calendar-day-tasks').waitFor();
        await page.keyboard.press('Escape');
      }
    }
    await page.setViewportSize({width:1440,height:900});
    const shifts=await app.locator('body').evaluate(()=>['2024-01-31','2025-01-31'].map(calendarAnchor=>
      WorkspaceCalendar.shift({ui:{calendarAnchor,calendarScale:'month'},today:'2024-01-01'},1)));
    assert.deepEqual(shifts,['2024-02-29','2025-02-28']);
    await nav.getByRole('button',{name:'Канбан',exact:true}).click();
    const overdue=app.locator('.ticket[data-task-key="demo-4"]');
    await overdue.locator('.ticket-signals').getByText(/Просрочено/).waitFor();
    assert.equal(await overdue.locator('.ticket-assignments').getByText('Просрочено',{exact:true}).count(),2);
    await overdue.getByText('Срочная',{exact:true}).waitFor();
    assert.equal(await overdue.getAttribute('data-source'),'mail');
    assert.equal(await overdue.locator('.task-age').getAttribute('data-age'),'aging');
    assert.equal(await app.locator('.ticket[data-task-key="demo-5"] [data-deadline="overdue"]').count(),0);
    await nav.getByRole('button',{name:'Календарь',exact:true}).click();
    await app.getByRole('button',{name:'Неделя',exact:true}).click();
    await app.getByLabel('Даты',{exact:true}).selectOption('due');
    await app.getByRole('button',{name:'Сегодня',exact:true}).click();
    if(process.env.TASK_QA_DIR) await page.screenshot({path:`${process.env.TASK_QA_DIR}/relief-calendar.png`});
    const report=week.locator('[data-task-key="demo-3"]');
    const other=await week.locator(`section[data-date]:not([data-date="${today}"])`).first().getAttribute('data-date');
    assert.equal(await report.getAttribute('draggable'),null);
    await report.getByRole('button').click();
    await app.getByRole('button',{name:'Редактировать задачу'}).click();
    await app.locator('#task-form [name=due]').fill(other);
    await app.getByRole('button',{name:'Сохранить и вернуться'}).click();
    await week.locator(`section[data-date="${other}"] [data-task-key="demo-3"]`).waitFor();
    await page.setViewportSize({width:390,height:844});
    const narrow=await weekGeometry();
    assert.ok(narrow.footerTop>=narrow.gridBottom&&narrow.footerBottom<=narrow.viewport&&narrow.scroll<=narrow.viewport+1,JSON.stringify(narrow));
    const mobile=await app.locator('html').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,
      overflow:[...el.querySelectorAll('main,main>*, #calendar-nav>*,.filters>*')].filter(node=>node.getBoundingClientRect().right>el.clientWidth).map(node=>node.id||node.className||node.tagName)}));
    assert.ok(mobile.scroll<=mobile.width,JSON.stringify(mobile));
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
