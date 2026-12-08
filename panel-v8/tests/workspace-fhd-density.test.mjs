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

test('The task team stays next to the context and assignment fields align on desktop and phone',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:950}});
    await page.route(/^https?:\/\//,route=>route.abort());
    await page.goto(entry.href+'?mode=demo#demo-editor');
    const app=page.frameLocator('#tasks-pane');
    const form=app.locator('#editor-body');
    await form.getByRole('button',{name:'Добавить участника'}).click();
    await form.getByLabel('Участник',{exact:true}).selectOption('p1');
    const layout=()=>form.evaluate(el=>{
      const box=selector=>{const {top,bottom,left,right,width,height}=el.querySelector(selector).getBoundingClientRect();return {top,bottom,left,right,width,height};};
      return {context:box('#editor-context'),team:box('#editor-team'),responsibilities:box('.assignment-block')};
    });
    const start=await layout();
    const group=form.locator('[data-assignment-kind=sent]');
    for(const person of ['p2','p3','p4']){
      await group.getByRole('button',{name:'Добавить строку'}).click();
      const row=group.locator('.assignment-editor').last();
      await row.getByLabel('Ответственный',{exact:true}).selectOption(person);
      await row.getByLabel('Что нужно сделать',{exact:true}).fill('Сверить данные перед публикацией');
    }
    const after=await layout();
    assert.ok(after.responsibilities.height>start.responsibilities.height);
    assert.ok(Math.abs(after.context.top-after.responsibilities.top)<=1);
    assert.ok(after.team.top-after.context.bottom<=12 && after.team.top>=after.context.bottom);
    assert.ok(Math.abs((after.team.top-after.context.top)-(start.team.top-start.context.top))<=1);
    const row=group.locator('.assignment-editor').first();
    for(const width of [1440,1280,390]){
      await page.setViewportSize({width,height:900});
      const fields=await row.evaluate(el=>{
        const rect=selector=>{const {top,left,right,width,height}=el.querySelector(selector).getBoundingClientRect();return {top,left,right,width,height};};
        return {due:rect('[data-assignment-field=due]'),status:rect('[data-assignment-field=status]'),
          mail:rect('[data-assignment-mail]'),button:rect('[data-person-create]'),scrollWidth:el.scrollWidth,clientWidth:el.clientWidth};
      });
      assert.ok(Math.abs(fields.due.top-fields.status.top)<=1 && fields.due.right<=fields.status.left,JSON.stringify({width,fields}));
      assert.ok(Math.abs(fields.due.height-fields.status.height)<=1,JSON.stringify({width,fields}));
      assert.ok(fields.mail.width>=24&&fields.mail.width<=44&&fields.button.width<=44,JSON.stringify({width,fields}));
      assert.ok(fields.scrollWidth<=fields.clientWidth+1,JSON.stringify({width,fields}));
    }
    await row.getByRole('button',{name:'Письмо по поручению'}).click();
    await app.getByRole('dialog',{name:'Черновик письма'}).waitFor();
    await app.getByRole('button',{name:'Закрыть данные'}).click();
    await row.getByRole('button',{name:'Убрать строку'}).click();
    assert.equal(await group.locator('.assignment-editor').count(),2);
  }finally{await browser.close();}
});
