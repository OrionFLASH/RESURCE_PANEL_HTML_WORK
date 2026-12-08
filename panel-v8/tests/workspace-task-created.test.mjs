import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';

test('Inbox sorts in both directions and editing dates never changes the creation timestamp',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({timezoneId:'Europe/Moscow'});
    page.setDefaultTimeout(5000);
    await page.clock.install({time:new Date('2026-12-07T12:00:00+03:00')});
    await page.route(/^https?:/,route=>route.abort());
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    const app=page.frameLocator('#tasks-pane'), inbox=app.locator('.lane[data-stage=inbox]');
    const form=app.locator('#task-form'), title=form.getByLabel('Название',{exact:true});
    const save=form.getByRole('button',{name:'Сохранить и вернуться',exact:true});
    const openNew=()=>inbox.locator('[data-add-stage=inbox]').click();
    const sort=inbox.locator('.lane-sort');
    assert.equal(await sort.inputValue(),'new');
    await openNew();await title.fill('Очередь: первая');
    await page.clock.fastForward(120000);
    const before=await form.evaluate(()=>Date.now());
    await save.click();
    const after=await inbox.evaluate(()=>Date.now());
    await page.clock.fastForward(120000);
    await openNew();await title.fill('Очередь: вторая');await save.click();
    const names=()=>inbox.getByRole('button',{name:/^Очередь:/}).allTextContents();
    assert.deepEqual(await names(),['Очередь: вторая','Очередь: первая']);
    const first=inbox.getByRole('button',{name:'Очередь: первая',exact:true});
    await first.click();
    const preview=app.getByRole('dialog',{name:'Просмотр задачи'});
    const created=preview.locator('time[data-task-created]');
    const iso=await created.getAttribute('datetime');
    assert.ok(Date.parse(iso)>=before&&Date.parse(iso)<=after);
    await preview.getByRole('button',{name:'Редактировать задачу'}).click();
    await form.getByLabel('Дата начала',{exact:true}).fill('2027-01-01');
    await form.getByLabel('Срок',{exact:true}).fill('2027-01-02');
    await page.clock.fastForward(120000);await save.click();
    assert.deepEqual(await names(),['Очередь: вторая','Очередь: первая']);
    await first.click();
    assert.equal(await created.getAttribute('datetime'),iso);
    await preview.getByText('Дата начала',{exact:true}).waitFor();
    await preview.getByText('Срок',{exact:true}).waitFor();
    await preview.getByRole('button',{name:'Закрыть данные'}).click();
    await sort.selectOption('old');
    while(await inbox.getByRole('button',{name:/Показать ещё/}).count()){
      await inbox.getByRole('button',{name:/Показать ещё/}).click();
    }
    assert.deepEqual(await names(),['Очередь: первая','Очередь: вторая']);
  }finally{await browser.close();}
});