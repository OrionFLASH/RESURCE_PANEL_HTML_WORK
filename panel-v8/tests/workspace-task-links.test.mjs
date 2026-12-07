import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import M from '../../workspace-v1/tasks/model.js';

test('Task and stage links are validated when loading snapshots',()=>{
  const good={label:'Jazz',url:'https://example.org/jazz'};
  const stage={id:'main',title:'Этап',status:'ready',sessions:[],links:[good]};
  const task=M.task({title:'Встреча',links:[good],workStages:[stage]});
  const save=t=>M.decode(M.encode({version:1,sample:false,contacts:[],tasks:[t]}));
  assert.deepEqual(save(task).tasks[0].workStages[0].links,[good]);
  const installed=M.decode(M.encode({version:1,sample:false,contacts:[],tasks:[task]},true));
  assert.deepEqual(installed.tasks[0].links,[good]);
  assert.deepEqual(installed.tasks[0].workStages[0].links,[good]);
  for(const url of ['javascript:alert(1)','data:text/html,x','file:///tmp/x','/relative','https://user:pass@example.org']) {
    const links=[{label:'',url}];
    assert.throws(()=>save({...task,links}));
    assert.throws(()=>save({...task,workStages:[{...stage,links}]}));
  }
});

test('Multiple task and stage links survive edits and open in a new tab',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage();page.setDefaultTimeout(4000);
    await page.context().route(/^https?:/,route=>route.fulfill({body:'Local test destination'}));
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    const app=page.frameLocator('#tasks-pane');
    const add=async(root,url,label='')=>{
      await root.getByRole('button',{name:'Добавить ссылку',exact:true}).click();
      const row=root.locator('[data-link-row]').last();
      await row.getByLabel('Адрес ссылки').fill(url);
      if(label)await row.getByLabel('Название ссылки').fill(label);
    };
    await app.locator('[data-add-stage=inbox]').click();
    const form=app.locator('#task-form');
    await form.getByLabel('Название',{exact:true}).fill('Встреча со ссылками');
    const taskLinks=form.locator('[data-link-editor]');
    await add(taskLinks,'https://example.org/jazz','Jazz');
    await add(taskLinks,'https://example.org/agenda');
    await add(taskLinks,'https://example.org/materials');
    await form.getByRole('button',{name:'Добавить этап',exact:true}).click();
    const editStage=app.locator('#work-stage-form');
    await editStage.getByLabel('Название этапа').fill('Подготовка');
    await add(editStage,'https://example.org/setup');
    await editStage.getByRole('button',{name:'Добавить этап',exact:true}).click();
    await form.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
    const card=app.locator('.board').getByRole('button',{name:'Встреча со ссылками',exact:true});
    await card.click();
    const preview=app.getByRole('dialog',{name:'Просмотр задачи'});
    for(const label of ['Jazz','ссылка_1','ссылка_2','ссылка']) {
      const link=preview.getByRole('link',{name:label,exact:true});
      assert.equal(await link.getAttribute('target'),'_blank');
      assert.match(await link.getAttribute('rel'),/noopener/);
    }
    const [tab]=await Promise.all([page.waitForEvent('popup'),preview.getByRole('link',{name:'Jazz',exact:true}).click()]);
    await tab.waitForURL('https://example.org/jazz');await tab.close();
    await preview.getByRole('button',{name:'Настроить этап: Подготовка'}).click();
    await editStage.getByLabel('Название ссылки').fill('Инструкция');
    await editStage.getByRole('button',{name:'Сохранить этап',exact:true}).click();
    await preview.getByRole('link',{name:'Инструкция',exact:true}).waitFor();
    await preview.getByRole('button',{name:'Редактировать задачу'}).click();
    await taskLinks.locator('[data-link-row]').last().getByRole('button',{name:'Удалить ссылку'}).click();
    await form.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
    await card.click();
    await preview.getByRole('link',{name:'Jazz',exact:true}).waitFor();
    assert.equal(await preview.getByRole('link',{name:'ссылка',exact:true}).count(),1);
    assert.equal(await preview.getByRole('link',{name:'ссылка_2',exact:true}).count(),0);
  } finally {await browser.close();}
});