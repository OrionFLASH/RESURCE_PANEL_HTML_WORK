import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cp,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {chromium,webkit} from 'playwright';

const source=fileURLToPath(new URL('../../workspace-v1/',import.meta.url));
test('Navigator persists work, reports outage and exports pending edits without a server', {timeout:60000}, async t=>{
  const root=await mkdtemp(join(tmpdir(),'navigator-ui-'));
  const processes=[];
  t.after(async()=>{for(const {child,closed} of processes){if(child.exitCode===null&&child.signalCode===null)child.kill();await closed;}await rm(root,{recursive:true,force:true});});
  await cp(source,root,{recursive:true,filter:input=>!/(?:^|[/\\])(?:\.navigator-data|_node-probe-[^/\\]*|node-probe\.cjs)(?:$|[/\\])/.test(input)&&!/[\\/]data[\\/](?:tasks-data|contacts-data|notes-data|display-settings|links)\.js$/.test(input)});
  for(const [name,global] of [['tasks-data','RELIEF_TASKS_FILE'],['contacts-data','RELIEF_CONTACTS_FILE'],['notes-data','RELIEF_NOTES_FILE'],['display-settings','RELIEF_DISPLAY_SETTINGS']]){
    await writeFile(join(root,'data',name+'.js'),`window.${global} = null;\n`);
  }
  await writeFile(join(root,'data/links.js'),'window.RP_LINKS = { sections: [{id:"fixture",name:"Fixture"}], links: [{id:"example",section:"fixture",title:"Fixture Link",url:"https://example.invalid/"}] };\n');
  async function start(port='0'){
    const child=spawn(process.execPath,[join(root,'server.cjs'),port],{stdio:['ignore','pipe','pipe']});
    const closed=once(child,'close');processes.push({child,closed});
    const output=createInterface({input:child.stdout});
    const origin=await Promise.race([once(output,'line').then(([line])=>line.match(/^OPEN (http:\/\/127\.0\.0\.1:\d+)\/$/)?.[1]),closed.then(()=>{throw Error('Server exited before OPEN');})]);
    assert.ok(origin);return {child,closed,origin};
  }
  const first=await start();
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage({acceptDownloads:true});
  await page.route(/^https?:\/\//,r=>new URL(r.request().url()).origin===first.origin?r.continue():r.abort());
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(first.origin+'?qa=server');
  const indicator=page.locator('#navigator-server-toggle');
  await indicator.filter({hasText:'Сервер работает'}).waitFor();
  const dialog=page.locator('#navigator-server-dialog');
  const migrated=await page.evaluate(()=>NavigatorStore.migrate());
  assert.equal(migrated.applied,true);
  await page.reload();
  await page.waitForFunction(()=>NavigatorStore.state?.data.links?.links.some(link=>link.id==='example'));
  await indicator.click();
  assert.equal(await dialog.getByRole('button',{name:'Перенести из рабочих JS',exact:true}).count(),0);
  await dialog.getByRole('button',{name:'Создать резервную копию',exact:true}).click();
  await dialog.getByText('Снимок создан.',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.locator('#tasks-nav summary').click();
  const task=page.frameLocator('#tasks-pane');
  const add=async title=>{
    await page.getByRole('button',{name:'Быстрая задача',exact:true}).click();
    await task.getByLabel('Что нужно сделать?').fill(title);
    await task.getByRole('button',{name:'Добавить во входящие',exact:true}).click();
  };
  await add('Server smoke task');
  await page.waitForFunction(()=>NavigatorStore.state?.data.tasks?.tasks.some(t=>t.title==='Server smoke task'));
  const taskButton=task.getByRole('button',{name:'Server smoke task',exact:true});
  await taskButton.dblclick();
  await task.locator('#add-files').setInputFiles({name:'sample.txt',mimeType:'text/plain',buffer:Buffer.from('Attachment bytes')});
  await task.getByText('sample.txt',{exact:true}).waitFor();
  await task.getByRole('button',{name:'Сохранить и вернуться',exact:true}).click();
  await page.waitForFunction(()=>NavigatorStore.state?.data.tasks?.tasks.find(t=>t.title==='Server smoke task')?.files.length===1);
  const state=JSON.parse(await readFile(join(root,'.navigator-data/state.json'),'utf8'));
  const storedTask=state.data.tasks.tasks.find(t=>t.title==='Server smoke task');
  assert.equal(storedTask.files.length,1);
  assert.equal(Object.hasOwn(storedTask.files[0],'data'),false);
  const attachmentRoot=join(root,'.navigator-data','attachments','tasks');
  const paths=await readdir(attachmentRoot,{recursive:true,withFileTypes:true});
  const blob=paths.find(p=>p.isFile());
  assert.ok(blob);
  assert.equal(await readFile(join(blob.parentPath??blob.path,blob.name),'utf8'),'Attachment bytes');
  first.child.kill();await first.closed;
  await add('Pending offline task');
  await indicator.filter({hasText:'Сервер недоступен'}).waitFor();
  await indicator.click();
  const file=page.waitForEvent('download');
  await dialog.getByRole('button',{name:'Скачать аварийный JSON',exact:true}).click();
  const exported=JSON.parse(await readFile(await (await file).path(),'utf8'));
  assert.ok(exported.data.tasks.tasks.some(t=>t.title==='Pending offline task'));
  await dialog.getByRole('button',{name:'Закрыть',exact:true}).click();
  await start(new URL(first.origin).port);
  await page.waitForFunction(()=>NavigatorStore.state.data.tasks.tasks.some(t=>t.title==='Pending offline task'));
  await page.reload();
  await page.waitForFunction(()=>NavigatorStore.state.data.tasks.tasks.find(t=>t.title==='Server smoke task')?.files[0]?.data);
  assert.equal(await page.evaluate(()=>atob(NavigatorStore.state.data.tasks.tasks.find(t=>t.title==='Server smoke task').files[0].data)),'Attachment bytes');
  await indicator.click();
  const backup=dialog.locator('#navigator-server-versions li').filter({has:page.locator('span').filter({hasText:/версия 1$/})}).first();
  page.once('dialog',d=>d.accept());
  try {
    await Promise.all([page.waitForEvent('load',{timeout:6000}),backup.getByRole('button',{name:'Восстановить',exact:true}).click()]);
  } catch(error) {
    throw Error(await page.locator('#navigator-server-notice').textContent(),{cause:error});
  }
  assert.equal(await page.evaluate(()=>NavigatorStore.state.data.tasks?.tasks.length??0),0);
  assert.deepEqual(errors,[]);
  const offline=await browser.newPage();
  await offline.route(/^https?:\/\//,r=>r.abort());
  await offline.goto(pathToFileURL(join(root,'index.html')).href+'?mode=demo#demo');
  assert.equal(await offline.evaluate(()=>NavigatorStore.active),false);
  assert.equal(await offline.locator('#navigator-server-toggle').isVisible(),false);
});
