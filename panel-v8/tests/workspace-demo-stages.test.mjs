import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
import M from '../../workspace-v1/tasks/model.js';

const sandbox={TaskModel:M};
runInNewContext(readFileSync(new URL('../../workspace-v1/data/demo-data.js',import.meta.url),'utf8'),sandbox);

test('Demo spans work stages, people, calendar days and task types without rewriting base fixtures',()=>{
  for(const date of ['2026-12-07T12:00:00','2026-12-07T00:01:00','2026-03-08T09:00:00','2026-11-01T09:00:00']){
    const now=new Date(date).getTime(),today=M.work.dateKey(new Date(now));
    const state=M.decode(M.encode(sandbox.WorkspaceDemo.create(now)));
    const byId=new Map(state.tasks.map(t=>[t.id,t]));
    for(const base of M.demo(now).tasks) assert.deepEqual(byId.get(base.id),base);
    const staged=state.tasks.filter(t=>t.workStages?.length>=2);
    assert.ok(staged.length>=15);
    assert.equal(state.tasks.filter(t=>t.id.startsWith('stage-demo-')).length,18);
    const running=state.tasks.flatMap(t=>M.work.items(t)).filter(s=>s.status==='running');
    assert.equal(running.length,1);
    assert.equal(M.work.current(state.tasks).t.id,'archive-0-2');
    assert.equal(M.work.stageStartDelay(byId.get('stage-demo-1-0').workStages[0],now),90);
    assert.deepEqual(M.work.lanes(byId.get('stage-demo-7-0'),today,now),['ready','inbox']);
    assert.deepEqual(M.work.lanes(byId.get('stage-demo-6-0'),today,now),['cancelled']);
    assert.ok(staged.some(t=>t.workStages.filter(s=>s.sessions.length).length>=3));
    assert.ok(staged.some(t=>M.work.byDay([t],now).size>=2));
    assert.ok(staged.some(t=>t.workStages.some(s=>s.sessions.length>1)));
    assert.ok(staged.some(t=>M.work.byDay([t],now).has(today)));
    assert.ok(staged.some(t=>t.workStages.some(s=>s.request?.person)));
    assert.ok(staged.some(t=>t.workStages.some(s=>s.status==='cancelled')));
    assert.ok(state.tasks.some(t=>t.startDate>today&&M.work.lanes(t,today,now)[0]==='inbox'));
    assert.ok(state.tasks.some(t=>t.startDate===today&&M.work.lanes(t,today,now)[0]==='ready'));
    assert.ok(state.tasks.some(t=>t.type==='meeting'));
    assert.ok(new Set(state.tasks.map(t=>t.type).filter(Boolean)).size>=12);
    assert.ok(staged.every(t=>t.stage===M.work.lanes(t,today,now)[0]));
    assert.ok(staged.every(t=>t.workStages.every(s=>s.sessions.every(p=>p.start>=t.created&&(p.end??now)<=now))));
  }
});
