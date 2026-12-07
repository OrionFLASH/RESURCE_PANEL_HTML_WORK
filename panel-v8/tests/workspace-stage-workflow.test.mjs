import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium,webkit} from 'playwright';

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
    await ready.locator('[data-work-op=begin]').click();
    const workDialog=app.locator('#work-dialog');
    await workDialog.locator('[name=title]').fill('Подготовить проверку');
    await workDialog.getByRole('button',{name:'Добавить и начать',exact:true}).click();

    const active=app.locator(`.lane[data-stage=active] [data-task-key="${id}"]`);
    const mainStage=active.locator('[data-work-stage]').filter({hasText:'Подготовить проверку'});
    await mainStage.locator('[data-work-op=pause]').waitFor();

    await active.getByRole('button',{name:'Добавить этап',exact:true}).click();
    await workDialog.locator('[name=title]').fill('Сверить результат');
    await workDialog.getByRole('button',{name:'Добавить и начать',exact:true}).click();

    const taskStages=app.locator(`[data-task-key="${id}"] [data-work-stage]`);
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
    const relation=app.locator(`[data-map-task="${id}"] [data-map-stage="main"]`);
    await relation.getByText('Нужна сверка источника',{exact:true}).waitFor();
    await relation.getByText('Анна Морозова',{exact:true}).click();
    await relation.getByText(/Сигма:/).waitFor();
    await nav.getByRole('button',{name:'Канбан',exact:true}).click();
    await secondStage.locator('[data-work-op=finish]').click();
    await app.locator(`.lane[data-stage=waiting] [data-task-key="${id}"]`).waitFor();
    assert.equal(await app.locator(`.lane[data-stage=done] [data-task-key="${id}"]`).count(),0);

    const firstStage=app.locator(`[data-task-key="${id}"] [data-work-stage]`).filter({hasText:'Подготовить проверку'});
    await firstStage.locator('[data-work-op=start]').click();
    await firstStage.locator('[data-work-op=finish]').click();
    await app.locator(`.lane[data-stage=done] [data-task-key="${id}"]`).waitFor();
    assert.equal(await app.locator(`.lane[data-stage=active] [data-task-key="${id}"]`).count(),0);
    assert.equal(await app.locator(`.lane[data-stage=waiting] [data-task-key="${id}"]`).count(),0);

    const done=app.locator(`.lane[data-stage=done] [data-task-key="${id}"]`);
    if(await done.locator('.work-disclosure').getAttribute('open')===null)await done.locator('.work-disclosure summary').click();
    await done.locator('[data-work-stage=main]').getByRole('button',{name:'Возобновить этап',exact:true}).click();
    await active.waitFor();
    assert.equal(await app.locator(`.lane[data-stage=done] [data-task-key="${id}"]`).count(),0);
    await active.locator('.task-title').click();
    await app.locator('#utility [data-edit-task]').click();
    await app.locator('#editor [data-work-op=add]').click();
    await workDialog.locator('[name=title]').fill('Собрать итоговый пакет');
    await workDialog.locator('[name=plan]').fill('2026-12-07T15:00');
    await workDialog.getByRole('button',{name:'Добавить этап',exact:true}).click();
    await app.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
    const upcoming='Собрать итоговый пакет', reopened='Подготовить проверку';
    await ready.getByText(upcoming,{exact:true}).waitFor();
    await active.getByText(reopened,{exact:true}).waitFor();
    assert.equal(await active.getByText(upcoming,{exact:true}).count(),0);
    assert.equal(await ready.getByText(reopened,{exact:true}).count(),0);
    assert.deepEqual(await ready.locator('[data-work-lane]').evaluateAll(nodes=>nodes.map(node=>node.dataset.workLane)),['active','ready']);
    await active.locator('[data-work-op=pause]').click();
    await waiting.getByText(reopened,{exact:true}).waitFor();
    await ready.getByText(upcoming,{exact:true}).waitFor();
    assert.equal(await waiting.getByText(upcoming,{exact:true}).count(),0);
    assert.deepEqual(await ready.locator('[data-work-lane]').evaluateAll(nodes=>nodes.map(node=>node.dataset.workLane)),['waiting','ready']);
    await waiting.locator('[data-work-op=start]').click();
    await active.getByText(reopened,{exact:true}).waitFor();
    await ready.getByText(upcoming,{exact:true}).waitFor();
    await active.locator('[data-work-op=finish]').click();
    await ready.getByText(upcoming,{exact:true}).waitFor();
    assert.equal(await done.count(),0,'An unstarted stage prevents completion');
    await ready.locator('[data-work-op=start]').click();
    await active.locator('[data-work-op=finish]').click();
    await done.waitFor();
    if(await done.locator('.work-disclosure').getAttribute('open')===null)await done.locator('.work-disclosure summary').click();
    await done.locator('[data-work-op=add]').click();
    await workDialog.locator('[name=title]').fill('Добавленная проверка');
    await workDialog.getByRole('button',{name:'Добавить этап',exact:true}).click();
    await ready.getByText('Добавленная проверка',{exact:true}).waitFor();
    assert.equal(await done.count(),0);
    assert.equal(await active.count(),0,'Adding a planned stage never starts a timer');
  }finally{await browser.close();}
});
