import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
const M=createRequire(import.meta.url)('../../workspace-v1/tasks/model.js');

test('task deadline inherits the civil start date only when explicit deadline is absent',()=>{
  assert.equal(M.taskDue({startDate:'2026-12-08',due:''}),'2026-12-08');
  assert.equal(M.taskDue({startDate:'2026-12-08',due:'2026-12-10'}),'2026-12-10');
  assert.equal(M.taskDue({}), '');
});

test('task reminders catch up once, can be rescheduled closer, and skip closed workflows',()=>{
  const t=M.task({title:'Reminder',startDate:'2026-12-08',reminder:{days:7}});
  assert.equal(M.reminderDate(t),'2026-12-01');
  assert.equal(M.reminderPending(t,'2026-11-30'),false);
  assert.equal(M.reminderPending(t,'2026-12-04'),true);
  assert.deepEqual(M.reminderOptions(t,'2026-12-04'),[3,1,0]);
  const seen={...t,reminder:{days:7,seen:'2026-12-01'}};
  assert.equal(M.reminderPending(seen,'2026-12-04'),false);
  for(const status of ['done','cancelled'])assert.equal(M.reminderPending({...t,stage:status,workStages:[{status,sessions:[]}]},'2026-12-04'),false);
  assert.equal(M.reminderPending({...t,stage:'done',workStages:[{status:'paused',sessions:[]}]},'2026-12-04'),true);
  assert.equal(M.reminderPending({...t,reminder:null,follow:'2026-12-01'},'2026-12-04'),false);
  assert.deepEqual(M.reminderOptions({...t,reminder:{days:0}},'2026-12-08'),[]);
  assert.deepEqual(M.decode(M.encode({version:1,sample:false,tasks:[seen],contacts:[]})).tasks[0].reminder,seen.reminder);
});
