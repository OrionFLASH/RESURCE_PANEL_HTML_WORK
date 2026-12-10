import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer, request as rawRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const workspace = fileURLToPath(new URL('../../workspace-v1/', import.meta.url));
const engines = {
  node: [process.execPath, 'server.cjs'],
  python: [process.env.NAVIGATOR_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), 'server.py'],
};
const initial = {version: 1, revision: 0, updatedAt: null, data: {}};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const idPath = id => `id-${sha256(Buffer.from(id, 'utf16le')).slice(0, 32)}`;
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const manifestPath = disk => join(disk, 'manifest.json');
const recordPath = (disk, manifest, key) => join(disk, 'records', `${key}-${manifest.parts[key]}.json`);
const readPart = (disk, manifest, key) => readJson(recordPath(disk, manifest, key));
const emptyManifest = {version:2, revision:0, updatedAt:null, parts:{}};
const attachments = state => [state.data.tasks.tasks[0].files[0], state.data.notes.notes[0].files[0]];
const taskDataset = (bytes, {id = 'file', owner = 'task', name = 'sample.bin'} = {}) => ({
  version: 1, tasks: [{id: owner, files: [{id, name, type: 'application/octet-stream', data: bytes.toString('base64'), at: 0}]}],
});
const blobPath = (root, bytes, owner = 'task', file = 'file') => join(root, 'navigator-data', 'attachments', 'tasks', idPath(owner), idPath(file), sha256(bytes));

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'navigator-server-'));
  const processes = [];
  t.after(async () => {
    for (const {child, exited} of processes) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exited.catch(() => {});
    }
    await rm(root, {recursive: true, force: true});
  });
  for (const path of ['server.cjs', 'server.py', 'server-support']) {
    await cp(join(workspace, path), join(root, path), {recursive: true});
  }
  await writeFile(join(root, 'index.html'), '<!doctype html><title>Synthetic navigator fixture</title>');
  return {root, processes};
}

function launch(t, {root, processes, env = {...process.env, NAVIGATOR_VOICE_PORT:'', NAVIGATOR_VOICE_TOKEN:''}}, engine, port = '0') {
  const [exe, script] = engines[engine];
  const child = spawn(exe, [join(root, script), port], {cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true});
  let diagnostics = '';
  child.stderr.setEncoding('utf8').on('data', text => { diagnostics += text; });
  const exited = once(child, 'close');
  processes.push({child, exited});
  const ready = new Promise((resolve, reject) => {
    const lines = createInterface({input: child.stdout});
    lines.on('line', line => {
      const match = /^OPEN (http:\/\/127\.0\.0\.1:\d+)\/$/.exec(line);
      if (match) resolve(match[1]);
    });
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${engine} OPEN: ${diagnostics}`)), 5_000);
    exited.then(([code, signal]) => reject(new Error(`${engine} exited (${code}, ${signal}): ${diagnostics}`)), reject);
    t.after(() => clearTimeout(timer));
  });
  // Failed starts are also awaited via `exited`; handle both promises immediately.
  ready.catch(() => {});
  exited.catch(() => {});
  return {child, ready, exited};
}

async function start(t, fixture, engine, port) {
  const server = launch(t, fixture, engine, port);
  const origin = await server.ready;
  const runtime = JSON.parse(await readFile(join(fixture.root, 'navigator-data/runtime.json'), 'utf8'));
  return {...server, origin, runtime};
}

function api(server, path, {method = 'GET', body, headers = {}, authorized = method !== 'GET'} = {}) {
  return fetch(`${server.origin}/__navigator/${path}`, {
    method,
    headers: {...(authorized ? {Origin: server.origin, 'X-Navigator-Token': server.runtime.token} : {}),
      ...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...headers},
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5_000),
  });
}

async function json(response, status = 200) {
  assert.equal(response.status, status, await response.clone().text());
  assert.match(response.headers.get('cache-control'), /no-store/);
  const body = await response.json();
  if (status >= 400) assert.equal(typeof body.error, 'string');
  return body;
}

for (const engine of Object.keys(engines)) test(`${engine}: storage overview counts separate files and finds the last different version`, async t => {
  const server=await start(t,await fixture(t),engine);
  for(const [revision,changes] of [[0,{tasks:{version:1,tasks:[{id:'a'}],contacts:[{id:'p'}]}}],[1,{tasks:{version:1,tasks:[{id:'a'},{id:'b'}],contacts:[{id:'p'}]}}],[2,{notes:{notes:[{id:'n'}]}}]]){
    await json(await api(server,'state',{method:'PUT',body:{revision,changes}}));
  }
  const result=await json(await api(server,'storage-overview'));
  assert.equal(result.revision,3);
  assert.equal(result.files['tasks-active'].current.count,2);
  assert.equal(result.files['tasks-active'].previous.count,1);
  assert.match(result.files.contacts.current.path,/^records\/contacts-[a-f0-9]{64}\.json$/);
  assert.equal(result.files.contacts.previous,null);
  assert.equal(result.backups.find(row=>row.revision===2).counts.contacts,1);
  assert.equal(result.backups.find(row=>row.revision===2).counts['tasks-active'],2);
});

for (const engine of Object.keys(engines)) test(`${engine}: voice requires the same-origin token and is unavailable without configuration`, async t => {
  const server = await start(t, await fixture(t), engine);
  await json(await api(server, 'voice/transcribe', {method:'POST', authorized:false}), 403);
  await json(await api(server, 'voice/transcribe', {method:'POST'}), 503);
  assert.deepEqual(await json(await api(server, 'state')), initial);
});

for (const engine of Object.keys(engines)) test(`${engine}: voice validates WAV and never sends it to an incompatible or redirecting service`, async t => {
  const files = await fixture(t);
  const model = 'gigaam-v4-rnnt-streaming-fp32-320ms-v1';
  const secret = 'a'.repeat(64); // synthetic fixture only
  const requests = [];
  let mode = 'incompatible';
  const backend = createServer((req, res) => {
    requests.push([req.method,req.url]);
    if (req.url === '/health') {
      assert.equal(req.headers.authorization, undefined);
      return res.end(JSON.stringify({status:'ok'}));
    }
    if (mode === 'redirect') {res.writeHead(302,{Location:'/must-not-follow'}).end(); return;}
    const protocol = 'gigaam-v4-onnx/1';
    res.setHeader('X-Navigator-Voice-Protocol',protocol);
    if (req.url === '/v1/models') {
      assert.equal(req.headers.authorization,undefined);
      const nonce=req.headers['x-navigator-voice-nonce'];
      assert.match(nonce,/^[a-f0-9]{64}$/);
      const proof=mode==='compatible'?createHmac('sha256',secret).update(`${protocol}:${model}:${nonce}`).digest('hex'):'0'.repeat(64);
      return res.end(JSON.stringify({data:[{id:model}],proof}));
    }
    if (req.headers.authorization !== `Bearer ${secret}`) {res.writeHead(403).end(); return;}
    req.resume(); req.on('end',() => res.end(JSON.stringify({text:'Синтетический ответ'})));
  });
  t.after(() => {backend.closeAllConnections(); return new Promise(resolve => backend.close(resolve));});
  backend.listen(0,'127.0.0.1'); await once(backend,'listening');
  files.env = {...process.env, NAVIGATOR_LLAMA_PORT:String(backend.address().port), NAVIGATOR_VOICE_PORT:String(backend.address().port), NAVIGATOR_VOICE_TOKEN:secret};
  const navigator = await start(t,files,engine);
  const wav = Buffer.from('524946462600000057415645666d74201000000001000100803e0000007d00000200100064617461020000000000','hex');
  const upload = (body, headers = {}) => fetch(`${navigator.origin}/__navigator/voice/transcribe`, {
    method:'POST', body, headers:{Origin:navigator.origin, 'X-Navigator-Token':navigator.runtime.token, 'Content-Type':'audio/wav', ...headers},
    signal:AbortSignal.timeout(6000),
  });
  assert.deepEqual(requests, []);
  await json(await upload(wav, {Origin:'http://127.0.0.1:1'}), 403);
  await json(await upload(Buffer.alloc(640046)), 413);
  await json(await upload(Buffer.alloc(wav.length)), 400);
  assert.deepEqual(requests, []);
  await json(await upload(wav), 503);
  mode = 'redirect'; await json(await upload(wav), 503);
  assert.deepEqual(requests, [['GET','/v1/models'],['GET','/v1/models']]);
  mode = 'compatible';
  assert.deepEqual(await json(await upload(wav)), {text:'Синтетический ответ'});
  assert.deepEqual(requests.slice(2), [['GET','/v1/models'],['POST','/v1/audio/transcriptions']]);
  const beforeStatus = requests.length;
  await json(await api(navigator,'voice/status',{method:'POST',authorized:false}),403);
  assert.equal(requests.length, beforeStatus);
  assert.deepEqual(await json(await api(navigator,'voice/status',{method:'POST'})), {llama:'ready',gigaam:'available'});
  assert.deepEqual(requests.slice(beforeStatus).sort(), [['GET','/health'],['GET','/v1/models']]);
  const overrides = {'X-Navigator-Llama-Port':'0','X-Navigator-Voice-Port':String(backend.address().port)};
  assert.deepEqual(await json(await api(navigator,'voice/status',{method:'POST',headers:overrides})), {llama:'unconfigured',gigaam:'available'});
  await json(await api(navigator,'voice/status',{method:'POST',headers:{'X-Navigator-Voice-Port':'http://example.test'}}),400);
  await json(await upload(wav, {'X-Navigator-Voice-Port':new URL(navigator.origin).port}),400);
  assert.deepEqual(await json(await api(navigator,'state')), initial);
});

function raw(server, options) {
  return new Promise((resolve, reject) => {
    const req = rawRequest(server.origin, options, incoming => {
      incoming.resume();
      incoming.on('end', () => resolve(incoming.statusCode));
    });
    req.on('error', reject);
    req.setTimeout(5_000, () => req.destroy(new Error('Raw request timed out')));
    req.end();
  });
}

for (const engine of Object.keys(engines)) test(`${engine}: moves the complete legacy storage to a visible directory`, async t => {
  const files = await fixture(t);
  const legacy = join(files.root, '.navigator-data');
  const visible = join(files.root, 'navigator-data');
  const state = {...initial, revision: 1, updatedAt: '2026-12-08T10:00:00.000Z', data:{preferences:{example:true}}};
  await mkdir(join(legacy, 'backups'), {recursive:true});
  await writeFile(join(legacy, 'state.json'), JSON.stringify(state));
  await writeFile(join(legacy, 'backups', 'prior.json'), 'original backup');
  const server = launch(t, files, engine);
  const origin = await server.ready;
  assert.deepEqual(await json(await fetch(`${origin}/__navigator/state`)), state);
  assert.deepEqual(await readJson(join(visible, 'state.json')), state);
  assert.equal(await readFile(join(visible, 'backups', 'prior.json'), 'utf8'), 'original backup');
  await assert.rejects(stat(legacy), {code:'ENOENT'});
  for (const folder of ['navigator-data','.navigator-data']) {
    assert.equal((await fetch(`${origin}/${folder}/state.json`)).status, 404);
  }
  const runtime=await readJson(join(visible,'runtime.json'));
  await json(await api({origin,runtime}, 'stop', {method:'POST'}));
  assert.deepEqual(await server.exited, [0,null]);
  await mkdir(legacy);
  await writeFile(join(legacy,'state.json'), JSON.stringify(initial));
  const conflict=launch(t, files, engine);
  await assert.rejects(conflict.ready, /Both navigator-data and \.navigator-data exist/);
  assert.deepEqual(await readJson(join(legacy,'state.json')), initial);
  assert.deepEqual(await readJson(join(visible,'state.json')), state);
});

test('simultaneous cold starts on different HTTP ports have exactly one writer', {timeout: 10000}, async t => {
  const files = await fixture(t);
  const servers = [launch(t, files, 'node'), launch(t, files, 'python')];
  const open = await Promise.allSettled(servers.map(server => server.ready));
  assert.deepEqual(open.map(value => value.status).sort(), ['fulfilled', 'rejected']);
  const i = open.findIndex(value => value.status === 'fulfilled');
  const runtime = JSON.parse(await readFile(join(files.root, 'navigator-data/runtime.json'), 'utf8'));
  assert.equal(runtime.pid, servers[i].child.pid);
  assert.notEqual((await servers[1 - i].exited)[0], 0);
  const winner = {origin: open[i].value, runtime};
  assert.deepEqual(await json(await api(winner, 'state')), initial);
  await json(await api(winner, 'stop', {method: 'POST'}));
  assert.deepEqual(await servers[i].exited, [0, null]);
});

for (const engine of Object.keys(engines)) {
  test(`${engine}: switches task partitions together and reuses unchanged records across engines`, async t => {
    const files = await fixture(t);
    const disk = join(files.root, 'navigator-data');
    const server = await start(t, files, engine);
    const done = {id:'done',stage:'done',workStages:[{id:'work',status:'done',sessions:[{start:1,end:2}]}]};
    const waiting = {id:'waiting',stage:'done',workStages:[{id:'wait',status:'paused',sessions:[]}]};
    const cancelled = {id:'cancelled',stage:'cancelled'};
    const empty = {id:'empty',stage:'inbox',stageWorkflow:true,workStages:[]};
    const deleted = {id:'deleted',stage:'cancelled',deleted:true,workStages:[{id:'archived',status:'deleted',sessions:[]}]};
    const partial = {id:'partial',stage:'inbox',workStages:[{id:'archived',status:'deleted',sessions:[]}]};
    const ordered = [done, waiting, cancelled, empty, deleted, partial];
    const clicks = {frequent:12, occasional:2};
    const changes = {tasks:{version:1,projects:['Project'],contacts:[{id:'person'}],tasks:ordered},links:{links:[]},settings:{theme:'light'},'link-clicks':clicks};
    const first = await json(await api(server,'state',{method:'PUT',body:{revision:0,changes}}));
    const one = await readJson(manifestPath(disk));
    assert.equal(one.version,2);
    const status = await json(await api(server,'status'));
    assert.equal(status.revision,one.revision);
    assert.deepEqual(status.parts,one.parts);
    assert.deepEqual(await readPart(disk,one,'tasks-active'),[waiting,empty,partial]);
    assert.deepEqual(await readPart(disk,one,'tasks-closed'),[done,cancelled,deleted]);
    assert.deepEqual(await readPart(disk,one,'contacts'),changes.tasks.contacts);
    assert.deepEqual(await readPart(disk,one,'link-clicks'),clicks);
    assert.deepEqual(first.data.tasks.tasks,ordered);
    assert.equal((await fetch(`${server.origin}/navigator-data/records/tasks-active-${one.parts['tasks-active']}.json`)).status,404);
    await json(await api(server,'stop',{method:'POST'}));await server.exited;
    const other = await start(t,files,engine==='node'?'python':'node');
    assert.deepEqual((await json(await api(other,'state'))).data['link-clicks'],clicks);
    await json(await api(other,'state',{method:'PUT',body:{revision:1,changes:{settings:{theme:'dark'}}}}));
    const two = await readJson(manifestPath(disk));
    assert.notEqual(two.parts.settings,one.parts.settings);
    for(const key of Object.keys(one.parts).filter(key=>key!=='settings'))assert.equal(two.parts[key],one.parts[key],key);
    const reopened = {...done,workStages:[{...done.workStages[0],status:'running'}]};
    const changed = {tasks:{...changes.tasks,tasks:[reopened,waiting,cancelled]},'link-clicks':{}};
    const three = await json(await api(other,'state',{method:'PUT',body:{revision:2,changes:changed}}));
    const manifest = await readJson(manifestPath(disk));
    assert.deepEqual(await readPart(disk,manifest,'tasks-active'),[reopened,waiting]);
    assert.deepEqual(await readPart(disk,manifest,'tasks-closed'),[cancelled]);
    assert.deepEqual(three.data.tasks.tasks,changed.tasks.tasks);
    assert.deepEqual(three.data['link-clicks'],{});
    const {id} = (await json(await api(other,'backups'))).backups.find(b=>b.revision===1);
    assert.deepEqual(await json(await api(other,`backups/${id}`)),first);
    const restored = await json(await api(other,'restore',{method:'POST',body:{revision:3,id}}));
    assert.equal(restored.revision,4);assert.deepEqual(restored.data,first.data);
    await json(await api(other,'stop',{method:'POST'}));await other.exited;
    const current = await readJson(manifestPath(disk));
    const record = recordPath(disk,current,'tasks-closed');
    const original = await readFile(record);
    await writeFile(record,'[]');
    const broken = launch(t,files,engine);await assert.rejects(broken.ready);
    assert.deepEqual(await readJson(manifestPath(disk)),current);
    await writeFile(record,original);
    const recovered = await start(t,files,engine);
    assert.deepEqual(await json(await api(recovered,'state')),restored);
    await json(await api(recovered,'stop',{method:'POST'}));await recovered.exited;
    const stale = {...initial,data:{settings:{theme:'obsolete'}}};
    await writeFile(join(disk,'state.json'),JSON.stringify(stale));
    await rm(manifestPath(disk));
    const missing = launch(t,files,engine);
    await assert.rejects(missing.ready,/manifest is missing/i);
    assert.deepEqual(await readJson(join(disk,'state.json')),stale);
    await assert.rejects(stat(manifestPath(disk)),{code:'ENOENT'});
  });

  test(`${engine}: stores raw attachments in stable private paths while keeping portable JSON on the wire`, async t => {
    const files = await fixture(t);
    const server = await start(t, files, engine);
    const status = await json(await api(server, 'status'));
    assert.match(status.installationId, /^[a-f0-9]{32}$/);
    const taskBytes = Buffer.from([0, 255, 13, 10, 128, 42]);
    const noteBytes = Buffer.from([100, 200, 0, 255]);
    const changes = {
      tasks: {version: 1, tasks: [{id: 'CON', files: [{id: 'LPT1', name: '../synthetic.msg',
        type: 'application/octet-stream', data: taskBytes.toString('base64'), role: 'mail', mail: {subject: 'Проверка'}}]}]},
      notes: {format: 'relief-knowledge-v1', notes: [{id: 'NUL. /Заметка🧪',
        files: [{name: 'AUX', type: 'image/png', data: noteBytes.toString('base64')}]}]},
    };
    const saved = await json(await api(server, 'state', {method: 'PUT', body: {revision: 0, changes}}));
    assert.deepEqual(saved.data, changes);
    const disk = join(files.root, 'navigator-data');
    const taskHash = sha256(taskBytes), noteHash = sha256(noteBytes);
    const stored = await readJson(manifestPath(disk));
    const taskFile = (await readPart(disk, stored, 'tasks-active'))[0].files[0];
    const noteFile = (await readPart(disk, stored, 'notes')).notes[0].files[0];
    for (const [file, hash, bytes] of [[taskFile, taskHash, taskBytes], [noteFile, noteHash, noteBytes]]) {
      assert.equal(Object.hasOwn(file, 'data'), false);
      assert.deepEqual(file._navigatorBlob, {sha256: hash, size: bytes.length});
    }
    const task = join('attachments', 'tasks', idPath('CON'), idPath('LPT1'), taskHash);
    const note = join('attachments', 'notes', idPath('NUL. /Заметка🧪'), `legacy-${noteHash.slice(0, 32)}`, noteHash);
    assert.deepEqual(await readFile(join(disk, task)), taskBytes);
    assert.deepEqual(await readFile(join(disk, note)), noteBytes);
    if (process.platform !== 'win32') assert.equal((await stat(join(disk, task))).mode & 0o777, 0o600);
    assert.equal((await fetch(`${server.origin}/navigator-data/${task.replaceAll('\\', '/')}`)).status, 404);
    assert.deepEqual(await json(await api(server, 'state')), saved);
    const window = {};
    runInNewContext(await (await fetch(`${server.origin}/server-bootstrap.js`)).text(), {window});
    assert.deepEqual(JSON.parse(JSON.stringify(window.NavigatorServerBoot.state)), saved);
    await json(await api(server, 'backups', {method: 'POST'}));
    const {id} = (await json(await api(server, 'backups'))).backups.find(b => b.revision === 1);
    assert.deepEqual(await readJson(join(disk, 'backups', `${id}.json`)), stored);
    assert.deepEqual(await json(await api(server, `backups/${id}`)), saved);
    assert.equal(window.NavigatorServerBoot.installationId, status.installationId);
    assert.deepEqual(await readJson(join(disk, 'installation.json')), {installationId: status.installationId});
    assert.equal((await fetch(`${server.origin}/navigator-data/installation.json`)).status, 404);
  });

  test(`${engine}: does not silently change a malformed recorded installation identity`, async t => {
    const files = await fixture(t);
    const disk = join(files.root, 'navigator-data');
    const record = join(disk, 'installation.json');
    const corrupt = '{"installationId":"not an installation ID"}';
    await mkdir(disk);
    await writeFile(record, corrupt);
    const server = launch(t, files, engine);
    await assert.rejects(server.ready);
    assert.notEqual((await server.exited)[0], 0);
    assert.equal(await readFile(record, 'utf8'), corrupt);
    await assert.rejects(readFile(join(disk, 'runtime.json')), {code: 'ENOENT'});
  });

  test(`${engine}: another engine can read, edit and restore historical bytes after restart`, async t => {
    const other = engine === 'node' ? 'python' : 'node';
    const files = await fixture(t);
    const writer = await start(t, files, engine);
    const first = Buffer.from('old binary\0'), second = Buffer.from('new binary\0');
    const data = {tasks: taskDataset(first, {owner: '🐟 task', id: 'same-file'}),
      notes: {notes: [{id: 'note', files: [{name: 'empty', type: '', data: ''}]}]}};
    const original = await json(await api(writer, 'state', {method: 'PUT', body: {revision: 0, changes: data}}));
    const {installationId} = await json(await api(writer, 'status'));
    await json(await api(writer, 'stop', {method: 'POST'}));
    assert.deepEqual(await writer.exited, [0, null]);
    const reader = await start(t, files, other);
    assert.equal((await json(await api(reader, 'status'))).installationId, installationId);
    assert.deepEqual(await json(await api(reader, 'state')), original);
    const changes = {tasks: taskDataset(second, {owner: '🐟 task', id: 'same-file', name: 'renamed.bin'}), notes: {notes: []}};
    const updated = await json(await api(reader, 'state', {method: 'PUT', body: {revision: 1, changes}}));
    assert.deepEqual(updated.data, changes);
    assert.deepEqual(await readFile(blobPath(files.root, first, '🐟 task', 'same-file')), first);
    assert.deepEqual(await readFile(blobPath(files.root, second, '🐟 task', 'same-file')), second);
    const {id} = (await json(await api(reader, 'backups'))).backups.find(b => b.revision === 1);
    const exported = await json(await api(reader, `backups/${id}`));
    assert.deepEqual(exported, original);
    const restored = await json(await api(reader, 'restore', {method: 'POST', body: {revision: 2, id}}));
    assert.equal(restored.revision, 3);
    assert.deepEqual(restored.data, data);
    assert.equal((await json(await api(reader, 'status'))).installationId, installationId);

    const clean = await fixture(t);
    const importer = await start(t, clean, engine);
    assert.notEqual((await json(await api(importer, 'status'))).installationId, installationId);
    const imported = await json(await api(importer, 'restore', {method: 'POST', body: {revision: 0, data: exported.data}}));
    assert.deepEqual(imported.data, data);
    assert.deepEqual(await readFile(blobPath(clean.root, first, '🐟 task', 'same-file')), first);
  });

  test(`${engine}: reads old inline state and archives it without new inline payloads`, async t => {
    const files = await fixture(t);
    const disk = join(files.root, 'navigator-data');
    const statePath = join(disk, 'state.json');
    const historicId = '2001-01-01T000000001Z-aabbccddeeffaabb';
    const historic = join(disk, 'backups', `${historicId}.json`);
    const bytes = Buffer.from('legacy inline bytes');
    const legacy = {...initial, revision: 7, updatedAt: '2001-01-01T00:00:00.001Z', data: {tasks: taskDataset(bytes)}};
    await mkdir(join(disk, 'backups'), {recursive: true});
    await writeFile(statePath, JSON.stringify(legacy));
    await writeFile(historic, JSON.stringify({...legacy, revision: 6}));
    const server = await start(t, files, engine);
    assert.deepEqual(await readJson(statePath), legacy, 'startup must not rewrite legacy state');
    assert.deepEqual(await json(await api(server, 'state')), legacy);
    const active = await readPart(disk, await readJson(manifestPath(disk)), 'tasks-active');
    assert.equal(Object.hasOwn(active[0].files[0], 'data'), false);
    await json(await api(server, 'backups', {method: 'POST'}));
    const {id: snapshotId} = (await json(await api(server, 'backups'))).backups.find(b => b.revision === 7);
    const snapshot = await readJson(join(disk, 'backups', `${snapshotId}.json`));
    assert.equal(Object.hasOwn((await readPart(disk, snapshot, 'tasks-active'))[0].files[0], 'data'), false);
    const migrated = await json(await api(server, 'state', {method: 'PUT', body: {revision: 7, changes: {preferences: {theme: 'dark'}}}}));
    assert.equal(migrated.revision, 8);
    assert.deepEqual(migrated.data.tasks, legacy.data.tasks);
    assert.equal(Object.hasOwn((await readPart(disk, await readJson(manifestPath(disk)), 'tasks-active'))[0].files[0], 'data'), false);
    assert.deepEqual(await readFile(blobPath(files.root, bytes)), bytes);
    const restored = await json(await api(server, 'restore', {method: 'POST', body: {revision: 8, id: historicId}}));
    assert.deepEqual(restored.data, legacy.data);
    assert.equal(Object.hasOwn((await readPart(disk, await readJson(manifestPath(disk)), 'tasks-active'))[0].files[0], 'data'), false);
  });

  test(`${engine}: refuses request references, corrupt backup bytes and missing startup blobs`, async t => {
    const files = await fixture(t);
    const server = await start(t, files, engine);
    const statePath = manifestPath(join(files.root, 'navigator-data'));
    const bytes = Buffer.from('synthetic');
    const tasks = taskDataset(bytes);
    const put = (revision, tasks) => api(server, 'state', {method: 'PUT', body: {revision, changes: {tasks}}});
    const invalid = taskDataset(bytes);
    invalid.tasks[0].files[0].data = 'AAAA====';
    await json(await put(0, invalid), 400);
    const forged = taskDataset(bytes);
    delete forged.tasks[0].files[0].data;
    forged.tasks[0].files[0]._navigatorBlob = {sha256: sha256(bytes), size: bytes.length};
    await json(await put(0, forged), 400);
    assert.deepEqual(await readJson(statePath), emptyManifest);
    await json(await put(0, tasks));
    const diskPath = blobPath(files.root, bytes);
    const current = await json(await put(1, taskDataset(Buffer.from('unrelated'), {id: 'other-file'})));
    const {id} = (await json(await api(server, 'backups'))).backups.find(b => b.revision === 1);
    await writeFile(diskPath, Buffer.alloc(bytes.length, 42));
    await json(await api(server, `backups/${id}`), 500);
    await json(await api(server, 'restore', {method: 'POST', body: {revision: 2, id}}), 500);
    await json(await put(2, tasks), 500); // Never silently overwrite a corrupt immutable blob.
    assert.deepEqual(await json(await api(server, 'state')), current);
    assert.deepEqual(await readFile(diskPath), Buffer.alloc(bytes.length, 42));
    if (process.platform !== 'win32') {
      const aliasTarget = join(files.root, 'synthetic-symlink-target');
      await writeFile(aliasTarget, bytes);
      await rm(diskPath);
      await symlink(aliasTarget, diskPath);
      await json(await api(server, `backups/${id}`), 500);
      await rm(diskPath);
      await writeFile(diskPath, bytes);
    } else await writeFile(diskPath, bytes);
    const restored = await json(await api(server, 'restore', {method: 'POST', body: {revision: 2, id}}));
    assert.deepEqual(restored.data.tasks, tasks);
    await json(await api(server, 'stop', {method: 'POST'}));
    assert.deepEqual(await server.exited, [0, null]);
    const stored = await readFile(statePath);
    await rm(diskPath);
    const failed = launch(t, files, engine);
    await assert.rejects(failed.ready);
    assert.notEqual((await failed.exited)[0], 0);
    assert.deepEqual(await readFile(statePath), stored);
  });

  test(`${engine}: ephemeral loopback startup publishes the empty state`, async t => {
    const files = await fixture(t);
    const {origin, runtime, child} = await start(t, files, engine);
    assert.equal(runtime.engine, engine);
    assert.equal(runtime.pid, child.pid);
    assert.equal(runtime.port, Number(new URL(origin).port));
    assert.match(runtime.token, /^[a-f0-9]{64}$/);
    const response = await fetch(`${origin}/__navigator/state`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.deepEqual(await response.json(), initial);
    assert.deepEqual(await readJson(manifestPath(join(files.root, 'navigator-data'))), emptyManifest);
    if (process.platform !== 'win32') {
      for (const [file, mode] of [['', 0o700], ['manifest.json', 0o600], ['runtime.json', 0o600]]) {
        assert.equal((await stat(join(files.root, 'navigator-data', file))).mode & 0o777, mode);
      }
    }
  });

  test(`${engine}: optimistic updates preserve opaque datasets and archive previous revisions`, async t => {
    const server = await start(t, await fixture(t), engine);
    const tasks = {version: 1, tasks: [{id: 'synthetic'}], contacts: [{name: 'Пример'}], extra: true};
    const notes = {format: 'relief-knowledge-v1', records: []};
    const one = await json(await api(server, 'state', {method: 'PUT', body: {revision: 0, changes: {tasks, notes}}}));
    assert.equal(one.revision, 1);
    assert.equal(new Date(one.updatedAt).toISOString(), one.updatedAt);
    const update = changes => api(server, 'state', {method: 'PUT', body: {revision: 1, changes}});
    const competing = [{links: {groups: []}, settings: {density: 'small'}}, {reports: [], preferences: {theme: 'light'}}];
    const result = await Promise.all(competing.map(update));
    assert.deepEqual(result.map(r => r.status).sort(), [200, 409]);
    const index = result.findIndex(r => r.status === 200);
    const two = await json(result[index]);
    assert.equal(two.revision, 2);
    assert.deepEqual(two.data, {tasks, notes, ...competing[index]});
    await json(result[1 - index], 409);
    const unknown = {revision: 2, changes: {contacts: []}};
    await json(await api(server, 'state', {method: 'PUT', body: unknown}), 400);
    const invalid = {revision: 2, changes: {reports: {}}};
    await json(await api(server, 'state', {method: 'PUT', body: invalid}), 400);
    const {backups} = await json(await api(server, 'backups'));
    assert.deepEqual(backups.map(backup => backup.revision).sort(), [0, 1]);
    assert.deepEqual(await json(await api(server, `backups/${backups.find(b => b.revision === 0).id}`)), initial);
    assert.deepEqual(await json(await api(server, `backups/${backups.find(b => b.revision === 1).id}`)), one);
  });

  test(`${engine}: archive and restore replace datasets without rolling back the revision`, async t => {
    const server = await start(t, await fixture(t), engine);
    const change = await json(await api(server, 'state', {method: 'PUT', body: {revision: 0, changes: {reports: [{id: 'report'}]}}}));
    assert.deepEqual(await json(await api(server, 'backups', {method: 'POST'})), change);
    const {backups} = await json(await api(server, 'backups'));
    const id = backups.find(b => b.revision === 1).id;
    const imported = await json(await api(server, 'restore', {method: 'POST', body: {revision: 1, data: {links: {}}}}));
    assert.deepEqual(imported.data, {links: {}});
    await json(await api(server, 'restore', {method: 'POST', body: {revision: 1, id}}), 409);
    await json(await api(server, 'restore', {method: 'POST', body: {revision: 2, id, data: {}}}), 400);
    const restored = await json(await api(server, 'restore', {method: 'POST', body: {revision: 2, id}}));
    assert.equal(restored.revision, 3);
    assert.deepEqual(restored.data, change.data);
    const after = await json(await api(server, 'backups'));
    assert.deepEqual(after.backups.map(b => b.revision).sort(), [0, 1, 1, 2]);
  });

  test(`${engine}: validates origin, token, Host and the static allowlist; bootstrap serializes data as data`, async t => {
    const files = await fixture(t);
    for (const dir of ['data', 'backup', 'probe', 'tasks']) await mkdir(join(files.root, dir));
    for (const path of ['data/tasks-data.js', 'data/extra.js', 'backup/installed.html', 'probe/result.js', 'tasks/model.js', '.private.js']) {
      await writeFile(join(files.root, path), 'Synthetic static fixture');
    }
    const server = await start(t, files, engine);
    for (const path of ['/', '/index.html', '/backup/installed.html?check=1', '/data/tasks-data.js', '/tasks/model.js?v=11']) {
      assert.equal((await fetch(server.origin + path)).status, 200, path);
    }
    for (const path of ['/server.cjs', '/server.py', '/server-support/static.json', '/navigator-data/manifest.json', '/navigator-data/state.json', '/navigator-data/runtime.json', '/.private.js', '/data/extra.js', '/probe/result.js']) {
      assert.equal((await fetch(server.origin + path)).status, 404, path);
    }
    if (process.platform !== 'win32') {
      await symlink(join(files.root, 'navigator-data/runtime.json'), join(files.root, 'tasks/work-model.js'));
      assert.equal((await fetch(`${server.origin}/tasks/work-model.js`)).status, 404);
    }
    assert.equal(await raw(server, {path: '/', headers: {Host: 'example.invalid'}}), 403);
    for (const path of ['/tasks/../index.html', '/tasks/%2e%2e/index.html', '/tasks/%5cmodel.js', '//index.html']) {
      assert.equal(await raw(server, {path}), 400, path);
    }
    const maliciousAsText = '</script><script>window.unexpected=1</script>&\u2028\u2029';
    const body = {revision: 0, changes: {preferences: {text: maliciousAsText, ...JSON.parse('{"__proto__":{"synthetic":true}}')}}};
    const failed = {method: 'PUT', body};
    await json(await api(server, 'state', {...failed, authorized: false}), 403);
    await json(await api(server, 'state', {...failed, headers: {'X-Navigator-Token': 'invalid'}}), 403);
    await json(await api(server, 'state', {...failed, headers: {Origin: 'http://127.0.0.1:1'}}), 403);
    await json(await api(server, 'stop', {method: 'POST', authorized: false}), 403);
    const state = await json(await api(server, 'state', failed));
    const status = await json(await api(server, 'status'));
    assert.equal(status.revision, state.revision);
    assert.equal(status.updatedAt, state.updatedAt);
    assert.equal(status.pid, server.child.pid);
    assert.equal(status.engine, engine);
    assert.match(status.backendVersion, /^\d+\.\d+\.\d+$/);
    assert.match(status.backendReleasedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.equal(new Date(status.startedAt).toISOString(), status.startedAt);
    assert.equal(status.token, undefined);
    assert.equal(await raw(server, {path: '/server-bootstrap.js', headers: {'Sec-Fetch-Site': 'same-site'}}), 403);
    const bootstrap = await fetch(`${server.origin}/server-bootstrap.js`);
    assert.equal(bootstrap.status, 200);
    assert.match(bootstrap.headers.get('cache-control'), /no-store/);
    assert.equal(bootstrap.headers.get('access-control-allow-origin'), null);
    assert.equal(bootstrap.headers.get('cross-origin-resource-policy'), 'same-origin');
    const script = await bootstrap.text();
    assert.doesNotMatch(script, /[<>&\u2028\u2029]/);
    const window = {};
    runInNewContext(script, {window}, {timeout: 1000});
    assert.equal(window.unexpected, undefined);
    assert.equal(window.NavigatorServerBoot.token, server.runtime.token);
    assert.equal(window.NavigatorServerBoot.engine, engine);
    assert.equal(window.NavigatorServerBoot.backendVersion, status.backendVersion);
    assert.equal(window.NavigatorServerBoot.backendReleasedAt, status.backendReleasedAt);
    assert.deepEqual(JSON.parse(JSON.stringify(window.NavigatorServerBoot.state)), state);
  });

  test(`${engine}: a failed archive leaves the revision untouched and staged attachment bytes reusable`, async t => {
    const files = await fixture(t);
    const server = await start(t, files, engine);
    const folder = join(files.root, 'navigator-data/backups');
    await rename(folder, `${folder}-saved`);
    await writeFile(folder, 'Synthetic filesystem failure: not a directory');
    const bytes = Buffer.from('staged bytes');
    const body = {revision: 0, changes: {tasks: taskDataset(bytes)}};
    await json(await api(server, 'state', {method: 'PUT', body}), 500);
    assert.deepEqual(await json(await api(server, 'state')), initial);
    assert.deepEqual(await readJson(manifestPath(join(files.root, 'navigator-data'))), emptyManifest);
    const blob = blobPath(files.root, bytes);
    assert.deepEqual(await readFile(blob), bytes);
    const metadata = await stat(blob);
    await rm(folder);
    await rename(`${folder}-saved`, folder);
    const committed = await json(await api(server, 'state', {method: 'PUT', body}));
    assert.equal(committed.revision, 1);
    assert.deepEqual(committed.data, body.changes);
    assert.equal((await stat(blob)).mtimeMs, metadata.mtimeMs);
  });

  test(`${engine}: refuses to overwrite an unreadable state on startup`, {timeout: 10000}, async t => {
    const files = await fixture(t);
    const data = join(files.root, 'navigator-data');
    await mkdir(data);
    const path = join(data, 'state.json');
    await writeFile(path, '{"synthetic":');
    const failed = launch(t, files, engine);
    assert.notEqual((await failed.exited)[0], 0);
    await assert.rejects(failed.ready);
    assert.equal(await readFile(path, 'utf8'), '{"synthetic":');
    await assert.rejects(readFile(join(data, 'runtime.json')), {code: 'ENOENT'});
  });

  test(`${engine}: prevents a second engine writing the same directory and survives an unclean restart`, async t => {
    const files = await fixture(t);
    const other = engine === 'node' ? 'python' : 'node';
    const server = await start(t, files, engine);
    const contender = launch(t, files, other);
    assert.notEqual((await contender.exited)[0], 0);
    await assert.rejects(contender.ready);
    assert.deepEqual(JSON.parse(await readFile(join(files.root, 'navigator-data/runtime.json'), 'utf8')), server.runtime);
    const one = await json(await api(server, 'state', {method: 'PUT', body: {revision: 0, changes: {preferences: {keep: 'да'}}}}));
    server.child.kill('SIGKILL');
    await server.exited;
    const replacement = await start(t, files, other);
    assert.notEqual(replacement.runtime.token, server.runtime.token);
    assert.deepEqual(await json(await api(replacement, 'state')), one);
    assert.equal((await json(await api(replacement, 'backups'))).backups.length, 1);
    await json(await api(replacement, 'stop', {method: 'POST', headers: {'X-Navigator-Token': server.runtime.token}}), 403);
    await json(await api(replacement, 'stop', {method: 'POST'}));
    assert.deepEqual(await replacement.exited, [0, null]);
    await assert.rejects(readFile(join(files.root, 'navigator-data/runtime.json')), {code: 'ENOENT'});
  });
}
