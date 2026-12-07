import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium,webkit} from 'playwright';

test('Display settings download to JS, remain flagged until installed, and start on a clean profile',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'relief-display-'));
 const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
 try{
  await cp(fileURLToPath(new URL('../../workspace-v1/',import.meta.url)),dir,{recursive:true});
  const url=pathToFileURL(join(dir,'index.html')).href;
  async function setup(){const ctx=await browser.newContext({viewport:{width:1280,height:720}});await ctx.route(/^https?:\/\//,r=>r.abort());const p=await ctx.newPage();p.setDefaultTimeout(4500);await p.goto(url);return p;}
  const page=await setup();
  async function preferences(p,name){await p.locator('#lock').click();await p.getByRole('button',{name,exact:true}).click();}
  const backup=p=>p.getByRole('button',{name:'Резервные копии',exact:true});
  const marker=p=>p.locator('#backup-update-display-settings');
  await preferences(page,'Видимые разделы');
  await page.locator('#pref-sections [data-id=docs]').click();
  await page.getByRole('button',{name:'Маркировка',exact:true}).click();
  await page.getByRole('checkbox',{name:'Иконки на кнопках'}).uncheck();
  await page.getByRole('checkbox',{name:'Коды на кнопках'}).uncheck();
  await page.keyboard.press('Escape');
  await backup(page).getByText('Есть изменения').waitFor();
  await backup(page).click();
  await marker(page).waitFor();
  const wait=page.waitForEvent('download');
  await page.getByRole('button',{name:'Скачать display-settings.js'}).click();
  const file=await wait;
  assert.equal(file.suggestedFilename(),'display-settings.js');
  await marker(page).waitFor();
  await page.reload();await backup(page).click();await marker(page).waitFor();
  await file.saveAs(join(dir,'data','display-settings.js'));
  const fresh=await setup();
  await preferences(fresh,'Маркировка');
  assert.equal(await fresh.getByRole('checkbox',{name:'Иконки на кнопках'}).isChecked(),false);
  assert.equal(await fresh.getByRole('checkbox',{name:'Коды на кнопках'}).isChecked(),false);
  await fresh.getByRole('button',{name:'Видимые разделы',exact:true}).click();
  assert.equal(await fresh.locator('#pref-sections [data-id=docs]').getAttribute('aria-pressed'),'true');
  await fresh.keyboard.press('Escape');await backup(fresh).click();
  assert.equal(await marker(fresh).isVisible(),false);
  await page.reload();await backup(page).click();assert.equal(await marker(page).isVisible(),false);
 }finally{await browser.close();await rm(dir,{recursive:true,force:true});}
});
