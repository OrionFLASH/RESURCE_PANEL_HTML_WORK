import {test} from 'node:test';
import assert from 'node:assert/strict';
import M from '../../workspace-v1/tasks/model.js';

test('Stage types inherit dynamically unless overridden with a catalog type',()=>{
  const state=M.demo();
  const task=M.task({title:'Parent',type:'dev'});
  const inherited=M.work.add(task,'Inherited'), custom=M.work.add(task,'Custom');
  state.tasks=[task];
  state.taskTypes=[{id:'workshop',name:'Воркшоп'}];
  custom.type='workshop';
  assert.equal(M.stageType(task,inherited),'dev');
  task.type='qa';
  const [saved]=M.decode(M.encode(state)).tasks;
  assert.equal(M.stageType(saved,saved.workStages[0]),'qa');
  assert.equal(M.stageType(saved,saved.workStages[1]),'workshop');
  custom.type='unknown';
  assert.throws(()=>M.decode(M.encode(state)));
});

test('Purging a source stage detaches its follow-up without losing assignments',()=>{
  const state=M.demo(),task=M.task({title:'Parent',type:'dev'});
  state.tasks=[task];
  const stage=M.work.add(task,'Review');stage.type='meeting';
  assert.equal(M.work.action(state.tasks,task,stage.id,'finish'),true);
  assert.equal(M.saveMeetingProtocol(state,task,[{text:'Send notes',people:['p1']}],[],Date.now(),stage.id),true);
  const [follow]=state.tasks;
  assert.equal(M.meetingAgreements(state.tasks,task.id).length,0);
  assert.equal(M.meetingAgreements(state.tasks,task.id,stage.id).length,1);
  assert.equal(M.work.remove(task,stage.id),true);
  assert.equal(M.purgeArchive(state,task.id,stage.id),true);
  assert.equal(follow.meetingOrigin,undefined);
  assert.equal(M.assignments(follow)[0].text,'Send notes');
  assert.doesNotThrow(()=>M.decode(M.encode(state)));
});

const now=Date.now();
const setup=()=>{
  const state=M.demo(now), meeting=M.task({title:'Weekly review',type:'meeting',project:'Operations'},now);
  state.tasks=[meeting];
  return {state,meeting};
};

test('Only the final completed stage of a meeting prompts for agreements',()=>{
  const {meeting}=setup();
  const first=M.work.add(meeting,'First'), last=M.work.add(meeting,'Last');
  assert.equal(M.meetingFinishes(meeting,first.id),false);
  M.work.action([meeting],meeting,first.id,'finish',now);
  assert.equal(M.meetingFinishes(meeting,last.id),true);
  assert.equal(M.meetingFinishes({...meeting,type:'analysis',source:'meeting'},last.id),false);
});

test('One follow-up round-trips and preserves surviving stage IDs and work when re-closing',()=>{
  const {state,meeting}=setup();
  assert.equal(M.saveMeetingProtocol(state,meeting,[],[],now),true);
  assert.equal(state.tasks.length,1);
  assert.equal(M.saveMeetingProtocol(state,meeting,[{text:'Prepare report',people:['p1','p2','p1']},{text:'Book next review',people:['p2','p3']}],[],now),true);
  assert.equal(state.tasks.length,2);
  const [child]=state.tasks;
  assert.equal(child.stage,'inbox');
  assert.equal(child.title,'По итогам встречи: Weekly review');
  assert.deepEqual(M.work.items(child).map(s=>s.title),['Prepare report','Book next review']);
  assert.deepEqual(M.teamMembers(child),['p1','p2','p3']);
  assert.deepEqual(M.assignments(child).map(a=>a.person),['p1','p2','p2','p3']);
  assert.equal(child.meetingOrigin.taskId,meeting.id);
  assert.equal(child.depends,'');
  M.move(meeting,'done',now);M.move(meeting,'active',now);
  const [drop,keep]=M.work.items(child);
  assert.equal(M.work.action(state.tasks,child,keep.id,'start',now),true);
  const restored=M.decode(M.encode(state));
  const parent=restored.tasks.find(t=>t.id===meeting.id);
  assert.deepEqual(M.meetingAgreements(restored.tasks,parent.id).map(a=>a.id),[drop.id,keep.id]);
  assert.equal(M.saveMeetingProtocol(restored,parent,[{text:'Send minutes',people:['p3']}],[drop.id],now),true);
  const saved=M.decode(M.encode(restored)), follow=saved.tasks.find(t=>t.id===child.id);
  assert.equal(saved.tasks.length,2);
  assert.deepEqual(M.teamMembers(follow),['p2','p3']);
  assert.deepEqual(M.work.items(follow).find(s=>s.id===keep.id).sessions,[{start:now,end:null}]);
  const remain=M.meetingAgreements(saved.tasks,parent.id);
  assert.deepEqual(remain.map(a=>a.text),['Book next review','Send minutes']);
  assert.equal(M.saveMeetingProtocol(saved,saved.tasks.find(t=>t.id===parent.id),[],remain.map(a=>a.id),now),true);
  assert.equal(saved.tasks.find(t=>t.id===child.id).deleted,true);
});

test('Invalid removals and unknown executors never mutate the task snapshot',()=>{
  const {state,meeting}=setup();
  const unrelated=M.task({title:'Other task'},now);state.tasks.push(unrelated);
  const before=M.encode(state);
  assert.equal(M.saveMeetingProtocol(state,meeting,[{text:'Follow up',people:['missing']}],[],now),false);
  assert.equal(M.saveMeetingProtocol(state,meeting,[],[unrelated.id],now),false);
  assert.equal(M.encode(state),before);
});

test('Previously issued individual agreement tasks are preserved when new points are added',()=>{
  const {state,meeting}=setup();
  const legacy=M.task({title:meeting.title,context:'Old point',meetingOrigin:{taskId:meeting.id,text:'Old point',people:['p1']}},now);
  state.tasks.push(legacy);
  assert.equal(M.saveMeetingProtocol(state,meeting,[{text:'New point',people:['p2']}],[],now),true);
  const restored=M.decode(M.encode(state));
  assert.deepEqual(restored.tasks.find(t=>t.id===legacy.id),legacy);
  assert.deepEqual(M.meetingAgreements(restored.tasks,meeting.id).map(a=>a.text).sort(),['New point','Old point']);
});
