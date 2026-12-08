import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cp,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium,webkit} from 'playwright';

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
