import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';

const entry=new URL('../../workspace-v1/index.html',import.meta.url);
test('Link checks start when the work catalog opens, once per load, without probing demo or offline pages',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(4500);
    let probes=0;
    await page.route(/^https?:\/\//,route=>{
      if(new URL(route.request().url()).searchParams.has('_rp'))probes++;
      return route.fulfill({status:200,body:'Test only'});
    });
    const checkFinished=async()=>{
      await page.waitForFunction(()=>RP.ui.data.links.some(link=>RP.ui.st[link.id]==='up')&&!document.querySelector('#refresh').hasAttribute('aria-busy'));
    };
    await page.goto(entry.href+'#tasks');
    await page.frameLocator('#tasks-pane').locator('.board').waitFor();
    assert.equal(probes,0,'Do not probe while the startup catalog is hidden');
    await page.locator('#links-nav > summary').click();
    await checkFinished();
    const first=probes;
    assert.ok(first>0);
    await page.getByRole('button',{name:'Канбан',exact:true}).click();
    await page.locator('#links-nav > summary').click();
    await page.locator('#board-grid [data-catalog-link]').first().waitFor();
    assert.equal(probes,first,'Switching panes does not restart the batch');
    await page.goto(entry.href+'?mode=work');
    await checkFinished();
    assert.ok(probes>first,'Direct opening starts its own batch');
    const work=probes;
    for(const route of ['?mode=demo#demo','#demo-timeline']){
      await page.goto(entry.href+route);
      await page.locator('#links-nav > summary').click();
      await page.locator('#board-grid [data-catalog-link]').first().waitFor();
      assert.equal(probes,work,'Demo must not probe network addresses');
    }
    await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
    await page.goto(entry.href+'?offline-test=1');
    await page.locator('#board-grid [data-catalog-link]').first().waitFor();
    assert.equal(probes,work,'Offline catalog loads without network traffic');
  }finally{await browser.close();}
});
