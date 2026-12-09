'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createHash} = require('node:crypto');
const epoch = 978307200000;
const lanes = new Set(['inbox','ready','active','waiting','done','cancelled']);
const status = new Map([['ready','ready'],['running','active'],['paused','waiting'],['done','done'],['cancelled','cancelled']]);
function stableID(...keys) {
  const hash = createHash('sha256').update(JSON.stringify(keys)).digest('hex');
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-5${hash.slice(13,16)}-8${hash.slice(17,20)}-${hash.slice(20,32)}`;
}
function convert(tasks) {
  const ids = new Set();
  const id = (...keys) => {
    if (keys.some(key => typeof key !== 'string' || !key)) throw Error('Missing source ID');
    const value = stableID(...keys);
    if (ids.has(value)) throw Error('Duplicate source ID');
    ids.add(value);
    return value;
  };
  const date = value => {
    if (!Number.isSafeInteger(value)) throw Error('Invalid session date');
    return (value - epoch) / 1000;
  };
  return {tasks: tasks.map(task => {
    if (!lanes.has(task.stage)) throw Error('Unsupported task status');
    const stages = (task.workStages ?? []).filter(stage => stage.status !== 'deleted').map(stage => {
      if (!status.has(stage.status)) throw Error('Unsupported stage status');
      return {id:id('stage', task.id, stage.id), title:stage.title, lane:status.get(stage.status),
        description:stage.description || undefined,
        intervals:(stage.sessions ?? []).map(({start,end}) => ({start:date(start),end:end === null ? null : date(end)}))};
    });
    return {id:id('task',task.id), title:task.title, fallbackLane:task.stage, details:task.context || undefined, stages};
  })};
}
if (require.main === module) {
  const [mode, output, input] = process.argv.slice(2);
  let tasks;
  if (mode === 'demo' && !input) {
    const context = vm.createContext({crypto: require('node:crypto').webcrypto, TextEncoder, btoa});
    const root = path.resolve(__dirname,'../../workspace-v1');
    for (const file of ['tasks/work-model.js','tasks/model.js','data/demo-data.js']) {
      vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
    }
    tasks = context.WorkspaceDemo.create(Date.now()).tasks;
  } else if (mode === 'prom' && input) {
    const source = JSON.parse(fs.readFileSync(input,'utf8'));
    if (source.version !== 1 || !Array.isArray(source.data?.tasks?.tasks)) throw Error('Expected Navigator emergency export');
    tasks = source.data.tasks.tasks;
  } else throw Error('Expected demo <output> or prom <output> <emergency-json>');
  const board = convert(tasks);
  fs.writeFileSync(output,JSON.stringify(board)+'\n',{mode:0o600,flag:'wx'});
  console.log(`${mode}: ${board.tasks.length} tasks, ${board.tasks.reduce((sum,t)=>sum+t.stages.length,0)} stages`);
}
module.exports = {convert};
