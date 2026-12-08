import {test} from 'node:test';
import assert from 'node:assert/strict';
import M from '../../workspace-v1/tasks/model.js';

const at=(hour,minute=0)=>new Date(2026,11,7,hour,minute).getTime();
const snapshot=tasks=>({...M.demo(at(9)),tasks});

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

test('Deleting stages preserves other IDs and round-trips an explicitly empty stage list',()=>{
  const W=M.work, t=M.task({title:'Task',startDate:'2026-12-07'},at(8));
  assert.equal(W.remove(t,'main'),false,'The virtual stage is not stored');
  const first=W.add(t,'First'), remaining=W.add(t,'Remaining');
  assert.equal(W.action([t],t,first.id,'start',at(9)),true);
  assert.equal(W.remove(t,first.id),true);
  assert.equal(W.current([t]),undefined);
  assert.deepEqual(M.decode(M.encode(snapshot([t]))).tasks[0].workStages,[remaining]);
  assert.equal(W.remove(t,remaining.id),true);
  const restored=M.decode(M.encode(snapshot([t]))).tasks[0];
  assert.deepEqual(W.items(restored),[]);
  assert.deepEqual(W.lanes(restored,'2026-12-07',at(9)),['ready']);
  const next=W.add(restored,'New');
  assert.equal(next.title,'New');
  assert.notEqual(next.id,first.id,'A new stage must not reuse the deleted stage ID');
  assert.equal(M.decode(M.encode(snapshot([restored]))).tasks[0].workStages[0].id,next.id);
});

test('Stage sessions pause, resume and switch without double-counting or moving the task deadline',()=>{
  const a=M.task({title:'First',due:'2026-12-09',startDate:'2026-12-07'},at(8));
  const b=M.task({title:'Second'},at(8));
  const W=M.work;
  const first=W.add(a,'First stage'), second=W.add(b,'Second stage');
  W.action([a,b],a,first.id,'start',at(9));
  W.action([a,b],a,first.id,'pause',at(9,20));
  W.action([a,b],a,first.id,'start',at(9,40));
  W.action([a,b],b,second.id,'start',at(10));
  assert.equal(W.items(a)[0].status,'paused');
  assert.equal(W.elapsed(W.items(a)[0],at(11)),40*60000);
  assert.equal(a.due,'2026-12-09');
  assert.equal(a.stage,'inbox');
  W.action([a,b],b,second.id,'cancel',at(10,10));
  assert.equal(W.elapsed(W.items(b)[0],at(11)),10*60000);
  const data=M.decode(M.encode(snapshot([a,b])));
  assert.deepEqual(data.tasks,[a,b]);
  assert.deepEqual(W.stats(data.tasks,at(11)).rows.map(r=>r.delta),[0,null]);
});

test('Sessions split at local midnight and overlapping timers are rejected',()=>{
  const W=M.work, a=M.task({title:'A'},at(8)), b=M.task({title:'B'},at(8));
  const first=W.add(a,'First stage'), second=W.add(b,'Second stage');
  W.action([a],a,first.id,'start',at(23,50));
  const end=new Date(2026,11,8,0,10).getTime();
  W.action([a],a,first.id,'finish',end);
  assert.deepEqual([...W.byDay([a],end)].map(([date,rows])=>[date,rows[0].end-rows[0].start]),[['2026-12-07',600000],['2026-12-08',600000]]);
  W.action([b],b,second.id,'start',at(23,59));
  assert.throws(()=>M.decode(M.encode(snapshot([a,b]))));
  assert.equal(W.correct([a],a,first.id,0,at(23,45),end,end),true);
  assert.equal(W.elapsed(W.items(a)[0],end),25*60000);
});
