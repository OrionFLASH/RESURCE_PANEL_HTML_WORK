import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium,webkit} from 'playwright';

test('A new meeting and its icon survive reload and installation in data/links.js',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'relief-links-'));
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try {
    await cp(fileURLToPath(new URL('../../workspace-v1/',import.meta.url)),dir,{recursive:true});
    const url=pathToFileURL(join(dir,'index.html')).href;
    const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(3500);
    await page.goto(url);
    await page.evaluate(()=>RP.admin.open());
    await page.locator('#drawer [data-topic=links]').click();
    await page.locator('#aAdd').click();
    // The editor paginates visually; exercise its real form handlers on all pages.
    await page.locator('#eForm').evaluate(form=>{
      for(const [selector,value] of [['#eTitle','Проверочная встреча'],['#eUrl','https://example.com/meeting']]) {
        const input=form.querySelector(selector);input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
      }
      const section=form.querySelector('#eSec');
      section.value='comms';section.dispatchEvent(new Event('change',{bubbles:true}));
      for(const selector of ['#eMeet','#eNoCheck'])form.querySelector(selector).click();
      form.querySelector('#eIcon [data-icon=star]').click();
    });
    assert.equal(await page.locator('#eIconL [data-current-link-icon]').getAttribute('data-current-link-icon'),'star');
    await page.locator('#eForm').evaluate(form=>form.requestSubmit());
    const row=page.getByRole('button',{name:'Изменить «Проверочная встреча»'});
    assert.equal(await row.locator('[data-link-icon]').getAttribute('data-link-icon'),'star');
    await page.locator('#drawer .x').click();
    await page.getByRole('button',{name:'Резервные копии',exact:true}).click();
    await page.locator('#backup-links-state').getByText(/Есть правки/).waitFor();
    await page.locator('[data-file-update=links]').waitFor();
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#backup-links-download').click()]);
    assert.equal(download.suggestedFilename(),'links.js');
    assert.match(await page.locator('#backup-links-state').textContent(),/Есть правки/);
    assert.equal(await page.locator('[data-file-update=links]').isVisible(),true);
    await page.reload();
    const findMeeting=async p=>{
      await p.locator('#quick-meetings .quick-view[data-id=meetings]').click();
      await p.locator('#board [data-catalog-link]').filter({hasText:'Проверочная встреча'}).waitFor();
    };
    await findMeeting(page);
    await download.saveAs(join(dir,'data','links.js'));
    const fresh=await browser.newPage({viewport:{width:1440,height:1000}});fresh.setDefaultTimeout(3500);
    await fresh.goto(url);
    await findMeeting(fresh);
    await fresh.getByRole('button',{name:'Резервные копии',exact:true}).click();
    await fresh.locator('#backup-links-state').getByText(/совпадает с файлом/).waitFor();
    assert.equal(await fresh.locator('[data-file-update=links]').isVisible(),false);
  }finally{await browser.close();await rm(dir,{recursive:true,force:true});}
});
