import {test} from 'node:test';
import assert from 'node:assert/strict';
import M from '../../workspace-v1/tasks/model.js';

const at=(hour,minute=0)=>new Date(2026,11,7,hour,minute).getTime();
const snapshot=tasks=>({...M.demo(at(9)),tasks});

test('Adding the first planned stage saves the local calendar date as the task start',()=>{
  const task=M.task({title:'Task'},at(8));
  for(const [hour,minute] of [[0,10],[23,50]]){
    const taskWithoutStart={...task};
    const plan=at(hour,minute);
    const stage=M.work.add(taskWithoutStart,'First',plan);
    assert.equal(stage.plan,plan);
    assert.equal(taskWithoutStart.startDate,'2026-12-07');
    const [restored]=M.decode(M.encode(snapshot([taskWithoutStart]))).tasks;
    assert.equal(restored.startDate,'2026-12-07');
    assert.equal(restored.workStages[0].plan,plan);
  }
});

test('A set task date never changes and never becomes a stage plan',()=>{
  const task=M.task({title:'Task',startDate:'2026-12-09'},at(8));
  const planned=M.work.add(task,'Planned',at(8));
  const unplanned=M.work.add(task,'Unplanned');
  assert.equal(task.startDate,'2026-12-09');
  assert.equal(planned.plan,at(8));
  assert.equal(Object.hasOwn(unplanned,'plan'),false);
});

test('A later planned stage does not set the task start, even after the first was deleted',()=>{
  const task=M.task({title:'Task'},at(8));
  const first=M.work.add(task,'Unplanned');
  assert.equal(Object.hasOwn(task,'startDate'),false);
  assert.equal(M.work.remove(task,first.id),true);
  M.work.add(task,'Later',at(9));
  assert.equal(Object.hasOwn(task,'startDate'),false);
});

test('Reading or saving an existing planned stage does not backfill a missing task start',()=>{
  const first={id:'existing',title:'Existing',status:'ready',plan:at(8),sessions:[]};
  const task=M.task({title:'Task',workStages:[first]},at(8));
  const [restored]=M.decode(M.encode(snapshot([task]))).tasks;
  assert.equal(Object.hasOwn(restored,'startDate'),false);
  assert.deepEqual(restored.workStages,[first]);
});

test('An unsaved date entered in the editor can suppress the first-stage default',()=>{
  const task=M.task({title:'Task'},at(8));
  const stage=M.work.add(task,'First',at(8),'',{inheritStartDate:false});
  assert.equal(Object.hasOwn(task,'startDate'),false);
  assert.equal(stage.plan,at(8));
});

test('Legacy stage deadlines are discarded without touching plans, descriptions or task deadlines',()=>{
  const stage={id:'check',title:'Review',description:'Compare\nfiles',status:'done',plan:at(8),due:at(7),sessions:[{start:at(8),end:at(9)}]};
  const task=M.task({title:'Task',due:'2026-12-09',workStages:[stage]},at(7));
  const {due,...current}=stage;
  const restored=M.decode(JSON.stringify(snapshot([task]))).tasks[0];
  assert.equal(restored.due,task.due);
  assert.deepEqual(restored.workStages,[current]);
  assert.deepEqual(JSON.parse(M.encode(snapshot([task]))).tasks[0].workStages,[current]);
  assert.equal(stage.due,due);
  assert.throws(()=>M.decode(JSON.stringify(snapshot([{...task,workStages:[{...stage,description:12}]}]))));
});

test('Deleting stages preserves their label and projects them separately from live work',()=>{
  const W=M.work, t=M.task({title:'Task',startDate:'2026-12-07'},at(8));
  assert.equal(W.remove(t,'main'),false,'The virtual stage is not stored');
  const first=W.add(t,'First'), remaining=W.add(t,'Remaining');
  assert.equal(W.action([t],t,first.id,'start',at(9)),true);
  assert.equal(W.remove(t,first.id),true);
  assert.equal(W.current([t]),undefined);
  assert.deepEqual(M.decode(M.encode(snapshot([t]))).tasks[0].workStages,[{...first,status:'deleted',sessions:[]},remaining]);
  assert.deepEqual(W.lanes(t,'2026-12-07',at(9)),['ready','cancelled']);
  assert.equal(W.remove(t,remaining.id),true);
  const restored=M.decode(M.encode(snapshot([t]))).tasks[0];
  assert.deepEqual(W.items(restored).map(s=>s.status),['deleted','deleted']);
  assert.deepEqual(W.lanes(restored,'2026-12-07',at(9)),['ready','cancelled']);
  const next=W.add(restored,'New');
  assert.equal(next.title,'New');
  assert.notEqual(next.id,first.id,'A new stage must not reuse the deleted stage ID');
  assert.equal(M.decode(M.encode(snapshot([restored]))).tasks[0].workStages.at(-1).id,next.id);
});

test('Deleting a whole task archives every stage and prevents further work after JSON reload',()=>{
  const W=M.work, t=M.task({title:'Task',startDate:'2026-12-07'},at(8));
  const first=W.add(t,'First'), second=W.add(t,'Second');
  assert.equal(W.action([t],t,first.id,'start',at(9)),true);
  assert.equal(W.deleteTask(t),true);
  const restored=M.decode(M.encode(snapshot([t]))).tasks[0];
  assert.equal(restored.deleted,true);
  assert.equal(restored.stage,'cancelled');
  assert.deepEqual(W.lanes(restored,'2026-12-07',at(10)),['cancelled']);
  assert.deepEqual(W.items(restored).map(s=>[s.id,s.status,s.sessions]),[[first.id,'deleted',[]],[second.id,'deleted',[]]]);
  assert.equal(W.current([restored]),undefined);
  assert.equal(W.action([restored],restored,first.id,'start',at(10)),false);
  assert.equal(W.add(restored,'New'),null);
  assert.equal(W.reset(restored),false);
});

test('A deleted stage joins Waiting and Ready without changing the other stages',()=>{
  const W=M.work, t=M.task({title:'Task',startDate:'2026-12-07'},at(8));
  const paused=W.add(t,'Waiting'), removed=W.add(t,'Delete'), ready=W.add(t,'Keep');
  assert.equal(W.action([t],t,paused.id,'start',at(8)),true);
  assert.equal(W.action([t],t,paused.id,'pause',at(9)),true);
  assert.equal(W.remove(t,removed.id),true);
  assert.deepEqual(W.lanes(t,'2026-12-07',at(10)),['waiting','ready','cancelled']);
  assert.equal(paused.status,'paused');
  assert.equal(ready.status,'ready');
  assert.deepEqual(paused.sessions,[{start:at(8),end:at(9)}]);
});

test('Stages run independently across and within tasks without moving the deadline',()=>{
  const a=M.task({title:'First',due:'2026-12-09',startDate:'2026-12-07'},at(8));
  const b=M.task({title:'Second'},at(8));
  const W=M.work;
  const first=W.add(a,'First stage'), second=W.add(b,'Second stage');
  W.action([a,b],a,first.id,'start',at(9));
  W.action([a,b],a,first.id,'pause',at(9,20));
  W.action([a,b],a,first.id,'start',at(9,40));
  W.action([a,b],b,second.id,'start',at(10));
  const sibling=W.add(a,'Another stage');
  assert.equal(W.action([a,b],a,sibling.id,'start',at(10,5)),true);
  assert.equal(W.items(a)[0].status,'running');
  assert.equal(W.elapsed(W.items(a)[0],at(11)),100*60000);
  assert.equal(W.runningStages([a,b]).length,3);
  assert.equal(a.due,'2026-12-09');
  assert.equal(a.stage,'inbox');
  W.action([a,b],b,second.id,'cancel',at(10,10));
  assert.equal(W.elapsed(W.items(b)[0],at(11)),10*60000);
  assert.equal(W.runningStages([a,b]).length,2);
  const data=M.decode(M.encode(snapshot([a,b])));
  assert.deepEqual(data.tasks,[a,b]);
  assert.deepEqual(W.stats(data.tasks,at(11)).rows.map(r=>r.delta),[0,null]);
});

test('Sessions split at local midnight and overlap is allowed only between distinct stages',()=>{
  const W=M.work, a=M.task({title:'A'},at(8)), b=M.task({title:'B'},at(8));
  const first=W.add(a,'First stage'), second=W.add(b,'Second stage');
  W.action([a],a,first.id,'start',at(23,50));
  const end=new Date(2026,11,8,0,10).getTime();
  W.action([a],a,first.id,'finish',end);
  assert.deepEqual([...W.byDay([a],end)].map(([date,rows])=>[date,rows[0].end-rows[0].start]),[['2026-12-07',600000],['2026-12-08',600000]]);
  W.action([b],b,second.id,'start',at(23,59));
  assert.deepEqual(M.decode(M.encode(snapshot([a,b]))).tasks,[a,b]);
  first.sessions.push({start:at(23,55),end});
  assert.equal(W.valid([a,b]),false);
  first.sessions.pop();
  assert.equal(W.correct([a],a,first.id,0,at(23,45),end,end),true);
  assert.equal(W.elapsed(W.items(a)[0],end),25*60000);
});
