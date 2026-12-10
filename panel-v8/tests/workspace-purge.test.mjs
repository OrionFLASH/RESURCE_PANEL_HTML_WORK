import {test} from 'node:test';
import assert from 'node:assert/strict';
import M from '../../workspace-v1/tasks/model.js';

test('Purge removes only archived stages, and whole archived tasks detach surviving links',()=>{
  const state=M.demo(), meeting=M.task({title:'Meeting',type:'meeting'});
  state.tasks=[meeting];
  M.saveMeetingProtocol(state,meeting,[{text:'First',people:['p1']},{text:'Second',people:['p2']}],[]);
  const [follow]=state.tasks, [first,second]=M.work.items(follow);
  follow.depends=meeting.id;
  assert.equal(M.purgeArchive(state,follow.id,first.id),false);
  assert.equal(M.purgeArchive(state,follow.id),false);
  M.work.remove(follow,first.id);
  assert.equal(M.purgeArchive(state,follow.id,first.id),true);
  assert.deepEqual(M.work.items(follow).map(s=>s.id),[second.id]);
  assert.deepEqual(follow.teamMembers,['p2']);
  assert.deepEqual(M.meetingAgreements(state.tasks,meeting.id).map(a=>a.id),[second.id]);
  M.work.deleteTask(meeting);
  assert.equal(M.purgeArchive(state,meeting.id),true);
  const [saved]=M.decode(M.encode(state)).tasks;
  assert.equal(saved.id,follow.id);
  assert.equal(saved.depends,'');
  assert.equal(saved.meetingOrigin,undefined);
  assert.deepEqual(saved.assignments.map(a=>a.person),['p2']);
});

test('Purging the archived projection removes the task and its active projection together',()=>{
  const task=M.task({title:'Mixed stages'}), snapshot={tasks:[task]};
  const old=M.work.add(task,'Archived'), live=M.work.add(task,'Running');
  M.work.action(snapshot.tasks,task,live.id,'start');
  M.work.remove(task,old.id);
  assert.deepEqual(M.work.lanes(task,M.work.dateKey(new Date())),['active','cancelled']);
  assert.equal(M.purgeArchive(snapshot,task.id),true);
  assert.deepEqual(snapshot.tasks,[]);
});
