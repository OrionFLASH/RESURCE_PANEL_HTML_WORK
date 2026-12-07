import {test} from 'node:test';
import assert from 'node:assert/strict';
import M from '../../workspace-v1/tasks/model.js';

const date='2024-02-29', plan=(start,minutes)=>({date,start,minutes});
const task=M.task({id:'one',title:'Тест',due:'2024-03-15'});
const snapshot=t=>({version:1,sample:false,tasks:[t],contacts:[]});

test('v1 round-trips old and independently scheduled tasks in JSON and JS',()=>{
  for(const js of [false,true]) for(const t of [task,{...task,plan:plan('23:45',15)},{...task,plan:{date}}]) {
    const raw=M.encode(snapshot(t),js), restored=M.decode(raw);
    assert.equal(M.encode(restored,js),raw);
    assert.equal(restored.tasks[0].due,task.due);
  }
});

test('v1 rejects impossible dates, incomplete times and slots outside the day',()=>{
  for(const invalid of [null,{}, {...plan('10:00',15),date:'2023-02-29'},plan('24:00',15),plan('23:45',30),plan('11:00',0),{date,start:'09:00'},plan('09:00\n',30)])
    assert.throws(()=>M.decode(M.encode(snapshot({...task,plan:invalid}))),/Снимок повреждён/);
});

test('busy and overlapping minutes are unions, not sums of task or pair lengths',()=>{
  assert.deepEqual(M.planLoad([plan('09:00',90),plan('09:30',30),plan('09:45',75),plan('11:00',15),{date}]),{busy:135,overlap:60});
});
