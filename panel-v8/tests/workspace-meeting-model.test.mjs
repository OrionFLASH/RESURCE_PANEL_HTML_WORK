import {test} from 'node:test';
import assert from 'node:assert/strict';
import M from '../../workspace-v1/tasks/model.js';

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

test('Agreement tasks round-trip, survive reopening, and are removed from the protocol when deleted',()=>{
  const {state,meeting}=setup();
  assert.equal(M.saveMeetingProtocol(state,meeting,[],[],now),true);
  assert.equal(state.tasks.length,1);
  assert.equal(M.saveMeetingProtocol(state,meeting,[{text:'Prepare report',people:['p1','p2','p1']}],[],now),true);
  const [child]=M.meetingAgreements(state.tasks,meeting.id);
  assert.equal(child.stage,'inbox');
  assert.equal(child.title,meeting.title);
  assert.equal(child.context,'Prepare report');
  assert.deepEqual(M.teamMembers(child),['p1','p2']);
  assert.deepEqual(M.assignments(child).map(a=>a.person),['p1','p2']);
  assert.equal(child.meetingOrigin.taskId,meeting.id);
  assert.equal(child.depends,'');
  M.move(meeting,'done',now);M.move(meeting,'active',now);
  M.move(child,'active',now);
  const restored=M.decode(M.encode(state));
  const parent=restored.tasks.find(t=>t.id===meeting.id);
  assert.deepEqual(M.meetingAgreements(restored.tasks,parent.id).map(t=>t.id),[child.id]);
  assert.equal(M.saveMeetingProtocol(restored,parent,[{text:'Book next review',people:['p3']}],[child.id],now),true);
  assert.equal(restored.tasks.find(t=>t.id===child.id).deleted,true);
  assert.deepEqual(M.meetingAgreements(M.decode(M.encode(restored)).tasks,parent.id).map(t=>t.context),['Book next review']);
});

test('Invalid removals and unknown executors never mutate the task snapshot',()=>{
  const {state,meeting}=setup();
  const unrelated=M.task({title:'Other task'},now);state.tasks.push(unrelated);
  const before=M.encode(state);
  assert.equal(M.saveMeetingProtocol(state,meeting,[{text:'Follow up',people:['missing']}],[],now),false);
  assert.equal(M.saveMeetingProtocol(state,meeting,[],[unrelated.id],now),false);
  assert.equal(M.encode(state),before);
});
