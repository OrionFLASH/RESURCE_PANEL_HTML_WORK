import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';

test('Link icons default to visible and can be toggled independently of contour codes',async()=>{
 const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  await page.route(/^https?:\/\//,route=>route.abort());
  await page.goto(new URL('../../workspace-v1/index.html',import.meta.url).href);
  await page.locator('#link-sections [data-id=""]').click();
  const coded=page.locator('#board-grid .resource:has(.contour-code)').first();
  const icon=coded.locator('.item-icon'), code=coded.locator('.contour-code').first();
  await code.waitFor();
  assert.ok(await icon.isVisible(),'Codes must not hide an icon in the dense catalog');
  async function settings(){
   await page.locator('#lock').click();
   await page.getByRole('button',{name:'Маркировка',exact:true}).click();
  }
  await settings();
  const icons=page.getByRole('checkbox',{name:'Иконки на кнопках'});
  const codes=page.getByRole('checkbox',{name:'Коды на кнопках'});
  assert.equal(await icons.isChecked(),true);
  assert.equal(await codes.isChecked(),true);
  await icons.uncheck();
  assert.ok(!(await icon.isVisible())&&await code.isVisible());
  await page.reload();
  await page.locator('#link-sections [data-id=""]').click();
  assert.equal(await icon.isVisible(),false);
  await settings();
  await codes.uncheck();
  assert.ok(!(await icon.isVisible())&&!(await code.isVisible()));
  await icons.check();
  assert.ok(await icon.isVisible()&&!(await code.isVisible()));
  await codes.check();
  await page.setViewportSize({width:390,height:740});
  assert.ok(await icon.isVisible()&&await code.isVisible());
 }finally{await browser.close();}
});
