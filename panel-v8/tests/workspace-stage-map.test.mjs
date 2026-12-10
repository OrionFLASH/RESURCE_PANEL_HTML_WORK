import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import M from '../../workspace-v1/tasks/model.js';

const sandbox=createContext({TaskModel:M});
sandbox.window=sandbox;
for(const file of ['views.js','stage-map.js']){
  runInContext(readFileSync(new URL(`../../workspace-v1/tasks/${file}`,import.meta.url),'utf8'),sandbox);
}
const today='2026-12-07';
const people=[{id:'anna',name:'Анна & коллеги',team:'Поддержка',sigma:'anna@example.test',alpha:''}];
const render=(...tasks)=>sandbox.TaskStageMap.render({tasks,people,today});
const task=fields=>({id:'t1',title:'Проверка',stage:'ready',events:[],created:Date.parse(today),...fields});

test('Dependency map defaults to active lanes and never draws excluded endpoints',()=>{
  const tasks=[task({id:'done',title:'Выполненная задача',stage:'done'}),task({id:'removed',title:'Удалённая задача',stage:'cancelled',deleted:true}),
    task({id:'inbox',stage:'inbox',depends:'done',meetingOrigin:{taskId:'done'}}),task({id:'ready'}),
    task({id:'running',stage:'active',depends:'ready'}),task({id:'waiting',stage:'waiting'})];
  const map=mapStages=>sandbox.TaskViews.render('map',{tasks,all:tasks,people,today,ui:{mapStages}});
  const initial=map();
  assert.deepEqual([...initial.matchAll(/data-map-task="([^"]+)"/g)].map(([,id])=>id),['inbox','ready','running','waiting']);
  assert.doesNotMatch(initial,/Выполненная задача|Удалённая задача|data-meeting-link/);
  assert.match(initial,/data-drill="edge\|ready\|running"/);
  assert.match(map(new Set(['inbox','done'])),/data-drill="edge\|done\|inbox"/);
  assert.match(map(new Set(['cancelled'])),/data-map-task="removed"/);
  assert.doesNotMatch(map(new Set()),/data-map-task=|data-drill="edge/);
});

test('Map connects a paused stage to its real contact and keeps the contact expandable',()=>{
  const html=render(task({workStages:[{id:'main',title:'Сверка',status:'paused',sessions:[],request:{person:'anna',text:'Нужен <отчёт>'}}]}));
  assert.match(html,/data-map-task="t1"[\s\S]*data-map-edge="stage" data-map-direction="forward"[\s\S]*data-map-stage="main" open/);
  assert.match(html,/data-map-edge="request" data-map-direction="forward"[\s\S]*<details[^>]*data-map-person="anna"><summary[^>]*>Анна &amp; коллеги<\/summary>/);
  assert.match(html,/Нужен &lt;отчёт&gt;/);
  assert.match(html,/Сигма: anna@example\.test/);
});

test('Map distinguishes incoming task roles from outgoing assignments',()=>{
  const html=render(task({senders:['anna'],assignments:[
    {kind:'sent',person:'anna',text:'Сверить данные',status:'open'},
    {kind:'wait',person:'anna',text:'Получена сводка',status:'done'},
  ]}));
  assert.match(html,/data-map-edge="sender" data-map-direction="reverse"[\s\S]*Поставил задачу/);
  assert.match(html,/data-map-edge="assignment" data-map-direction="forward"[\s\S]*Сверить данные/);
  assert.match(html,/data-map-edge="response" data-map-direction="reverse"[\s\S]*Ответ получен[\s\S]*Получена сводка/);
  assert.doesNotMatch(html,/data-map-edge="stage"/);
});

test('Map does not draw edges for unresolved contacts, inactive stage requests or prerequisite tasks',()=>{
  const html=render(task({depends:'other-task',from:'anna',senders:['missing'],waitFor:'anna',assignments:[],workStages:[
    {id:'main',title:'Готово',status:'done',sessions:[],request:{person:'anna',text:'Устарело'}},
    {id:'followup',title:'Проверка',status:'paused',sessions:[],request:{person:'missing',text:'Нужен документ'}},
  ]}));
  assert.equal([...html.matchAll(/data-map-edge="([^"]+)"/g)].map(([,kind])=>kind).join(','),'stage,stage');
  assert.doesNotMatch(html,/data-map-person|Устарело|other-task/);
  assert.match(html,/Контакт недоступен/);
});
