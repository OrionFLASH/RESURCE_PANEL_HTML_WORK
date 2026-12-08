import assert from 'node:assert/strict';
import {test} from 'node:test';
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
