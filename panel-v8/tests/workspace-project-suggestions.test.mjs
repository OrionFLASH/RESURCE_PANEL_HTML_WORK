import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';

test('The task editor suggests existing projects by a partial name and accepts new projects',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(3500);
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo-editor',import.meta.url).href);
    const app=page.frameLocator('#tasks-pane');
    const project=app.getByRole('combobox',{name:'Проект',exact:true});
    const list=app.getByRole('listbox',{name:'Проекты из справочника и задач'});
    await project.fill('ЧЕТНО');
    const option=list.getByRole('option',{name:'Отчётность',exact:true});
    await option.waitFor();
    assert.equal(await option.count(),1);
    await project.press('ArrowDown');
    await project.press('Enter');
    assert.equal(await project.inputValue(),'Отчётность');
    await list.waitFor({state:'hidden'});
    await project.fill('отчёт');
    await option.click();
    assert.equal(await project.inputValue(),'Отчётность');
    await project.fill('Тестовый проект автоподстановки');
    assert.equal(await list.isVisible(),false);
    await app.getByLabel('Название',{exact:true}).fill('Проверка подсказок проекта');
    await app.getByRole('button',{name:'Сохранить и вернуться'}).click();
    await app.locator('#editor').waitFor({state:'hidden'});
    await page.locator('[data-task-view=editor]').click();
    await project.fill('автоподст');
    await list.getByRole('option',{name:'Тестовый проект автоподстановки'}).waitFor();
    await project.press('Escape');
    await list.waitFor({state:'hidden'});
    assert.equal(await project.inputValue(),'автоподст');
  }finally{await browser.close();}
});
