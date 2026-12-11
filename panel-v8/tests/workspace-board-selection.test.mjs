import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {chromium,webkit} from 'playwright';
import M from '../../workspace-v1/tasks/model.js';

test('Kanban selects matching cards and scrolls the other columns independently', {timeout:30000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'navigator-board-selection-'));
  const server=spawn(process.execPath,[fileURLToPath(new URL('../../workspace-v1/server.cjs',import.meta.url)),'0'],{env:{...process.env,NAVIGATOR_DATA_DIR:dir},stdio:['ignore','pipe','inherit']});
  const closed=once(server,'close');
  t.after(async()=>{server.kill();await closed;await rm(dir,{recursive:true,force:true});});
  const lines=createInterface({input:server.stdout});
  const [line]=await Promise.race([once(lines,'line'),closed.then(()=>{throw Error('Server exited before OPEN');})]);
  const origin=line.match(/^OPEN (http:\/\/127\.0\.0\.1:\d+\/)$/)[1];
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch(process.env.PLAYWRIGHT_BROWSERS_PATH?{}:{channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:950}});
  page.setDefaultTimeout(4500);
  await page.route(/^https?:\/\//,route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  const now=Date.now()-10000;
  const filler=(lane,count)=>Array.from({length:count},(_,i)=>M.task({id:`${lane}-${i}`,title:`Task ${lane} ${i}`,stage:lane},now));
  const shared=M.task({id:'selected-card',title:'Shared task'},now);
  for(const [i,lane] of ['active','waiting','inbox'].entries()){
    const stage=M.work.add(shared,`Step ${lane}`,lane==='inbox'?now+86400000:undefined);
    if(lane!=='inbox'){M.work.action([shared],shared,stage.id,'start',now+i*1000);if(lane==='waiting')M.work.action([shared],shared,stage.id,'pause',now+2000);}
  }
  const state={version:1,sample:false,contacts:[],tasks:[...filler('waiting',16),...filler('inbox',7),shared,...filler('active',10)]};
  await page.goto(origin);
  await page.evaluate(async state=>{NavigatorStore.save('tasks',state);await NavigatorStore.flush();},state);
  await page.goto(origin+'?qa=selection#tasks');
  const frame=page.frameLocator('#tasks-pane');
  for(const height of [950,710]){
    await page.setViewportSize({width:1440,height});
    await frame.locator('.board').evaluate(board=>{
      const gap=document.documentElement.clientHeight-board.getBoundingClientRect().bottom;
      if(gap<0||gap>8)throw Error(`Kanban bottom gap: ${gap}px; ${[board,board.parentElement,board.closest('main')].map(el=>`${el.clientWidth}×${el.clientHeight}/${getComputedStyle(el).display}`).join(', ')}; viewport ${innerWidth}×${innerHeight}`);
      for(const lane of board.children){
        if(Math.abs(lane.getBoundingClientRect().bottom-board.getBoundingClientRect().bottom)>1)throw Error('Lane does not reach the bottom');
      }
    });
  }
  await page.setViewportSize({width:1440,height:950});
  const card=lane=>frame.locator(`.lane[data-stage=${lane}] [data-task-key=selected-card]`);
  await card('active').waitFor();
  const stages=card('active').locator('.ticket-meta [data-work-lane]');
  assert.deepEqual(await stages.evaluateAll(nodes=>nodes.map(el=>el.dataset.workLane)),['active','waiting','inbox']);
  assert.equal(await card('active').locator('.work-lanes').count(),0);
  const appearance=async()=>card('active').evaluate(ticket=>{
    const meta=ticket.querySelector('.ticket-meta'), source=meta.querySelector('.task-source');
    const tags=[...meta.querySelectorAll('[data-work-lane]')];
    const root=ticket.closest('.board');
    const lanes=[...root.querySelectorAll('.lane')];
    return {
      compact:tags.every(tag=>tag.getBoundingClientRect().right<=source.getBoundingClientRect().left&&tag.getBoundingClientRect().height<=source.getBoundingClientRect().height+1),
      matches:tags.every(tag=>tag.querySelector('svg')?.innerHTML===root.querySelector(`.lane[data-stage=${tag.dataset.workLane}] .lane-title svg`)?.innerHTML),
      shapes:lanes.map(lane=>lane.querySelector('.lane-title svg')?.innerHTML),
      colors:lanes.map(lane=>getComputedStyle(lane).backgroundColor),
      sheet:getComputedStyle(ticket).backgroundColor
    };
  });
  const light=await appearance();
  assert.ok(light.compact&&light.matches);
  assert.equal(new Set(light.shapes).size,4);
  assert.equal(new Set(light.colors).size,4);
  assert.ok(!light.colors.includes(light.sheet));
  const iframe=await page.locator('#tasks-pane').elementHandle();
  const taskDocument=await iframe.contentFrame();
  await taskDocument.evaluate(()=>document.documentElement.dataset.theme='dark');
  const dark=await appearance();
  assert.equal(new Set(dark.colors).size,4);
  assert.notDeepEqual(dark.colors,light.colors);
  await taskDocument.evaluate(()=>document.documentElement.dataset.theme='light');
  for(const id of ['done','cancelled'])await frame.locator(`[data-board-lane=${id}]`).click();
  const all=await appearance();
  assert.equal(new Set(all.shapes).size,6);
  assert.equal(new Set(all.colors).size,6);
  for(const id of ['done','cancelled'])await frame.locator(`[data-board-lane=${id}]`).click();
  await page.setViewportSize({width:460,height:700});
  await card('active').locator('.ticket-meta').evaluate(meta=>{
    if(meta.scrollWidth>meta.clientWidth+1)throw Error('Stage metadata overflows the card on a narrow board');
  });
  await page.setViewportSize({width:1440,height:950});
  const selection=frame.locator('[data-card-selection]');
  const title=card('active').locator('.task-title');
  const firstStageCard=frame.locator('.board .ticket').filter({has:frame.locator('[data-work-op=begin]')}).first();
  await firstStageCard.waitFor();
  assert.equal(await firstStageCard.locator('[data-work-op=begin]').isVisible(),false);
  await firstStageCard.locator('.task-title').press('Space');
  assert.equal(await firstStageCard.locator('[data-work-op=begin]').isVisible(),true);
  await page.keyboard.press('Escape');
  await firstStageCard.locator('.task-title').click();
  assert.equal(await firstStageCard.locator('[data-work-op=begin]').isVisible(),true);
  await page.keyboard.press('Escape');
  const assertStageFocus=async active=>{
    for(const lane of ['active','waiting','inbox']){
      const buttons=card(lane).locator('.work-disclosure .work-actions button:visible');
      assert.equal((await buttons.count())>0,lane===active,`Stage controls in ${lane}, selected: ${active||'none'}`);
    }
  };
  assert.ok(await card('active').locator('.work-stage header').first().isVisible());
  await assertStageFocus();
  await title.hover();
  await assertStageFocus();
  await title.click();
  assert.equal(await card('active').getAttribute('data-card-selection'),'active');
  assert.equal(await card('waiting').getAttribute('data-card-selection'),'related');
  assert.equal(await card('inbox').getAttribute('data-card-selection'),'related');
  await assertStageFocus('active');
  for(const lane of ['waiting','inbox']){
    await card(lane).evaluate(el=>{
      const list=el.closest('.lane-cards'), box=list.getBoundingClientRect(), card=el.getBoundingClientRect();
      if(!(list.scrollTop>0&&card.top>=box.top-2&&card.top<box.bottom-20))throw Error(`Card is clipped: ${JSON.stringify({top:card.top,boxTop:box.top,bottom:box.bottom,scroll:list.scrollTop})}`);
    });
  }
  await card('waiting').locator('.task-title').click();
  assert.equal(await card('waiting').getAttribute('data-card-selection'),'active');
  await assertStageFocus('waiting');
  await page.keyboard.press('Escape');
  assert.equal(await selection.count(),0);
  await assertStageFocus();
  const stageSummary=card('active').locator('.work-disclosure > summary');
  await stageSummary.press('Enter');
  await stageSummary.press('Enter');
  await assertStageFocus('active');
  await page.keyboard.press('Tab');
  assert.ok(await card('active').locator('.work-actions button:focus').count());
  await page.keyboard.press('Escape');
  assert.equal(await selection.count(),0);
  assert.ok(await stageSummary.evaluate(el=>document.activeElement===el));
  await stageSummary.click();
  assert.equal(await card('active').getAttribute('data-card-selection'),'active');
  await assertStageFocus();
  await stageSummary.click();
  await assertStageFocus('active');
  await page.keyboard.press('Escape');
  await stageSummary.press('Enter');
  await stageSummary.press('Space');
  await assertStageFocus('active');
  await page.keyboard.press('Tab');
  assert.ok(await card('active').locator('.work-actions button:focus').count());
  await card('active').locator('.work-disclosure [data-work-op=edit]:visible').click();
  await frame.locator('#work-dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await assertStageFocus();
  await card('active').locator('.ticket-meta').click();
  assert.equal(await card('active').getAttribute('data-card-selection'),'active');
  await frame.locator('.lane[data-stage=active] h2').click();
  assert.equal(await selection.count(),0);
  await assertStageFocus();
  await title.click();
  await page.locator('#tasks-nav > summary').click();
  await selection.first().waitFor({state:'detached'});
  await title.click();
  const actions=card('active').getByRole('group',{name:'Действия с задачей'});
  const view=actions.getByRole('button',{name:'Просмотр',exact:true});
  assert.equal(await view.locator('svg').count(),1);
  const colors=await actions.getByRole('button').evaluateAll(buttons=>buttons.map(button=>getComputedStyle(button).backgroundColor));
  assert.equal(new Set(colors).size,3);
  await view.click();
  await frame.locator('#utility[open]').waitFor();
  assert.ok(await frame.locator('#utility .work-actions button:visible').count());
  await page.keyboard.press('Escape');
  await title.press('Enter');
  await frame.locator('#utility[open]').waitFor();
  await page.keyboard.press('Escape');
  await title.dblclick();
  await frame.locator('#task-form [name=title]').waitFor();
  assert.equal(await frame.locator('#task-form [name=title]').inputValue(),'Shared task');
  await page.locator('[data-task-view=board]').click();
  await title.click();
  await actions.getByRole('button',{name:'Редактировать задачу'}).click();
  await frame.locator('#task-form [name=title]').waitFor();
  await page.locator('[data-task-view=board]').click();
  await title.click();
  page.once('dialog',d=>d.dismiss());
  await actions.getByRole('button',{name:'Удалить задачу'}).click();
  assert.equal(await card('active').count(),1);
  page.once('dialog',d=>d.accept());
  await actions.getByRole('button',{name:'Удалить задачу'}).click();
  await card('cancelled').waitFor();
  assert.equal(await card('active').count(),0);
});
