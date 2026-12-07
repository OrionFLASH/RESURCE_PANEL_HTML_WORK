import {test} from 'node:test';
import assert from 'node:assert/strict';
import W from '../../workspace-v1/tasks/work-model.js';

const today='2026-12-07';
const stage=(id,status,sessions=[])=>({id,title:id,status,sessions});
test('Date-only routing uses the local day and preserves old manual cards',()=>{
  assert.deepEqual(W.lanes({stage:'active'},today),['active']);
  for(const [startDate,expected] of [[undefined,'inbox'],['2026-12-08','inbox'],[today,'ready'],['2026-12-06','ready']]){
    assert.deepEqual(W.lanes({stage:'inbox',stageWorkflow:true,startDate},today),[expected]);
  }
});
test('Parallel projections, closure, reopening, and cancellation',()=>{
  const t={stage:'ready',stageWorkflow:true,startDate:today,workStages:[stage('main','paused',[{start:1,end:2}]),stage('b','running',[{start:3,end:null}]),stage('c','ready')]};
  assert.deepEqual(W.lanes(t,today),['active','waiting','ready']);
  assert.ok(W.action([t],t,'b','finish',4));
  assert.deepEqual(W.lanes(t,today),['waiting','ready']);
  assert.ok(W.action([t],t,'main','finish',5));
  assert.deepEqual(W.lanes(t,today),['ready']);
  assert.ok(W.action([t],t,'c','start',6));
  assert.deepEqual(W.lanes(t,today),['active']);
  assert.ok(W.action([t],t,'c','cancel',7));
  assert.deepEqual(W.lanes(t,today),['done']);
  assert.deepEqual(W.lanes({...t,workStages:[stage('main','cancelled',[{start:1,end:2}])]},today),['ready']);
});

test('A planned stage reaches readiness by its date without acquiring a session',()=>{
  const plan=new Date('2026-12-08T09:00:00').getTime();
  const t={stage:'inbox',stageWorkflow:true,workStages:[{...stage('main','ready'),plan}]};
  assert.deepEqual(W.lanes(t,today),['inbox']);
  assert.deepEqual(W.lanes(t,'2026-12-08'),['ready']);
  assert.equal(t.workStages[0].sessions.length,0);
  const fresh={};
  assert.equal(W.add(fresh,'Запланированный этап',plan).id,'main');
  assert.equal(fresh.workStages.length,1);
});

test('No unfinished stage is hidden, and starting work permanently leaves Inbox',()=>{
  const started=[{start:1,end:2}],future=new Date('2026-12-08T09:00:00').getTime();
  const t={stage:'done',stageWorkflow:true,workStages:[{...stage('main','ready'),title:'Работа по задаче'},stage('review','done',started),{...stage('later','ready'),plan:future}]};
  assert.deepEqual(W.lanes({...t,workStages:t.workStages.slice(0,2)},today),['ready']);
  assert.deepEqual(W.lanes(t,today),['ready']);
  assert.equal(W.stageLane(t,t.workStages[2],today),'ready');
  assert.ok(W.action([t],t,'main','start',3));
  assert.ok(W.action([t],t,'main','finish',4));
  assert.deepEqual(W.lanes(t,today),['ready']);
  assert.ok(W.action([t],t,'later','start',5));
  assert.ok(W.action([t],t,'later','finish',6));
  assert.deepEqual(W.lanes(t,today),['done']);
  assert.ok(W.action([t],t,'review','start',7));
  assert.deepEqual(W.lanes(t,today),['active']);
  assert.deepEqual(t.workStages[1].sessions,[{start:1,end:2},{start:7,end:null}]);
  assert.ok(W.action([t],t,'review','finish',8));
  assert.ok(W.add(t,'Новый этап',future));
  assert.deepEqual(W.lanes(t,today),['ready']);
  assert.deepEqual(t.workStages.at(-1).sessions,[]);
});
