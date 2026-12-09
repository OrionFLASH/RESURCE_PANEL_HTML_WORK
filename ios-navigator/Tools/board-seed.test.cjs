const {test}=require('node:test');
const assert=require('node:assert/strict');
const {convert}=require('./board-seed.cjs');

test('maps task and stage status, retains history and produces stable IDs',()=>{
  const tasks=[{id:'a',title:'A',stage:'cancelled',context:'Notes'}, {id:'b',title:'B',stage:'active',workStages:[{id:'a',title:'Stage',status:'running',sessions:[{start:978307201000,end:null}]}]}];
  const result=convert(tasks);
  assert.deepEqual(result,convert(tasks));
  assert.equal(result.tasks[0].fallbackLane,'cancelled');
  assert.equal(result.tasks[0].details,'Notes');
  assert.equal(result.tasks[1].stages[0].lane,'active');
  assert.deepEqual(result.tasks[1].stages[0].intervals,[{start:1,end:null}]);
  assert.notEqual(result.tasks[0].id,result.tasks[1].stages[0].id);
});

test('keeps deleted stages out of the board and refuses unsupported statuses',()=>{
  const task={id:'a',title:'A',stage:'cancelled',workStages:[{id:'b',title:'B',status:'deleted'}]};
  assert.deepEqual(convert([task]).tasks[0].stages,[]);
  assert.throws(()=>convert([{...task,stage:'unknown'}]),/status/);
});
