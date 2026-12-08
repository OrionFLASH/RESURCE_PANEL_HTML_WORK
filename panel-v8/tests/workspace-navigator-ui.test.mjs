import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cp,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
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
  await writeFile(join(root,'data/links.js'),'window.RP_LINKS = { sections: {}, links: [] };\n');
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
  await indicator.click();
  const dialog=page.locator('#navigator-server-dialog');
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
  const state=JSON.parse(await readFile(join(root,'.navigator-data/state.json'),'utf8'));
  assert.ok(state.data.tasks.tasks.some(t=>t.title==='Server smoke task'));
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
  assert.deepEqual(errors,[]);
  const offline=await browser.newPage();
  await offline.route(/^https?:\/\//,r=>r.abort());
  await offline.goto(pathToFileURL(join(root,'index.html')).href+'?mode=demo#demo');
  assert.equal(await offline.evaluate(()=>NavigatorStore.active),false);
  assert.equal(await offline.locator('#navigator-server-toggle').isVisible(),false);
});
