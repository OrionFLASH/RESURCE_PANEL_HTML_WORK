import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { request as rawRequest } from 'node:http';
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

function launch(t, {root, processes}, engine, port = '0') {
  const [exe, script] = engines[engine];
  const child = spawn(exe, [join(root, script), port], {cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true});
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
  const runtime = JSON.parse(await readFile(join(fixture.root, '.navigator-data/runtime.json'), 'utf8'));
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

test('simultaneous cold starts on different HTTP ports have exactly one writer', {timeout: 10000}, async t => {
  const files = await fixture(t);
  const servers = [launch(t, files, 'node'), launch(t, files, 'python')];
  const open = await Promise.allSettled(servers.map(server => server.ready));
  assert.deepEqual(open.map(value => value.status).sort(), ['fulfilled', 'rejected']);
  const i = open.findIndex(value => value.status === 'fulfilled');
  const runtime = JSON.parse(await readFile(join(files.root, '.navigator-data/runtime.json'), 'utf8'));
  assert.equal(runtime.pid, servers[i].child.pid);
  assert.notEqual((await servers[1 - i].exited)[0], 0);
  const winner = {origin: open[i].value, runtime};
  assert.deepEqual(await json(await api(winner, 'state')), initial);
  await json(await api(winner, 'stop', {method: 'POST'}));
  assert.deepEqual(await servers[i].exited, [0, null]);
});

for (const engine of Object.keys(engines)) {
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
    assert.deepEqual(JSON.parse(await readFile(join(files.root, '.navigator-data/state.json'), 'utf8')), initial);
    if (process.platform !== 'win32') {
      for (const [file, mode] of [['', 0o700], ['state.json', 0o600], ['runtime.json', 0o600]]) {
        assert.equal((await stat(join(files.root, '.navigator-data', file))).mode & 0o777, mode);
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
    for (const path of ['/server.cjs', '/server.py', '/server-support/static.json', '/.navigator-data/state.json', '/.navigator-data/runtime.json', '/.private.js', '/data/extra.js', '/probe/result.js']) {
      assert.equal((await fetch(server.origin + path)).status, 404, path);
    }
    if (process.platform !== 'win32') {
      await symlink(join(files.root, '.navigator-data/runtime.json'), join(files.root, 'tasks/work-model.js'));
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
    assert.deepEqual(JSON.parse(JSON.stringify(window.NavigatorServerBoot.state)), state);
  });

  test(`${engine}: a failed archive write leaves the saved state untouched`, async t => {
    const files = await fixture(t);
    const server = await start(t, files, engine);
    const folder = join(files.root, '.navigator-data/backups');
    await rename(folder, `${folder}-saved`);
    await writeFile(folder, 'Synthetic filesystem failure: not a directory');
    await json(await api(server, 'state', {method: 'PUT', body: {revision: 0, changes: {reports: []}}}), 500);
    assert.deepEqual(await json(await api(server, 'state')), initial);
    assert.deepEqual(JSON.parse(await readFile(join(files.root, '.navigator-data/state.json'), 'utf8')), initial);
  });

  test(`${engine}: refuses to overwrite an unreadable state on startup`, {timeout: 10000}, async t => {
    const files = await fixture(t);
    const data = join(files.root, '.navigator-data');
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
    assert.deepEqual(JSON.parse(await readFile(join(files.root, '.navigator-data/runtime.json'), 'utf8')), server.runtime);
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
    await assert.rejects(readFile(join(files.root, '.navigator-data/runtime.json')), {code: 'ENOENT'});
  });
}
