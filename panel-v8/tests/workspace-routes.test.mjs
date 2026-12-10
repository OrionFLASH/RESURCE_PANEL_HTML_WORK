import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import M from '../../workspace-v1/tasks/model.js';

test('Deep links restore navigation; confirmed purge survives a server restart', {timeout:40000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'navigator-routes-'));
  let server, closed;
  const stop=async()=>{if(server){server.kill();await closed;server=null;}};
  t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true});});
  await cp(fileURLToPath(new URL('../../workspace-v1/',import.meta.url)),dir,{recursive:true,filter:f=>!f.endsWith('/navigator-data')});

  const start=async()=>{
    server=spawn(process.execPath,[join(dir,'server.cjs'),'0'],{stdio:['ignore','pipe','inherit']});
    closed=once(server,'close');
    const [line]=await Promise.race([once(createInterface({input:server.stdout}),'line'),closed.then(()=>{throw Error('Server failed to start');})]);
    return line.match(/^OPEN (http:\/\/127\.0\.0\.1:\d+\/)$/)[1];
  };
  let origin=await start();
  const browser=await chromium.launch(process.env.PLAYWRIGHT_BROWSERS_PATH?{}:{channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:950}});
  const errors=[];page.on('pageerror',error=>errors.push(String(error)));t.after(()=>assert.deepEqual(errors,[]));
  page.setDefaultTimeout(4500);
  await page.route(/^https?:\/\//,route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  const mixed=M.task({id:'mixed',title:'Mixed work'}), doomed=M.task({id:'old-task',title:'Archived task'});
  const old=M.work.add(mixed,'Old stage');M.work.add(mixed,'Live stage');M.work.remove(mixed,old.id);
  M.work.add(doomed,'Doomed stage');M.work.deleteTask(doomed);mixed.depends=doomed.id;
  await page.goto(origin);
  await page.evaluate(async tasks=>{NavigatorStore.save('tasks',{version:1,sample:false,tasks,contacts:[]});await NavigatorStore.flush();},[mixed,doomed]);
  assert.equal(await page.evaluate(async()=>{
    const accepted=NavigatorStore.save('links',{sections:[{id:'comms',name:'Sample section'}],links:[{id:'sample-link',section:'comms',title:'Sample link',url:'https://example.invalid/',check:false}]});
    await NavigatorStore.flush();return accepted&&NavigatorStore.get('links')?.sections?.[0]?.id;
  }),'comms');

  await page.reload();
  const frame=page.frameLocator('#tasks-pane');
  const hash=value=>page.waitForFunction(value=>location.hash===value,value);
  await page.goto(origin+'#tasks/calendar');
  await frame.locator('body[data-view=calendar]').waitFor();
  await page.locator('[data-task-view=board]').click();await hash('#tasks');
  await page.goBack();await frame.locator('body[data-view=calendar]').waitFor();
  await page.goto(origin+'#tasks/board/lane/cancelled');
  const detail=frame.locator('#utility[open]');
  const onlyDelete=async(container,label)=>assert.deepEqual(
    await container.locator('[data-delete-task], [data-purge-task]').evaluateAll(buttons=>buttons.map(b=>b.getAttribute('aria-label')||b.textContent.trim())),[label]);
  for(const [lane,label] of [['.lane:not([data-stage=cancelled])','Удалить задачу'],['.lane[data-stage=cancelled]','Удалить задачу окончательно']]){
    const projection=frame.locator(`${lane} [data-task-key=mixed]`);
    await projection.locator('.task-title').click();
    await onlyDelete(projection.locator('.selection-actions'),label);
    await projection.getByRole('button',{name:'Просмотр',exact:true}).click();
    await onlyDelete(detail,label);
    await detail.getByRole('button',{name:'Закрыть данные'}).click();
  }
  await page.goto(origin+'#tasks/board/task/mixed');
  await detail.getByRole('heading',{name:'Mixed work'}).waitFor().catch(async error=>{throw Error(`${error.message}\n${page.url()} ${JSON.stringify(errors)} ${await frame.locator('body').getAttribute('data-view')}`);});
  await detail.getByRole('button',{name:'Редактировать задачу'}).click();await hash('#tasks/editor/task/mixed');
  await page.reload();assert.equal(await frame.locator('#task-form [name=title]').inputValue(),'Mixed work');
  await page.goto(origin+'#tasks/board/task/mixed');
  const stage=detail.getByRole('button',{name:'Удалить этап окончательно: Old stage'});
  page.once('dialog',d=>d.dismiss());await stage.click();await stage.waitFor();
  page.once('dialog',d=>d.accept());await stage.click();await stage.waitFor({state:'detached'});
  await detail.getByRole('button',{name:'Закрыть данные'}).click();
  await page.goto(origin+'#tasks/board/lane/cancelled');
  const card=frame.locator('.lane[data-stage=cancelled] [data-task-key=old-task]');
  await card.locator('.task-title').click();
  page.once('dialog',d=>d.accept());await card.getByRole('button',{name:'Удалить задачу окончательно'}).click();
  await card.waitFor({state:'detached'});
  await page.waitForFunction(()=>NavigatorStore.acknowledged('tasks'));
  await stop();origin=await start();await page.goto(origin+'#tasks/board/task/old-task');
  await frame.locator('body[data-view=board]').waitFor();
  const saved=await page.evaluate(()=>NavigatorStore.state.data.tasks.tasks);
  assert.deepEqual(saved.map(t=>t.id),['mixed']);assert.equal(saved[0].depends,'');assert.deepEqual(saved[0].workStages.map(s=>s.title),['Live stage']);
  await page.goto(origin+'#links');
  const section=page.locator('#link-sections button[data-action=section][data-id]:not([data-id=""])').first();
  const sectionId=await section.getAttribute('data-id').catch(async error=>{throw Error(`${error.message}\n${await page.evaluate(()=>JSON.stringify({boot:NavigatorStore.get('links'),rail:document.querySelector('#link-sections').innerHTML,area:document.body.dataset.area}))} ${errors}`);});
  await section.click();await hash('#links/section/'+encodeURIComponent(sectionId));
  await page.reload();await page.locator('#link-sections [data-id=comms][aria-pressed=true]').waitFor();
  await page.goto(origin+'#links/section/comms/item/sample-link');
  await page.locator('#board-grid [data-link-id=sample-link]').waitFor();
  await page.goto(origin+'?mode=demo#notes/note/example-0/step/demo-period');
  await page.locator('[data-knowledge-step=demo-period][data-linked-highlight]').waitFor();
  await page.goto(origin+'?mode=demo#notes/edit/example-0');
  await page.locator('#knowledge-editor[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.goto(origin+'?mode=demo#tasks/settings');
  const tab=frame.locator('[data-settings-section]:not([data-settings-section=people])').first();
  const key=await tab.getAttribute('data-settings-section');
  await tab.click();await hash('#tasks/settings/section/'+key);
  await page.reload();await frame.locator(`[data-settings-section="${key}"][aria-pressed=true]`).waitFor();
});
