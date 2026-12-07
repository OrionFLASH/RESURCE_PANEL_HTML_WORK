import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';

test('The address book supports adding, editing and deleting employees from the list',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:950}});
    page.setDefaultTimeout(3200);
    let confirmation, acceptDeletion=false;
    page.on('dialog',async dialog=>{
      confirmation=dialog.message();
      if(acceptDeletion)await dialog.accept();else await dialog.dismiss();
    });
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href);
    await page.getByRole('button',{name:'Люди и поручения'}).click();
    const app=page.frameLocator('#tasks-pane');
    const add=app.getByRole('button',{name:'Добавить сотрудника',exact:true});
    await add.click();
    const form=app.locator('#contact-form');
    assert.equal(await form.locator('[name=firstName]').inputValue(),'');
    await form.locator('[name=firstName]').fill('Тестовый сотрудник');
    await form.getByRole('button',{name:'Сохранить контакт'}).click();
    const edit=app.locator('#surface').getByRole('button',{name:'Изменить: Тестовый сотрудник'});
    const remove=app.locator('#surface').getByRole('button',{name:'Удалить: Тестовый сотрудник'});
    await edit.click();
    assert.equal(await form.locator('[name=firstName]').inputValue(),'Тестовый сотрудник');
    await form.locator('[name=firstName]').fill('Новый сотрудник');
    await form.getByRole('button',{name:'Сохранить контакт'}).click();
    await remove.waitFor({state:'hidden'});
    const renamed=app.locator('#surface').getByRole('button',{name:'Удалить: Новый сотрудник'});
    await renamed.click();
    assert.equal(await renamed.count(),1);
    acceptDeletion=true;
    await renamed.click();
    await renamed.waitFor({state:'hidden'});
    assert.match(confirmation,/Новый сотрудник/);
    const linked=app.locator('#surface [data-contact-delete=p1]');
    await linked.click();
    await app.locator('#notice').filter({hasText:'используется в задачах'}).waitFor();
    assert.equal(await linked.count(),1);
  }finally{await browser.close();}
});
