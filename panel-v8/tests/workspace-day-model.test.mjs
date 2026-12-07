import {test} from 'node:test';
import assert from 'node:assert/strict';
import M from '../../workspace-v1/tasks/model.js';

const workStages=[{id:'main',title:'Проверка',status:'ready',sessions:[],plan:1709197200000,due:1709200800000}];
const task=M.task({id:'one',title:'Тест',due:'2024-03-15',startDate:'2024-02-29',workStages});
const snapshot=t=>({version:1,sample:false,tasks:[t],contacts:[]});

test('Old task plans are ignored even if malformed, while stage dates survive JSON and JS saves',()=>{
  for(const js of [false,true]) for(const plan of [null,{date:'2024-02-29',start:'23:45',minutes:15},{date:'invalid'}]) {
    const legacy=M.encode(snapshot(task),js).replace('"title": "Тест",',`"title": "Тест", "plan": ${JSON.stringify(plan)},`);
    const restored=M.decode(legacy);
    assert.deepEqual(restored.tasks[0],task);
    const saved=M.decode(M.encode(snapshot({...task,plan}),js));
    assert.deepEqual(saved.tasks[0],task);
    const raw=M.encode(snapshot({...task,plan}),js);
    assert.equal(Object.hasOwn(JSON.parse(js?raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1):raw).tasks[0],'plan'),false);
  }
});
