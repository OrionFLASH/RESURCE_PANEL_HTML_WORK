import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const window={};
runInNewContext(readFileSync(new URL('../../workspace-v1/backup/backup.js',import.meta.url),'utf8'),{window,Blob});
const archive=(format,fields={})=>JSON.stringify({format,...fields});

test('restore routes validate the JSON extension and reject a different archive before preparing it',()=>{
 const {parseRestore}=window.ReliefBackup;
 const tasks={version:1,sample:false,tasks:[],contacts:[]};
 assert.throws(()=>parseRestore('tasks.js',JSON.stringify(tasks),'tasks',false),/Только JSON/);
 assert.throws(()=>parseRestore('notes.json',archive('relief-knowledge-v1'),'tasks',false),/Выбран другой набор/);
 assert.throws(()=>parseRestore('all.json',JSON.stringify(tasks),'all',false),/Выбран другой набор/);
 assert.throws(()=>parseRestore('wrapped.json','window.RELIEF_TASKS_FILE = {};','tasks',false),/не JSON/);
 const restored=parseRestore('tasks.JSON',JSON.stringify(tasks),'tasks',false);
 assert.equal(JSON.parse(restored.tasks).contactsExternal,true);
 assert.equal(restored.contacts,undefined);
});

test('combined restore accepts the legacy all archive but rejects malformed optional contacts',()=>{
 const parse=window.ReliefBackup.parseRestore;
 const raw={mode:'work',tasks:{version:1,contacts:[]},notes:{format:'relief-knowledge-v1'}};
 assert.equal(typeof parse('all.json',archive('relief-workspace-backup-v1',raw),'all',false).tasks,'string');
 assert.throws(()=>parse('all.json',archive('relief-workspace-backup-v1',{...raw,contacts:null}),'all',false),/Контакты/);
});

test('installed reader requests only the five fixed JS paths and distinguishes null from a read error',async()=>{
 const source=readFileSync(new URL('../../workspace-v1/backup/installed.html',import.meta.url),'utf8').match(/<script>([\s\S]+)<\/script>/)[1];
 const requested=[];
 const context={window:{},location:{search:'?check=preview'},URLSearchParams};
 const response=new Promise(resolve=>{context.parent={postMessage:resolve};});
 context.document={createElement:()=>({}),head:{append(script){
   requested.push(script.src);
   const file=script.src.split('?')[0].split('/').pop();
   if(file==='contacts-data.js')return script.onerror();
   runInNewContext(readFileSync(new URL(`../../workspace-v1/data/${file}`,import.meta.url),'utf8'),context);
   script.onload();
 }}};
 runInNewContext(source,context);
 const result=await response;
 assert.deepEqual(requested.sort(),['contacts-data.js','display-settings.js','links.js','notes-data.js','tasks-data.js'].map(f=>`../data/${f}?check=preview`));
 assert.equal(result.files.contacts,undefined);
 assert.equal(result.files.tasks,null);
 assert.ok(result.files.links.links.length>0);
});

test('display differences reflect effective values rather than a download or a toggle returned to default',()=>{
 const env={window:{RELIEF_DISPLAY_SETTINGS:null},location:{search:'',hash:''},URLSearchParams,Event,
   document:{dispatchEvent:()=>{}},localStorage:{setItem:()=>{},removeItem:()=>{},getItem:()=>null}};
 runInNewContext(readFileSync(new URL('../../workspace-v1/catalog/display-settings.js',import.meta.url),'utf8'),env);
 const settings=env.window.ReliefDisplaySettings;
 settings.set('relief_icons',false);
 assert.equal(settings.changed(),true);
 settings.script();
 assert.equal(settings.changed(),true);
 settings.set('relief_icons',true);
 assert.equal(settings.changed(),false);
 const plan=settings.prepareInstalled({format:'relief-display-settings-v1',values:{relief_icons:false}});
 assert.equal(plan.different,true);
 assert.equal(settings.changed(),false);
 plan.apply();
 assert.equal(settings.get('relief_icons',true),false);
 assert.equal(settings.changed(),false);
});
