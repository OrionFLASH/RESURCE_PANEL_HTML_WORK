import {test} from 'node:test';
import assert from 'node:assert/strict';
import M from '../../workspace-v1/tasks/model.js';
const W=M.work;

test('Stage-free tasks become ready by task start date, but only an explicit stage can start work',()=>{
  const W=M.work, now=new Date(2026,11,7,12).getTime(), today=W.dateKey(new Date(now));
  const quick=M.task({title:'Quick',stageWorkflow:true},now);
  assert.deepEqual(W.items(quick),[]);
  assert.deepEqual(W.lanes(quick,today,now),['inbox']);
  assert.equal(W.action([quick],quick,'main','start',now),false);
  assert.deepEqual(W.lanes({...quick,startDate:today},today,now),['ready']);
  assert.deepEqual(W.lanes({...quick,startDate:'2026-12-08'},today,now),['inbox']);
  const stage=W.add(quick,'Manual');
  assert.deepEqual(W.lanes(quick,today,now),['inbox']);
  assert.equal(W.action([quick],quick,stage.id,'start',now),true);
  assert.deepEqual(W.lanes(quick,today,now),['active']);
});

const today='2026-12-07';
const stage=(id,status,sessions=[])=>({id,title:id,status,sessions});
test('Stage start delay begins after its own planned time and clears on start or cancellation',()=>{
  const plan=Date.parse('2026-12-07T09:00:00Z'), ready={...stage('main','ready'),plan};
  assert.equal(W.stageStartDelay(ready,plan-1),0);
  assert.equal(W.stageStartDelay(ready,plan),0);
  assert.equal(W.stageStartDelay(ready,plan+1),1);
  assert.equal(W.stageStartDelay({...ready,plan:undefined},plan+60000),0);
  for(const status of ['running','paused','done','cancelled'])assert.equal(W.stageStartDelay({...ready,status},plan+60000),0);
});
test('A future stage plan takes precedence over a missed task start date',()=>{
  const plan=new Date('2026-12-09T10:00:00').getTime();
  const t={stage:'inbox',startDate:'2026-12-04',due:'2026-12-11',workStages:[{...stage('main','ready'),plan}]};
  assert.deepEqual(W.lanes(t,today),['inbox']);
  assert.equal(W.startDelay(t,today),3);
  assert.equal(W.startDelay({...t,startDate:today},today),0);
  assert.equal(W.startDelay({...t,startDate:undefined},today),0);
  for(const status of ['running','paused','done','cancelled']) {
    assert.equal(W.startDelay({...t,workStages:[stage('main',status,[{start:1,end:2}]),stage('b','ready')]},today),0);
  }
  assert.equal(W.startDelay({...t,workStages:[stage('main','cancelled')]},today),0);
});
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
  assert.deepEqual(W.lanes({...t,workStages:[stage('main','cancelled',[{start:1,end:2}])]},today),['cancelled']);
});

test('A planned stage reaches readiness at its exact planned time without acquiring a session',()=>{
  const plan=new Date('2026-12-08T09:00:00').getTime();
  const t={stage:'inbox',stageWorkflow:true,workStages:[{...stage('main','ready'),plan}]};
  assert.deepEqual(W.lanes(t,today),['inbox']);
  assert.deepEqual(W.lanes(t,'2026-12-08',plan-1),['inbox']);
  assert.deepEqual(W.lanes(t,'2026-12-08',plan),['ready']);
  assert.equal(t.workStages[0].sessions.length,0);
  const fresh={};
  assert.match(W.add(fresh,'Запланированный этап',plan).id,/^[0-9a-f-]{36}$/);
  assert.equal(fresh.workStages.length,1);
});

test('A future planned stage stays in Inbox while other stages progress',()=>{
  const started=[{start:1,end:2}],future=new Date('2026-12-08T09:00:00').getTime();
  const t={stage:'done',stageWorkflow:true,workStages:[{...stage('main','ready'),title:'Работа по задаче'},stage('review','done',started),{...stage('later','ready'),plan:future}]};
  assert.deepEqual(W.lanes({...t,workStages:t.workStages.slice(0,2)},today),['ready']);
  assert.deepEqual(W.lanes(t,today),['ready','inbox']);
  assert.equal(W.stageLane(t,t.workStages[2],today),'inbox');
  assert.ok(W.action([t],t,'main','start',3));
  assert.ok(W.action([t],t,'main','finish',4));
  assert.deepEqual(W.lanes(t,today),['inbox']);
  assert.ok(W.action([t],t,'later','start',5));
  assert.ok(W.action([t],t,'later','finish',6));
  assert.deepEqual(W.lanes(t,today),['done']);
  assert.ok(W.action([t],t,'review','start',7));
  assert.deepEqual(W.lanes(t,today),['active']);
  assert.deepEqual(t.workStages[1].sessions,[{start:1,end:2},{start:7,end:null}]);
  assert.ok(W.action([t],t,'review','finish',8));
  assert.ok(W.add(t,'Новый этап',future));
  assert.deepEqual(W.lanes(t,today),['inbox']);
  assert.deepEqual(t.workStages.at(-1).sessions,[]);
});

test('Only all-cancelled tasks use the cancellation lane and can be restarted or planned again',()=>{
  const t={stage:'inbox',workStages:[stage('main','ready'),stage('b','ready')]};
  assert.ok(W.action([t],t,'main','cancel',1));
  assert.notDeepEqual(W.lanes(t,today),['cancelled']);
  assert.ok(W.action([t],t,'b','cancel',2));
  assert.deepEqual(W.lanes(t,today),['cancelled']);
  assert.equal(W.stageLane(t,t.workStages[0],today),'cancelled');
  assert.ok(W.action([t],t,'b','start',3));
  assert.deepEqual(W.lanes(t,today),['active']);
  assert.ok(W.action([t],t,'b','cancel',4));
  assert.deepEqual(W.lanes(t,today),['cancelled']);
  assert.ok(W.add(t,'Новый этап'));
  assert.deepEqual(W.lanes(t,today),['ready']);
});

test('Reset clears only selected work or the whole task while preserving planning and attachments',()=>{
  const now=new Date('2026-12-07T10:00:00').getTime(), plan=now+60000;
  const first={...stage('main','paused',[{start:1,end:2}]),plan,due:plan+60000,links:[{url:'https://example.test'}],request:{person:'p1',text:'Данные'}};
  const second=stage('b','running',[{start:3,end:null}]);
  const t={stage:'active',workStages:[first,second],files:[{name:'file'}],events:[{kind:'create'},{kind:'edit'},{kind:'move'}]};
  assert.ok(W.reset(t,'main',now));
  assert.deepEqual(first,{...stage('main','ready'),plan,due:plan+60000,links:[{url:'https://example.test'}]});
  assert.equal(W.current([t]).stage,second);
  assert.ok(W.reset(t,undefined,now));
  assert.equal(t.stage,'inbox');
  assert.equal(W.current([t]),undefined);
  assert.deepEqual(second,stage('b','ready'));
  assert.deepEqual(t.events,[{kind:'create'},{kind:'edit'}]);
  assert.deepEqual(t.files,[{name:'file'}]);
  assert.ok(W.valid([t]));
  assert.equal(W.reset(t,undefined,now),false);
});
