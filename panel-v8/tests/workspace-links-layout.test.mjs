import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';

test('All sections shows every visible group and fits their links on one desktop screen',async()=>{
 const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 try {
  const page=await browser.newPage({viewport:{width:1280,height:720}});page.setDefaultTimeout(4000);
  await page.goto(new URL('../../workspace-v1/index.html',import.meta.url).href);
  await page.locator('#link-sections [data-id=""]').click();
  const board=page.locator('#board-grid');
  const expected=await page.evaluate(()=>RP_LINKS.links.map(l=>l.id).sort());
  assert.deepEqual(await board.locator('[data-catalog-link]').evaluateAll(els=>els.map(e=>e.dataset.catalogLink).sort()),expected);
  await board.getByRole('heading',{name:/Коммуникации/}).waitFor();
  assert.equal(await page.locator('#catalog').getAttribute('data-pages'),'1');
  assert.ok(await board.evaluate(el=>el.scrollHeight<=el.parentElement.clientHeight+1),'All cards should fit at 1280×720');
  await page.evaluate(()=>RP.store.set('rp_groups',['comms']));
  await page.reload();
  await page.locator('#link-sections [data-id=""]').click();
  assert.equal(await board.locator('[data-section=comms]').count(),0,'Hidden sections are not included in All sections');
  await page.locator('#views [data-id=all]').click();
  assert.equal(await board.locator('[data-catalog-link]').count(),expected.length);
  await page.setViewportSize({width:390,height:750});
  assert.equal(await board.locator('[data-catalog-link]').count(),expected.length);
 }finally{await browser.close();}
});
