import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';

test('Backup fits a desktop screen with help and import review separate',async()=>{
 const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  await page.route(/^https?:\/\//,route=>route.abort());
  await page.goto(new URL('../../workspace-v1/index.html#backup',import.meta.url).href);
  const pane=page.locator('#backup-pane');
  await pane.waitFor();
  async function fits(){
   assert.ok(await pane.evaluate(el=>el.scrollHeight<=el.clientHeight+1),'Backup should not need a vertical scroll');
   for(const selector of ['#backup-reread','[data-js=tasks]','#backup-links-download','[data-js=display-settings]','[data-copy=all]','[data-copy=contacts]','#backup-file-all','#backup-file-tasks','#backup-file-notes','#backup-file-contacts']){
    const box=await pane.locator(selector).boundingBox();
    assert.ok(box && box.y>=0 && box.y+box.height<=page.viewportSize().height,`${selector} fits in the viewport`);
   }
  }
  await fits();
  await page.setViewportSize({width:1920,height:1080});
  await fits();
  await pane.getByRole('button',{name:'Как пользоваться'}).click();
  const help=page.getByRole('dialog',{name:'Как пользоваться резервными копиями'});
  await help.getByText(/Не храните рабочие копии в Git/).waitFor();
  await page.keyboard.press('Escape');
  await help.waitFor({state:'hidden'});
  await page.setViewportSize({width:390,height:740});
  assert.ok(await pane.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(process.env.BACKUP_SCREENSHOT){
   await page.setViewportSize({width:1280,height:720});
   await page.screenshot({path:process.env.BACKUP_SCREENSHOT});
  }
 }finally{await browser.close();}
});
