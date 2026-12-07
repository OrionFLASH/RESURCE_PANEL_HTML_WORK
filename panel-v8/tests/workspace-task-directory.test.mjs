import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium,webkit} from 'playwright';

test('Projects and custom task types can exist without tasks and transfer via tasks-data.js',async()=>{
  const temp=await mkdtemp(join(process.env.TMPDIR,'relief-directories-'));
  let browser;
  try{
    await cp(fileURLToPath(new URL('../../workspace-v1/',import.meta.url)),temp,{recursive:true});
    browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
    const entry=pathToFileURL(join(temp,'index.html')).href;
    async function editor(){
      const page=await browser.newPage();page.setDefaultTimeout(5000);await page.goto(entry+'#tasks');
      await page.getByRole('button',{name:'Создание и редактирование задач',exact:true}).click();
      return {page,app:page.frameLocator('#tasks-pane')};
    }
    let {page,app}=await editor();
    const type=()=>app.locator('#task-form select[name=type]');
    const dialog=()=>app.getByRole('dialog',{name:'Справочник задач',exact:true});
    await type().waitFor();
    assert.equal(await type().locator('option').filter({hasText:'Инцидент'}).count(),1);
    assert.equal(await type().locator('option[value=meeting]').textContent(),'Встреча');
    for(const label of ['Обновление турнирв','Настройка турниров']) {
      await type().selectOption({label});
      assert.equal(await type().locator('option:checked').textContent(),label);
    }
    const add=async (button,name)=>{
      await app.getByRole('button',{name:button,exact:true}).click();
      await dialog().getByLabel('Название',{exact:true}).fill(name);
      await dialog().getByRole('button',{name:'Сохранить в справочник',exact:true}).click();
    };
    await add('Добавить тип','Сверка показателей');
    const typeId=await type().inputValue();
    assert.ok(typeId);
    await add('Добавить проект','Ёлка — пилот');
    assert.equal(await app.getByRole('combobox',{name:'Проект',exact:true}).inputValue(),'Ёлка — пилот');
    page.on('dialog',d=>d.accept());
    await app.getByRole('button',{name:'Назад без сохранения',exact:true}).click();
    await page.locator('#backup-nav').click();
    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Скачать tasks-data.js',exact:true}).click()]);
    const text=await readFile(await download.path(),'utf8');
    assert.match(text,/Сверка показателей/);
    assert.match(text,/Ёлка — пилот/);
    assert.match(text,/"tasks": \[\]/);
    await writeFile(join(temp,'data','tasks-data.js'),text);
    await page.context().close();
    ({page,app}=await editor());
    await type().selectOption({label:'Сверка показателей'});
    assert.equal(await type().inputValue(),typeId);
    const project=app.getByRole('combobox',{name:'Проект',exact:true});
    await project.fill('елка');
    await app.getByRole('option',{name:'Ёлка — пилот',exact:true}).click();
    assert.equal(await project.inputValue(),'Ёлка — пилот');
    await app.getByLabel('Название',{exact:true}).fill('Проверить открытие');
    await app.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
    await app.getByRole('button',{name:'Проверить открытие',exact:true}).waitFor();
  }finally{await browser?.close();await rm(temp,{recursive:true,force:true});}
});
