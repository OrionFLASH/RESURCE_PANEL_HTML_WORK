import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';

const entry=new URL('../../workspace-v1/index.html',import.meta.url);
const shadow=button=>button.evaluate(el=>getComputedStyle(el).boxShadow);
const raised=async(button,label)=>{
  await button.waitFor();
  assert.match(await shadow(button),/inset/,label);
};

test('Relief covers notes, task actions and settings without raising task titles or disabled buttons',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch(process.env.PLAYWRIGHT_BROWSERS_PATH?{}:{channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:950},reducedMotion:'reduce'});
    await page.route(/^https?:\/\//,route=>route.abort());
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(entry.href+'?mode=demo#demo-notes',{waitUntil:'domcontentloaded'});
    const sections=page.locator('#section-rail #knowledge-types');
    assert.deepEqual(await sections.locator('.choice-name').allTextContents(),['Заметки','Инструкции','Известные баги','Ссылки']);
    for(const width of [1440, 460, 320]) {
      await page.setViewportSize({width,height:950});
      const layout=await page.locator('#knowledge-nav').evaluate(nav=>{
        const [heading,list]=nav.children;
        const h=heading.getBoundingClientRect(), l=list.getBoundingClientRect();
        const task=nav.ownerDocument.querySelector('#tasks-nav > summary').getBoundingClientRect();
        return {stacked:l.top>=h.bottom, aligned:Math.abs(task.left-h.left)<1&&Math.abs(task.width-h.width)<1,
          sharedRows:[...list.children].every(row=>row.matches('.choice')&&row.querySelector('.choice-name')&&row.querySelector('.choice-icon svg'))};
      });
      assert.deepEqual(layout,{stacked:true,aligned:true,sharedRows:true});
      const tools=await page.locator('.knowledge-filters').evaluate(bar=>{
        const button=bar.querySelector('[data-knowledge=new]'),search=bar.querySelector('#knowledge-search');
        if(!button||!search)return false;
        const b=button.getBoundingClientRect(),s=search.getBoundingClientRect();
        return button.parentElement.firstElementChild===button && button.nextElementSibling===search && b.right<=s.left && Math.abs((b.top+b.bottom)-(s.top+s.bottom))<2 && s.right<=bar.getBoundingClientRect().right+1;
      });
      assert.equal(tools,true,`Create button comes before search on the same row at ${width}px`);
    }
    await page.setViewportSize({width:1440,height:950});
    await sections.getByRole('button',{name:/Инструкции/}).click();
    await page.waitForURL(url=>url.hash==='#notes/kind/guide',{timeout:5000});
    assert.equal(await sections.getByRole('button',{name:/Инструкции/}).getAttribute('aria-pressed'),'true');
    await page.reload();
    await sections.getByRole('button',{name:/Инструкции/,pressed:true}).waitFor();
    assert.equal(await page.locator('#knowledge-list [data-note]').count(),1);
    await page.locator('#knowledge-pane [data-knowledge=new]').click();
    const note=page.locator('#knowledge-editor');
    const cancel=note.getByRole('button',{name:'Отмена',exact:true});
    const close=note.getByRole('button',{name:'Закрыть редактор'});
    for(const [button,label] of [[cancel,'Cancel'],[close,'Close'],[note.locator('.knowledge-primary'),'Save'],[note.getByRole('button',{name:'Удалить ссылку 1'}),'Remove link']])await raised(button,label);
    await page.locator('h2#knowledge-editor-title').hover();
    const normal=await shadow(cancel);
    await cancel.hover();
    assert.notEqual(await shadow(cancel),normal);
    assert.equal(await cancel.evaluate(el=>getComputedStyle(el).translate),'none');
    await page.mouse.down();
    const pressed=await shadow(cancel);
    assert.notEqual(pressed,normal);
    await note.locator('header h2').hover();await page.mouse.up();
    await note.locator('[data-add-entry=steps]').click();
    assert.equal(await shadow(note.locator('[data-entry-action=up]:disabled').first()),'none');
    await page.locator('html').evaluate(el=>el.dataset.theme='dark');
    await raised(close,'Dark theme close');
    if(process.env.TASK_QA_DIR)await page.screenshot({path:process.env.TASK_QA_DIR+'/note-editor-dark.png'});
    await close.click();await note.waitFor({state:'hidden'});
    await page.locator('#tasks-nav > summary').click();
    const app=page.frameLocator('#tasks-pane');
    const title=app.locator('.lane .task-title').first();
    assert.equal(await shadow(title),'none');
    await title.click();
    await raised(app.locator('.selection-actions [data-selection-action=view]'),'Selected task preview');
    await raised(app.locator('.selection-actions [data-selection-action=edit]'),'Selected task edit');
    await raised(app.locator('.selection-actions [data-selection-action=delete]'),'Selected task delete');
    await app.getByRole('button',{name:'Создать задачу во входящих'}).click();
    await raised(app.locator('[data-directory=type]'),'Task type add');
    await raised(app.locator('[data-add-team]'),'Add team member');
    await page.locator('[data-open-task-settings]').click();
    await raised(app.locator('[data-settings-section=people]'),'Settings tab');
    await raised(app.locator('[data-contact-edit]').first(),'Contact edit');
    await app.locator('[data-contact-edit]').first().click();
    await raised(app.locator('#utility [data-action=close-utility]'),'Close contact dialog');
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
