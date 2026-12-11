import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium,webkit} from 'playwright';

test('The first planned stage fills a missing task start in the editor and on a saved card',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:950},timezoneId:'Europe/Moscow'});
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+03:00'));
    const entry=process.env.WORKSPACE_ROOT?pathToFileURL(join(process.env.WORKSPACE_ROOT,'index.html')):new URL('../../workspace-v1/index.html',import.meta.url);
    entry.search='mode=demo';entry.hash='demo';
    await page.route(/^https?:\/\//,route=>route.abort());
    await page.goto(entry.href);
    const app=page.frameLocator('#tasks-pane'), inbox=app.locator('.lane[data-stage=inbox]');
    const form=app.locator('#task-form'), start=form.getByLabel('Дата начала',{exact:true});
    const stageForm=app.locator('#work-stage-form'), stagePlan=stageForm.getByLabel('План начала этапа');
    const save=()=>form.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
    const discard=()=>form.getByRole('button',{name:'Назад без сохранения',exact:true}).click();
    const titleButton=title=>inbox.getByRole('button',{name:title,exact:true});
    const card=title=>inbox.locator('.ticket').filter({has:app.getByRole('button',{name:title,exact:true})});
    const openNew=async title=>{
      await inbox.locator('[data-add-stage=inbox]').click();
      await form.getByLabel('Название',{exact:true}).fill(title);
      assert.equal(await start.inputValue(),'');
    };
    const addStage=async(root,name,plan)=>{
      const cardTitle=root.locator('.task-title');
      if(await cardTitle.count())await cardTitle.click();
      await root.locator('[data-work-op=add], [data-work-op=begin]').click();
      assert.equal(await stagePlan.inputValue(),'','The task date must not prefill the stage plan');
      await stageForm.getByLabel('Название этапа').fill(name);
      if(plan)await stagePlan.fill(plan);
      await stageForm.getByRole('button',{name:'Добавить этап',exact:true}).click();
    };
    const date='2026-12-08', plan=`${date}T00:15`;
    const draftTitle='Дата из этапа черновика';
    await openNew(draftTitle);
    await addStage(form,'Первый этап черновика',plan);
    assert.equal(await start.inputValue(),date);
    await save();
    await titleButton(draftTitle).dblclick();
    assert.equal(await start.inputValue(),date);
    await discard();

    const boardTitle='Дата из этапа на доске';
    await openNew(boardTitle);
    await save();
    await addStage(card(boardTitle),'Первый этап на доске',plan);
    await titleButton(boardTitle).dblclick();
    assert.equal(await start.inputValue(),date);
    await discard();

    const savedTitle='Дата из этапа сохранённой задачи';
    await openNew(savedTitle);
    await save();
    await titleButton(savedTitle).dblclick();
    await addStage(form,'Первый этап сохранённой задачи',plan);
    assert.equal(await start.inputValue(),date);
    await discard();
    await titleButton(savedTitle).dblclick();
    assert.equal(await start.inputValue(),date,'A saved task stores the derived date with its stage');
    await discard();

    const manualTitle='Ручная дата задачи';
    await openNew(manualTitle);
    await save();
    await titleButton(manualTitle).dblclick();
    await start.fill('2026-12-09');
    await addStage(form,'Этап с отдельным планом',plan);
    assert.equal(await start.inputValue(),'2026-12-09');
    page.once('dialog',dialog=>dialog.accept());
    await discard();
    await titleButton(manualTitle).dblclick();
    assert.equal(await start.inputValue(),'','Adding a stage must not save an unrelated editor edit');
    await form.getByRole('button',{name:'Настроить этап: Этап с отдельным планом',exact:true}).click();
    assert.equal(await stagePlan.inputValue(),plan);
    await stagePlan.fill('2026-12-10T00:15');
    await stageForm.getByRole('button',{name:'Сохранить этап',exact:true}).click();
    assert.equal(await start.inputValue(),'','Editing an existing stage must not backfill the task start');
  }finally{await browser.close();}
});

test('A single paused stage occupies only Waiting; a separate unstarted stage also appears in Ready',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:950},timezoneId:'Europe/Moscow'});
    page.setDefaultTimeout(5000);
    await page.clock.install({time:new Date('2026-12-07T12:00:00+03:00')});
    const entry=process.env.WORKSPACE_ROOT?pathToFileURL(join(process.env.WORKSPACE_ROOT,'index.html')):new URL('../../workspace-v1/index.html',import.meta.url);
    entry.search='mode=demo';entry.hash='demo';
    await page.route(/^https?:\/\//,route=>route.abort());
    await page.goto(entry.href);
    const app=page.frameLocator('#tasks-pane'), title='Проверка паузы одного этапа';
    const form=app.locator('#task-form'), stageForm=app.locator('#work-stage-form');
    const addStage=async(root,name)=>{
      await root.locator('[data-work-op=add]').click();
      await stageForm.getByLabel('Название этапа').fill(name);
      await stageForm.getByLabel('План начала этапа').fill('2026-12-07T11:00');
      await stageForm.getByRole('button',{name:'Добавить этап',exact:true}).click();
    };
    await app.locator('.lane[data-stage=inbox] [data-add-stage]').click();
    await form.getByLabel('Название',{exact:true}).fill(title);
    await form.getByLabel('Дата начала',{exact:true}).fill('2026-12-07');
    await addStage(form,'Единственный этап');
    await form.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
    const card=lane=>app.locator(`.lane[data-stage=${lane}] .ticket`).filter({has:app.getByRole('button',{name:title,exact:true})});
    const renderedLanes=()=>app.locator('.lane .ticket').filter({has:app.getByRole('button',{name:title,exact:true})}).evaluateAll(cards=>cards.map(el=>el.closest('.lane').dataset.stage));
    await card('ready').locator('.task-title').click();
    await card('ready').locator('[data-work-op=start]').waitFor();
    assert.deepEqual(await renderedLanes(),['ready']);
    await card('ready').locator('[data-work-op=start]').click();
    await card('active').locator('.task-title').click();
    await card('active').locator('[data-work-op=pause]').waitFor();
    assert.deepEqual(await renderedLanes(),['active']);
    await card('active').locator('[data-work-op=pause]').click();
    const waiting=card('waiting');
    await waiting.locator('[data-work-stage][data-work-status=paused]').waitFor();
    assert.deepEqual(await renderedLanes(),['waiting']);
    assert.equal(await waiting.locator('[data-work-stage]').count(),1);

    await waiting.locator('.task-title').click();
    await addStage(waiting,'Второй этап');
    await card('ready').getByText('Второй этап',{exact:true}).waitFor();
    assert.deepEqual((await renderedLanes()).sort(),['ready','waiting']);
    for(const [column,own,other] of [[card('ready'),'Второй этап','Единственный этап'],[waiting,'Единственный этап','Второй этап']]){
      assert.deepEqual((await column.locator('[data-work-stage] header strong:visible').allTextContents()).sort(),['Второй этап','Единственный этап']);
      const context=column.locator('[data-work-context]').filter({hasText:other});
      await context.waitFor();
      assert.equal(await context.locator('button').count(),0);
      assert.ok(await column.locator('[data-work-stage]').filter({hasText:own}).locator('[data-work-op]').count()>0);
    }
  }finally{await browser.close();}
});

test('Stage-driven task workflow requires every non-cancelled stage to finish and supports reopening',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:950},timezoneId:'Europe/Moscow'});
    page.setDefaultTimeout(4000);
    await page.clock.install({time:new Date('2026-12-07T12:00:00+03:00')});
    const entry=process.env.WORKSPACE_ROOT?pathToFileURL(join(process.env.WORKSPACE_ROOT,'index.html')):new URL('../../workspace-v1/index.html',import.meta.url);
    entry.search='mode=demo';entry.hash='demo';
    await page.route(/^https?:\/\//,route=>route.abort());
    await page.goto(entry.href);
    const app=page.frameLocator('#tasks-pane');
    const title='Проверить этапный маршрут';
    const future='2026-12-08';

    await app.locator('.lane[data-stage=inbox] .lane-sort').selectOption('new');
    await app.locator('.lane[data-stage=inbox] [data-add-stage]').click();
    await app.getByLabel('Название',{exact:true}).fill(title);
    await app.locator('#editor [name=startDate]').fill(future);
    await app.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();

    const card=app.locator(`.lane[data-stage=inbox] [data-task-key]`).filter({has:app.getByRole('button',{name:title,exact:true})});
    await card.waitFor();
    const id=await card.getAttribute('data-task-key');
    assert.equal(await app.locator(`.lane[data-stage=ready] [data-task-key="${id}"]`).count(),0);

    await card.getByRole('button',{name:title,exact:true}).click();
    await app.locator('#utility [data-edit-task]').click();
    await app.locator('#editor [name=startDate]').fill('2026-12-07');
    await app.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
    await app.locator(`.lane[data-stage=ready] [data-task-key="${id}"]`).waitFor();
    assert.equal(await app.locator(`.lane[data-stage=inbox] [data-task-key="${id}"]`).count(),0);

    const ready=app.locator(`.lane[data-stage=ready] [data-task-key="${id}"]`);
    assert.equal(await ready.locator('.task-start-delay').count(),0);
    await ready.locator('.task-title').click();
    await app.locator('#utility [data-edit-task]').click();
    await app.locator('#editor [name=startDate]').fill('2026-12-04');
    await app.locator('#editor [name=due]').fill('2026-12-11');
    await app.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
    await ready.getByText('Начало просрочено · 3 дн.',{exact:true}).waitFor();
    assert.equal(await ready.getAttribute('data-start-overdue'),'3');
    assert.equal(await ready.locator('[data-deadline=overdue]').count(),0);
    await ready.locator('[data-work-op=begin]').click();
    const workDialog=app.locator('#work-dialog');
    await workDialog.locator('[name=title]').fill('Подготовить проверку');
    await workDialog.locator('[name=plan]').fill('2026-12-07T12:00');
    assert.equal(await workDialog.locator('[name=due]').count(),0);
    await workDialog.getByRole('button',{name:'Добавить этап',exact:true}).click();

    const active=app.locator(`.lane[data-stage=active] [data-task-key="${id}"]`);
    assert.equal(await active.count(),0);
    await ready.getByRole('button',{name:'В работу',exact:true}).click();
    const mainStage=active.locator('[data-work-stage]').filter({hasText:'Подготовить проверку'});
    await mainStage.locator('[data-work-op=pause]').waitFor();
    const firstStageId=await mainStage.getAttribute('data-work-stage');
    assert.equal(await active.locator('.task-start-delay').count(),0);

    await active.getByRole('button',{name:'Добавить этап',exact:true}).click();
    await workDialog.locator('[name=title]').fill('Сверить результат');
    await workDialog.locator('[name=plan]').fill('2026-12-07T12:00');
    await workDialog.getByLabel('Описание этапа').fill('Сопоставить результат с исходными данными.');
    await workDialog.getByRole('button',{name:'Добавить этап',exact:true}).click();

    assert.equal(await mainStage.getAttribute('data-work-status'),'running');
    await ready.getByRole('button',{name:'В работу',exact:true}).click();
    const taskStages=app.locator(`[data-task-key="${id}"] [data-work-stage]:not([data-work-context])`);
    const runningList=app.locator('#work-active');
    assert.equal(await runningList.locator(`[data-work-task="${id}"]`).count(),2);
    const another=app.locator('.lane[data-stage=ready] [data-task-key="stage-demo-0-0"] [data-work-op=start]').first();
    await another.click();
    assert.ok(await runningList.evaluate(el=>{
      const rows=el.querySelectorAll('.work-running');
      return rows.length>=4&&el.scrollHeight>el.clientHeight&&
        rows[2].getBoundingClientRect().bottom<=el.getBoundingClientRect().bottom+1&&
        rows[3].getBoundingClientRect().top>=el.getBoundingClientRect().bottom-1;
    }));
    await runningList.locator('[data-work-task="stage-demo-0-0"] [data-work-op=pause]').click();
    assert.equal(await runningList.locator(`[data-work-task="${id}"]`).count(),2);
    await runningList.getByRole('button',{name:'Пауза: Подготовить проверку',exact:true}).click();
    assert.equal(await taskStages.filter({hasText:'Подготовить проверку'}).getAttribute('data-work-status'),'paused');
    assert.equal(await taskStages.filter({hasText:'Сверить результат'}).getAttribute('data-work-status'),'running');
    await app.locator(`.lane[data-stage=active] [data-task-key="${id}"]`).waitFor();
    await app.locator(`.lane[data-stage=waiting] [data-task-key="${id}"]`).waitFor();

    const secondStage=taskStages.filter({hasText:'Сверить результат'});
    const waiting=app.locator(`.lane[data-stage=waiting] [data-task-key="${id}"]`);
    await waiting.locator('[data-work-op=request]').click();
    await workDialog.locator('[name=person]').selectOption('p1');
    await workDialog.locator('[name=text]').fill('Нужна сверка источника');
    await workDialog.getByRole('button',{name:'Перевести этап в ожидание'}).click();
    const nav=page.locator('#task-sections');
    await nav.getByRole('button',{name:'Карта зависимостей',exact:true}).click();
    const relation=app.locator(`[data-map-task="${id}"] [data-map-stage="${firstStageId}"]`);
    await relation.getByText('Нужна сверка источника',{exact:true}).waitFor();
    await relation.getByText('Анна Морозова',{exact:true}).click();
    await relation.getByText(/Сигма:/).waitFor();
    await nav.getByRole('button',{name:'Канбан',exact:true}).click();
    await secondStage.locator('[data-work-op=finish]').click();
    await workDialog.getByRole('button',{name:'Завершить этап',exact:true}).click();
    await app.locator(`.lane[data-stage=waiting] [data-task-key="${id}"]`).waitFor();
    assert.equal(await app.locator(`.lane[data-stage=done] [data-task-key="${id}"]`).count(),0);

    const firstStage=taskStages.filter({hasText:'Подготовить проверку'});
    await firstStage.locator('[data-work-op=start]').click();
    await firstStage.locator('[data-work-op=finish]').click();
    await workDialog.getByRole('button',{name:'Завершить этап',exact:true}).click();
    assert.equal(await app.locator('.lane[data-stage=done]').count(),0);
    const doneToggle=app.locator('#board-done');
    await doneToggle.click();
    await app.locator(`.lane[data-stage=done] [data-task-key="${id}"]`).waitFor();
    assert.equal(await app.locator(`.lane[data-stage=active] [data-task-key="${id}"]`).count(),0);
    assert.equal(await app.locator(`.lane[data-stage=waiting] [data-task-key="${id}"]`).count(),0);

    const done=app.locator(`.lane[data-stage=done] [data-task-key="${id}"]`);
    await done.locator(`[data-work-stage="${firstStageId}"]`).getByRole('button',{name:'Вернуть в работу',exact:true}).click();
    await active.waitFor();
    assert.equal(await app.locator(`.lane[data-stage=done] [data-task-key="${id}"]`).count(),0);
    await active.locator('.task-title').click();
    await app.locator('#utility [data-edit-task]').click();
    await app.locator('#editor [data-work-op=add]').click();
    await workDialog.locator('[name=title]').fill('Собрать итоговый пакет');
    await workDialog.locator('[name=plan]').fill('2026-12-07T12:05');
    await workDialog.getByRole('button',{name:'Добавить этап',exact:true}).click();
    await app.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
    const upcoming='Собрать итоговый пакет', reopened='Подготовить проверку';
    await card.waitFor();
    assert.equal(await ready.count(),0);
    await active.getByText(reopened,{exact:true}).waitFor();
    const delayedStage=ready.locator('.work-stage').filter({hasText:upcoming});
    await page.clock.fastForward(6*60000);
    await delayedStage.getByText('Начало этапа просрочено · 1 мин.',{exact:true}).waitFor();
    assert.equal(await ready.locator('.task-start-delay').count(),0);
    assert.equal(await active.locator('.work-stage-delay:visible').count(),0);
    await active.locator('[data-work-context]').getByText(upcoming,{exact:true}).waitFor();
    await ready.locator('[data-work-context]').getByText(reopened,{exact:true}).waitFor();
    assert.deepEqual(await ready.locator('[data-work-lane]').evaluateAll(nodes=>nodes.map(node=>node.dataset.workLane)),['active','ready']);
    await active.locator('[data-work-op=pause]').click();
    await waiting.getByText(reopened,{exact:true}).waitFor();
    await ready.getByText(upcoming,{exact:true}).waitFor();
    await waiting.locator('[data-work-context]').getByText(upcoming,{exact:true}).waitFor();
    assert.deepEqual(await ready.locator('[data-work-lane]').evaluateAll(nodes=>nodes.map(node=>node.dataset.workLane)),['waiting','ready']);
    await waiting.getByRole('button',{name:'Продолжить',exact:true}).click();
    await active.getByText(reopened,{exact:true}).waitFor();
    await ready.getByText(upcoming,{exact:true}).waitFor();
    await active.locator('[data-work-op=finish]').click();
    await workDialog.getByRole('button',{name:'Завершить этап',exact:true}).click();
    await ready.getByText(upcoming,{exact:true}).waitFor();
    assert.equal(await done.count(),0,'An unstarted stage prevents completion');
    await ready.getByRole('button',{name:'В работу',exact:true}).click();
    assert.equal(await active.locator('.work-stage-delay:visible').count(),0);
    await active.locator('[data-work-op=finish]').click();
    await workDialog.getByRole('button',{name:'Завершить этап',exact:true}).click();
    await done.waitFor();
    if(await done.locator('.work-disclosure').getAttribute('open')===null)await done.locator('.work-disclosure summary').click();
    await done.locator('[data-work-op=add]').click();
    await workDialog.locator('[name=title]').fill('Добавленная проверка');
    await workDialog.getByRole('button',{name:'Добавить этап',exact:true}).click();
    await ready.getByText('Добавленная проверка',{exact:true}).waitFor();
    assert.equal(await done.count(),0);
    assert.equal(await active.count(),0,'Adding a planned stage never starts a timer');
    const cancelTitle='Отмена проверки';
    await page.getByRole('button',{name:'Быстрая задача',exact:true}).click();
    await app.getByLabel('Что нужно сделать?').fill(cancelTitle);
    await app.getByRole('button',{name:'Добавить во входящие',exact:true}).click();
    const queued=app.locator('.lane[data-stage=inbox] .ticket').filter({hasText:cancelTitle});
    await queued.locator('[data-work-op=begin]').click();
    await workDialog.locator('[name=title]').fill('Отменяемый этап');
    await workDialog.getByRole('button',{name:'Добавить этап',exact:true}).click();
    await queued.locator('[data-work-op=start]').click();
    const cancelledLane=app.locator('.lane[data-stage=cancelled]');
    const cancelledToggle=app.locator('#board-cancelled');
    const initialCancelled=Number((await cancelledToggle.textContent()).split(' · ').at(-1));
    assert.equal(await cancelledLane.count(),0);
    page.once('dialog',dialog=>dialog.accept());
    await app.locator('.lane[data-stage=active] .ticket').filter({hasText:cancelTitle}).locator('[data-work-op=cancel]').click();
    assert.equal(await cancelledToggle.textContent(),`Отменено/Удалено · ${initialCancelled+1}`);
    await cancelledToggle.click();
    const cancelled=cancelledLane.locator('.ticket').filter({hasText:cancelTitle});
    await cancelled.getByRole('button',{name:'Вернуть в работу',exact:true}).click();
    await app.locator('.lane[data-stage=active]').getByRole('button',{name:cancelTitle,exact:true}).waitFor();
    assert.equal(await cancelledToggle.textContent(),`Отменено/Удалено · ${initialCancelled}`);
    await cancelledToggle.click();
    assert.equal(await cancelledLane.count(),0);
    const resettable=app.locator('.lane[data-stage=active] .ticket').filter({hasText:cancelTitle});
    page.once('dialog',dialog=>dialog.accept());
    await resettable.locator('[data-work-op=reset-stage]').click();
    await queued.locator('[data-work-op=start]').click();
    page.once('dialog',dialog=>dialog.accept());
    await resettable.locator('[data-work-op=reset-task]').click();
    await queued.waitFor();
    assert.equal(await resettable.count(),0);
    await page.locator('[data-task-command=legend]').click();
    const legend=app.getByRole('dialog',{name:'Легенда карточек'});
    await legend.getByText('Управление этапами',{exact:true}).waitFor();
    assert.equal(await legend.locator('.work-icon[data-tone=reset-task]').count(),1);
    await legend.getByText('Вернуть этап в начало',{exact:true}).waitFor();
  }finally{await browser.close();}
});

test('Deleting a stage from Kanban is confirmed; editor deletion is saved with the task',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:950},timezoneId:'Europe/Moscow'});
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+03:00'));
    await page.route(/^https?:\/\//,route=>route.abort());
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    const app=page.frameLocator('#tasks-pane'), form=app.locator('#task-form'), stageForm=app.locator('#work-stage-form');
    const title='Проверка удаления этапов';
    await app.locator('.lane[data-stage=inbox] [data-add-stage]').click();
    await form.getByLabel('Название',{exact:true}).fill(title);
    for(const name of ['Удаляемый первый этап','Оставшийся этап']){
      await form.locator('[data-work-op=add]').click();
      await stageForm.getByLabel('Название этапа').fill(name);
      await stageForm.getByLabel('План начала этапа').fill('2026-12-07T11:00');
      await stageForm.getByRole('button',{name:'Добавить этап',exact:true}).click();
    }
    const save=form.getByRole('button',{name:'Сохранить и вернуться',exact:true});
    await save.click();
    const card=app.locator('.lane .ticket').filter({has:app.getByRole('button',{name:title,exact:true})});
    const stage=(root,name)=>root.locator('[data-work-stage]').filter({hasText:name});
    const remove=(root,name)=>stage(root,name).getByRole('button',{name:'Удалить этап',exact:true});
    const first='Удаляемый первый этап', last='Оставшийся этап';
    await card.locator('.task-title').click();
    await stage(card,first).locator('[data-work-op=start]').click();
    await card.and(app.locator('.lane[data-stage=active] .ticket')).locator('.task-title').click();
    await stage(card,first).locator('[data-work-op=pause]').waitFor();
    page.once('dialog',dialog=>dialog.dismiss());
    await remove(card,first).click();
    assert.equal(await stage(card,first).count(),2);
    const confirmation=page.waitForEvent('dialog');
    page.once('dialog',dialog=>dialog.accept());
    await remove(card,first).click();
    assert.match((await confirmation).message(),/фактическ/i);
    const archived=app.locator('.lane[data-stage=cancelled] .ticket').filter({has:app.getByRole('button',{name:title,exact:true})});
    const live=app.locator('.lane[data-stage=ready] .ticket').filter({has:app.getByRole('button',{name:title,exact:true})});
    await app.locator('#board-cancelled').click();
    await stage(archived,first).getByText('Удалён',{exact:true}).waitFor();
    assert.equal(await stage(archived,first).locator('button').count(),0);
    assert.equal(await stage(live,first).getAttribute('data-work-context'),'');
    await stage(live,last).waitFor();
    assert.equal(await app.locator('#work-active').getByRole('button',{name:`Пауза: ${first}`,exact:true}).count(),0);
    await live.locator('.task-title').dblclick();
    page.once('dialog',dialog=>dialog.accept());
    await remove(form,last).click();
    await stage(form,last).getByText('Удалён',{exact:true}).waitFor();
    page.once('dialog',dialog=>dialog.accept());
    await form.getByRole('button',{name:'Назад без сохранения',exact:true}).click();
    await live.locator('.task-title').click();
    await remove(live,last).waitFor();
    await live.locator('.task-title').dblclick();
    page.once('dialog',dialog=>dialog.accept());
    await remove(form,last).click();
    await save.click();
    await stage(archived,last).getByText('Удалён',{exact:true}).waitFor();
    await live.locator('.task-title').click();
    const detail=app.locator('#utility'), deleteTask=detail.getByRole('button',{name:'Удалить задачу',exact:true});
    const footer=detail.locator('.task-preview-footer');
    await footer.locator('[data-delete-task]').waitFor();
    await page.setViewportSize({width:980,height:600});
    assert.ok(await deleteTask.evaluate(btn=>{
      const r=btn.getBoundingClientRect(),d=btn.closest('dialog').getBoundingClientRect();
      return r.top>=d.top&&r.bottom<=d.bottom&&r.right<=d.right&&r.bottom<=innerHeight;
    }));
    await detail.getByText('Дата начала',{exact:true}).waitFor();
    page.once('dialog',dialog=>dialog.dismiss());
    await deleteTask.click();
    await live.waitFor();
    page.once('dialog',dialog=>dialog.accept());
    await deleteTask.click();
    await live.waitFor({state:'detached'});
    await archived.waitFor();
    await archived.locator('.task-title').click();
    await detail.getByText('Задача удалена',{exact:true}).waitFor();
    assert.equal(await detail.locator('[data-work-op], [data-edit-task]').count(),0);
  }finally{await browser.close();}
});

test('Demo buttons reflect stage status and completed context is read-only on the board',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:950},timezoneId:'Europe/Moscow'});
    await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+03:00'));
    await page.route(/^https?:\/\//,route=>route.abort());
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    const app=page.frameLocator('#tasks-pane');
    const ticket=(lane,id)=>app.locator(`.lane[data-stage=${lane}] [data-task-key="${id}"]`);
    const ready=ticket('ready','stage-demo-0-0');
    await ready.locator('.task-title').click();
    await ready.locator('[data-work-op=start][data-work-primary]').waitFor();
    const active=ticket('active','archive-0-2');
    await active.locator('.task-title').click();
    await active.locator('[data-work-op=pause][data-work-primary]').waitFor();
    const palette=()=>app.locator('.board').evaluate(board=>['start','pause','cancel','finish','request'].map(op=>{
      const button=board.querySelector(`.work-panel .work-actions [data-work-op=${op}]`);
      const {backgroundColor,color}=getComputedStyle(button);
      return {backgroundColor,color,icon:getComputedStyle(button.querySelector('.work-icon')).color};
    }));
    const light=await palette();
    await app.locator('html').evaluate(el=>el.dataset.theme='dark');
    const dark=await palette();
    await app.locator('html').evaluate(el=>el.dataset.theme='light');
    for(const theme of [light,dark]){
      assert.equal(new Set(theme.map(x=>x.backgroundColor)).size,5);
      assert.ok(theme.every(x=>x.color===x.icon));
    }
    assert.ok(dark.every((x,i)=>x.backgroundColor!==light[i].backgroundColor));
    assert.equal(await active.locator('[data-work-op=start]').count(),0);
    for(const card of [ticket('active','archive-0-4'),ticket('ready','demo-2')]){
      await card.locator('.task-title').click();
      await card.getByRole('button',{name:'Добавить этап',exact:true}).waitFor();
      assert.equal(await card.locator('[data-work-stage]').count(),0);
    }
    const paused=ticket('waiting','stage-demo-3-0');
    await paused.locator('.task-title').click();
    await paused.getByRole('button',{name:'Продолжить',exact:true}).waitFor();
    await paused.getByRole('button',{name:'Вернуть этап в начало',exact:true}).waitFor();
    const mixed=ticket('ready','stage-demo-7-0');
    const completed=mixed.locator('[data-work-stage=prepare]');
    await completed.waitFor();
    assert.equal(await completed.getAttribute('data-work-context'),'');
    assert.equal(await completed.locator('button').count(),0);
    assert.notEqual(await completed.evaluate(node=>getComputedStyle(node).backgroundColor),await mixed.locator('[data-work-stage=main]').evaluate(node=>getComputedStyle(node).backgroundColor));
    await mixed.locator('.task-title').click();
    const reset=app.locator('#utility [data-work-stage=prepare]').getByRole('button',{name:'Вернуть этап в начало',exact:true});
    await reset.waitFor();
    page.once('dialog',dialog=>dialog.accept());
    await reset.click();
    await mixed.locator('[data-work-stage=main][data-work-status=ready]').waitFor();
    await ticket('inbox','stage-demo-7-0').locator('[data-work-stage=prepare][data-work-status=ready]').waitFor();
    await mixed.locator('[data-work-stage=prepare][data-work-context]').waitFor();
  }finally{await browser.close();}
});
