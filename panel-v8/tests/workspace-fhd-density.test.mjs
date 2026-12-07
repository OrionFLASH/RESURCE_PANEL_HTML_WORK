import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {chromium,webkit} from 'playwright';

const entry=new URL('../../workspace-v1/index.html',import.meta.url);

test('FHD uses lighter type and tighter controls without scaling the workspace',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1920,height:1080}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route(/^https?:\/\//,route=>route.abort());
    const metrics=loc=>loc.evaluate(el=>{const css=getComputedStyle(el);return {weight:Number(css.fontWeight),height:el.getBoundingClientRect().height,padding:parseFloat(css.paddingTop)};});
    const capture=name=>process.env.TASK_QA_DIR&&page.screenshot({path:join(process.env.TASK_QA_DIR,`fhd-${name}.png`),animations:'disabled'});
    await page.goto(entry.href);
    await page.locator('#link-sections [data-id=""]').click();
    const link=page.locator('#board-grid .resource .item-name').first();
    assert.ok((await metrics(link)).weight<=500,'Catalog links should not be semibold');
    assert.equal(await page.locator('#board-grid [data-catalog-link]').count(),await page.evaluate(()=>RP_LINKS.links.filter(link=>!RP.ui.off.includes(link.section)).length));
    await capture('catalog');
    await page.goto(entry.href+'?mode=demo#demo');
    const app=page.frameLocator('#tasks-pane');
    const title=app.locator('.lane .task-title').first();
    await title.waitFor();
    assert.ok((await metrics(title)).weight<=550,'Kanban titles should be medium weight');
    assert.ok((await metrics(app.locator('.lane .ticket').first())).padding<=8);
    await capture('kanban');
    await page.locator('[data-task-view=editor]').click();
    const input=app.locator('#task-form input[name=title]');
    await input.waitFor();
    assert.ok((await metrics(input)).height<=32,'Editor controls should be compact');
    const fieldRow=app.locator('#editor-basics .fields');
    const fields=await fieldRow.locator('select, input').evaluateAll(nodes=>nodes.map(node=>({name:node.name,height:node.offsetHeight,top:node.getBoundingClientRect().top})));
    assert.ok(fields.every(field=>field.height<=29&&Math.abs(field.top-fields[0].top)<=1),JSON.stringify(fields));
    for(const [key,label] of [['type','Добавить тип'],['project','Добавить проект']]){
      const add=fieldRow.getByRole('button',{name:label,exact:true});
      assert.ok((await metrics(add)).height<=24);
      assert.ok(await add.evaluate((el,key)=>{const control=el.closest('.directory-field').querySelector(`[name=${key}]`);return el.getBoundingClientRect().bottom<=control.getBoundingClientRect().top;},key));
    }
    assert.ok((await metrics(app.locator('#editor-body>.form-block').first())).padding<=9);
    await capture('editor');
    await page.locator('[data-task-view=calendar]').click();
    await app.locator('#calendar-nav').waitFor();
    assert.ok((await metrics(app.locator('#calendar-nav button:visible').first())).height<=30);
    await page.locator('[data-task-view=statistics]').click();
    await app.locator('.dashboard-report').first().waitFor();
    await page.locator('#knowledge-nav').click();
    await page.locator('#knowledge-reader h3').waitFor();
    await page.locator('#backup-nav').click();
    await page.locator('#backup-pane').waitFor();
    assert.ok((await metrics(page.locator('#backup-pane [data-js=tasks]'))).height<=30);
    assert.equal(await page.locator('body').evaluate(el=>getComputedStyle(el).transform),'none');
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.locator('#backup-pane').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
