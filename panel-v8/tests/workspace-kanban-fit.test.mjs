import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cp,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium,webkit} from 'playwright';

test('Desktop Kanban fits the window while long lanes remain accessible',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1536,height:800}});
    await page.route(/^https?:\/\//,r=>r.abort());
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    await page.locator('[data-task-view=board]').click();
    const app=page.frameLocator('#tasks-pane');
    await app.locator('#board-done').click();
    await app.locator('#board-cancelled').click();
    for(const viewport of [{width:1536,height:800},{width:1920,height:1080}]){
      await page.setViewportSize(viewport);
      const stats=await app.locator('.board').evaluate(el=>{
        const root=document.documentElement,lanes=Array.from(el.querySelectorAll('.lane'));
        return {screen:root.scrollHeight===innerHeight&&root.scrollWidth===innerWidth,
          bottom:el.getBoundingClientRect().bottom<=innerHeight,
          visible:lanes.length===6&&lanes.every(l=>l.getBoundingClientRect().right<=innerWidth),
          accessible:lanes.some(l=>{const rows=l.querySelector('.lane-content');if(!rows||rows.scrollHeight<=rows.clientHeight)return false;rows.scrollTop=rows.scrollHeight;return rows.scrollTop>0&&l.querySelector('.lane-title').getBoundingClientRect().top>=0;})};
      });
      assert.deepEqual(stats,{screen:true,bottom:true,visible:true,accessible:true});
      assert.ok(await page.locator('#tasks-pane').evaluate(el=>el.getBoundingClientRect().width>=innerWidth-210));
    }
  }finally{await browser.close();}
});

test('Full HD shell and Kanban share the local font stack and keep six lanes in view',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1920,height:1080}});
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+03:00'));
    await page.route(/^https?:\/\//,r=>r.abort());
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    const app=page.frameLocator('#tasks-pane'), board=app.locator('.board');
    await board.waitFor();
    const font=el=>getComputedStyle(el).fontFamily;
    const sidebar=await page.locator('#task-sections .choice-name').first().evaluate(font);
    assert.match(sidebar,/^"?Segoe UI Variable Text"?,\s*"?Segoe UI"?,\s*"?Avenir Next"?/);
    assert.equal(await app.locator('.task-title').first().evaluate(font),sidebar);
    assert.equal(await app.locator('.task-title').first().evaluate(el=>getComputedStyle(el).fontWeight),'500');
    const shadow=el=>getComputedStyle(el).boxShadow;
    const card=app.locator('.lane .ticket').first();
    const lightShadow=await card.evaluate(shadow);
    assert.notEqual(lightShadow,'none');
    assert.notEqual(lightShadow,await app.locator('.lane').first().evaluate(shadow));
    assert.equal(await card.locator('.task-title').evaluate(shadow),'none');
    const quick=page.locator('#workspace-quick');
    const raised=await quick.evaluate(shadow);
    assert.notEqual(raised,'none');
    await card.hover();
    await card.evaluate((el,initial)=>new Promise((resolve,reject)=>{
      const until=performance.now()+1500;
      const check=()=>getComputedStyle(el).boxShadow!==initial&&getComputedStyle(el).translate!=='none'
        ?resolve():performance.now()>until?reject(Error('Card hover does not lift')):requestAnimationFrame(check);
      check();
    }),lightShadow);
    await quick.hover();await page.mouse.down();
    try{await page.waitForFunction(()=>Math.abs(parseFloat(getComputedStyle(document.querySelector('#workspace-quick')).translate.split(' ')[1])-1)<.1);}finally{await page.mouse.up();}
    await app.locator('#quick-dialog').waitFor();
    await page.keyboard.press('Escape');
    await app.locator('#quick-dialog').waitFor({state:'hidden'});
    await page.emulateMedia({reducedMotion:'reduce'});
    await quick.hover();
    assert.equal(await quick.evaluate(el=>getComputedStyle(el).translate),'none');
    assert.equal(await quick.evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
    await app.locator('html').evaluate(el=>el.dataset.theme='dark');
    assert.notEqual(await card.evaluate(shadow),lightShadow);
    await app.locator('html').evaluate(el=>el.dataset.theme='light');
    await app.locator('#board-done').click();await app.locator('#board-cancelled').click();
    for(const viewport of [{width:1920,height:1080},{width:1536,height:800}]){
      await page.setViewportSize(viewport);
      const fit=await board.evaluate(el=>{
        const lanes=[...el.children].map(node=>node.getBoundingClientRect());
        return {count:lanes.length,rows:new Set(lanes.map(r=>r.top)).size,fit:lanes.every(r=>r.right<=document.documentElement.clientWidth+1)&&el.scrollWidth<=el.clientWidth+1};
      });
      assert.deepEqual(fit,{count:6,rows:1,fit:true},JSON.stringify(viewport));
      assert.ok(await page.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    }
    for(const [view,surface] of [['timeline','.timeline-actual-stage'],['calendar','.calendar-month-cell:not(.calendar-today)'],['map','.stage-map'],['people','#surface .panel'],['statistics','.dashboard-report'],['editor','.form-block']]){
      await page.locator(`[data-task-view=${view}]`).click();
      if(view==='calendar')await app.locator('[data-calendar-scale=month]').click();
      const panel=app.locator(surface).first();
      await panel.waitFor();
      assert.notEqual(await panel.evaluate(shadow),'none',view);
    }
    await page.locator('[data-open-task-settings]').click();
    assert.notEqual(await app.locator('.task-settings-panel').evaluate(shadow),'none');
    await page.locator('#links-nav > summary').click();
    const allLinks=page.getByRole('button',{name:'Все ссылки',exact:true});
    await allLinks.waitFor();
    assert.equal(await allLinks.evaluate(font),sidebar);
  }finally{await browser.close();}
});

test('Returning to Kanban keeps the host and child within their own viewports',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:850}});
    const page=await context.newPage();
    await page.route(/^https?:\/\//,r=>r.abort());
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    const frame=page.locator('#tasks-pane'), app=page.frameLocator('#tasks-pane');
    await app.locator('.board').waitFor();
    await app.locator('#board-done').click();await app.locator('#board-cancelled').click();
    await page.locator('#knowledge-nav').click();
    await page.setViewportSize({width:1100,height:600});
    await page.locator('#tasks-nav > summary').click();
    await app.locator('.board').waitFor();
    // Simulate larger browser text inside the restored task frame.
    await app.locator('html').evaluate(el=>{el.style.fontSize='32px';});
    const host=await frame.evaluate(el=>({left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
    const child=await app.locator('.board').evaluate(el=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,board:el.clientWidth,boardScroll:el.scrollWidth,lanes:[...el.children].map(node=>node.getBoundingClientRect().right),overflow:[...el.querySelectorAll('.lane *')].filter(node=>node.getBoundingClientRect().right>node.closest('.lane').getBoundingClientRect().right+1).slice(0,12).map(node=>[node.tagName,node.getAttribute('class')])}));
    assert.equal(child.lanes.length,6);
    assert.ok(host.left>=0&&host.right<=host.width+1&&host.scroll<=host.width+1&&child.scroll<=child.width+1&&child.boardScroll<=child.board+1&&child.lanes.every(right=>right<=child.width+1),JSON.stringify({host,child}));
  }finally{await browser.close();}
});

test('Kanban fits every selected lane without horizontal scrolling',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:850}});
    page.setDefaultTimeout(7000);
    await page.route(/^https?:\/\//,r=>r.abort());
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    const app=page.frameLocator('#tasks-pane'), board=app.locator('.board');
    await board.waitFor();
    const toggle=id=>app.locator(`[data-board-lane="${id}"]`).click();
    async function check(width,count){
      const size=await board.evaluate(el=>{
        const box=el.getBoundingClientRect();
        return {visible:el.clientWidth, scroll:el.scrollWidth, doc:document.documentElement.scrollWidth, viewport:document.documentElement.clientWidth,
          lanes:[...el.children].map(n=>{const r=n.getBoundingClientRect();return {left:r.left-box.left,right:r.right-box.left,width:r.width,top:r.top};})};
      });
      assert.equal(size.lanes.length,count);
      assert.ok(size.scroll<=size.visible+1&&size.doc<=size.viewport+1&&size.lanes.every(n=>n.left>=-1&&n.right<=size.visible+1),JSON.stringify({width,count,...size}));
      if(width>=1024)assert.equal(new Set(size.lanes.map(n=>n.top)).size,1);
      return size.lanes[0].width;
    }
    for(const width of [1440,1024,768,390]){
      await page.setViewportSize({width,height:850});
      const before=await check(width,4);
      await toggle('done');await check(width,5);
      await toggle('cancelled');const after=await check(width,6);
      if(width>=1024)assert.ok(after<before);
      await toggle('done');await toggle('cancelled');
    }
    // Also check settled browser geometry with fractional zoom inside the frame.
    await page.setViewportSize({width:2056,height:1120});
    await app.locator('html').evaluate(el=>{el.style.zoom='0.75';});
    await toggle('done');await toggle('cancelled');
    await check(2056,6);
  }finally{await browser.close();}
});

test('Kanban fits from first open even if the workspace theme stylesheet is unavailable',async t=>{
  const source=fileURLToPath(new URL('../../workspace-v1/',import.meta.url));
  const site=await mkdtemp(join(tmpdir(),'kanban-first-open-'));
  t.after(()=>rm(site,{recursive:true,force:true}));
  await cp(source,site,{recursive:true,filter:path=>!/(?:^|[/\\])\.?navigator-data(?:[/\\]|$)/.test(path)&&!/(?:^|[/\\])(?:workspace\.css|(?:tasks-data|contacts-data|display-settings|notes-data|links)\.js)$/.test(path)});
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:900,height:800}});
    await page.route(/^https?:\/\//,r=>r.abort());
    await page.goto(pathToFileURL(join(site,'index.html')).href+'?mode=demo#demo');
    const app=page.frameLocator('#tasks-pane'), board=app.locator('.board');
    await board.waitFor({timeout:7000});
    async function check(count){
      const result=await board.evaluate(el=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,width:el.clientWidth,boardScroll:el.scrollWidth,right:el.getBoundingClientRect().right,lanes:[...el.children].map(n=>({stage:n.dataset.stage,right:n.getBoundingClientRect().right}))}));
      assert.equal(result.lanes.length,count);
      assert.ok(result.lanes.every(n=>n.right<=Math.min(result.right,result.viewport)+1),JSON.stringify(result));
    }
    await check(4);
    await app.locator('#board-done').click();
    await app.locator('#board-cancelled').click();
    await check(6);
    await page.setViewportSize({width:390,height:700});
    await check(6);
  }finally{await browser.close();}
});
