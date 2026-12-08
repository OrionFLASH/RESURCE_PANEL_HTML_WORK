'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const host = '127.0.0.1';
const root = fs.realpathSync.native(__dirname);
const dataDir = path.join(root, '.navigator-data');
const backupDir = path.join(dataDir, 'backups');
const statePath = path.join(dataDir, 'state.json');
const runtimePath = path.join(dataDir, 'runtime.json');
const staticFiles = new Set(require('./server-support/static.json'));
const mime = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript'};
const keys = new Set(['tasks', 'notes', 'links', 'settings', 'reports', 'preferences']);
const backupId = /^\d{4}(?:-\d{2}){2}T\d{9}Z-[a-f0-9]{16}$/;
const maxBody = 128 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const api = '/__navigator/';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function fail(status, message) { throw new HttpError(status, message); }
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const revision = value => Number.isSafeInteger(value) && value >= 0;
const parse = bytes => JSON.parse(decoder.decode(bytes));
const hex = () => crypto.randomBytes(8).toString('hex');
const now = () => new Date().toISOString();

function validData(data) {
  if (!object(data) || !Object.entries(data).every(([key, value]) => keys.has(key) &&
    (key === 'reports' ? Array.isArray(value) : object(value)))) return false;
  return validValue(data, 0);
}

function validValue(value, depth) {
  if (depth > 100 || (typeof value === 'number' && !Number.isFinite(value))) return false;
  if (value && typeof value === 'object') {
    for (const child of Array.isArray(value) ? value : Object.values(value)) {
      if (!validValue(child, depth + 1)) return false;
    }
  }
  return true;
}

function readState(file = statePath) {
  const state = parse(fs.readFileSync(file));
  if (!object(state) || state.version !== 1 || !revision(state.revision) || !validData(state.data) ||
      !(state.updatedAt === null || (typeof state.updatedAt === 'string' &&
        /^\d{4}-\d\d-\d\dT/.test(state.updatedAt) && Number.isFinite(Date.parse(state.updatedAt))))) {
    throw new Error('Invalid Navigator state document');
  }
  return {version: 1, revision: state.revision, updatedAt: state.updatedAt, data: state.data};
}

function syncDirectory(dir) {
  if (process.platform === 'win32') return; // File contents are still flushed before rename.
  const fd = fs.openSync(dir, 'r');
  try { fs.fsyncSync(fd); } catch (error) {
    if (!['EINVAL', 'ENOTSUP'].includes(error.code)) throw error;
  } finally { fs.closeSync(fd); }
}

function samePath(a, b) { return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b; }

function makePrivateDirectory(dir) {
  try { fs.mkdirSync(dir, {mode: 0o700}); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (!fs.lstatSync(dir).isDirectory() || !samePath(fs.realpathSync.native(dir), dir)) {
    throw new Error('Navigator data directory must not be redirected');
  }
  syncDirectory(path.dirname(dir));
}

function writeJson(file, value) {
  const dir = path.dirname(file);
  const temporary = path.join(dir, `.tmp-${process.pid}-${hex()}`);
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, `${JSON.stringify(value)}\n`, 'utf8');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
    syncDirectory(dir);
  } finally {
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function initialize() {
  makePrivateDirectory(dataDir);
  makePrivateDirectory(backupDir);
  try { readState(); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    writeJson(statePath, {version: 1, revision: 0, updatedAt: null, data: {}});
  }
}

function archive(state) {
  const stamp = now().replace(/[:.]/g, '');
  writeJson(path.join(backupDir, `${stamp}-${hex()}.json`), state);
}

function archived(id) {
  if (typeof id !== 'string' || id.length !== 38 || !backupId.test(id)) fail(404, 'Backup not found');
  const file = path.join(backupDir, `${id}.json`);
  try {
    if (!fs.lstatSync(file).isFile()) fail(404, 'Backup not found');
    return readState(file);
  } catch (error) {
    if (error.code === 'ENOENT') fail(404, 'Backup not found');
    throw error;
  }
}

function backups() {
  const files = fs.readdirSync(backupDir, {withFileTypes: true});
  return files.filter(file => file.isFile() && file.name.endsWith('.json') && backupId.test(file.name.slice(0, -5)))
    .map(file => file.name.slice(0, -5)).sort().reverse().map(id => {
      const {revision, updatedAt} = archived(id);
      return {id, updatedAt, revision};
    });
}

function commit(previous, data) {
  if (!validData(data)) fail(400, 'Invalid Navigator datasets');
  if (previous.revision === Number.MAX_SAFE_INTEGER) fail(409, 'Navigator revision limit reached');
  const state = {version: 1, revision: previous.revision + 1, updatedAt: now(), data};
  archive(previous);
  writeJson(statePath, state);
  return state;
}

function header(req, name) {
  const values = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i].toLowerCase() === name) values.push(req.rawHeaders[i + 1]);
  }
  if (values.length > 1) fail(400, `Duplicate ${name} header`);
  return values[0];
}

function requestPath(req) {
  const raw = req.url.split('?', 1)[0];
  let decoded;
  try { decoded = decodeURIComponent(raw); } catch { fail(400, 'Invalid request path'); }
  if (!decoded.startsWith('/') || /[^A-Za-z0-9_./-]/.test(decoded) || decoded.includes('//') ||
      decoded.split('/').some(part => part === '.' || part === '..')) fail(400, 'Invalid request path');
  return decoded;
}

async function body(req) {
  if (header(req, 'transfer-encoding') !== undefined) fail(400, 'Content-Length is required');
  if ((header(req, 'content-type') || '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    fail(415, 'Content-Type must be application/json');
  }
  const size = header(req, 'content-length');
  if (!size || !/^\d+$/.test(size)) fail(400, 'Content-Length is required');
  if (Number(size) > maxBody) fail(413, 'JSON body is too large');
  let data;
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    data = parse(Buffer.concat(chunks));
  } catch { fail(400, 'Invalid JSON body'); }
  if (!object(data)) fail(400, 'Expected a JSON object');
  return data;
}

function send(res, status, content, type = 'application/json', head = false) {
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(type === 'application/json' ? JSON.stringify(content) : content);
  res.writeHead(status, {
    'Content-Type': `${type}; charset=utf-8`, 'Content-Length': bytes.length, 'Connection': 'close',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN',
  });
  res.end(head ? undefined : bytes);
}

function serveStatic(res, file, head) {
  if (!staticFiles.has(file)) fail(404, 'Not found');
  const disk = path.join(root, file);
  let bytes;
  try {
    if (!samePath(fs.realpathSync.native(disk), disk) || !fs.statSync(disk).isFile()) fail(404, 'Not found');
    bytes = fs.readFileSync(disk);
  } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') fail(404, 'Not found'); throw error; }
  send(res, 200, bytes, mime[path.extname(file)], head);
}

function bootstrap(state, status, token) {
  // Parse from a string rather than using an object literal: keys such as __proto__ stay data.
  const escaped = JSON.stringify(JSON.stringify({state, ...status, token})).replace(/[<>&\u2028\u2029]/g,
    char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `window.NavigatorServerBoot=JSON.parse(${escaped});\n`;
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({host, port, exclusive: true}, () => { server.removeListener('error', reject); resolve(); });
  });
}

async function main() {
  const arg = process.argv[2] ?? '8765';
  if (process.argv.length > 3 || !/^\d{1,5}$/.test(arg) || Number(arg) > 65535) {
    throw new Error('Usage: node server.cjs [port 0–65535]');
  }
  const requested = Number(arg);
  const token = crypto.randomBytes(32).toString('hex');
  const startedAt = now();
  let port, origin, stopping = false, ready = false;
  const engine = 'node';
  const status = state => ({engine, pid: process.pid, startedAt, port, origin, revision: state.revision, updatedAt: state.updatedAt});
  const server = http.createServer({requestTimeout: 15_000, headersTimeout: 5_000}, async (req, res) => {
    const head = req.method === 'HEAD';
    try {
      if (!ready || stopping) fail(503, 'Navigator server is not available');
      const authority = header(req, 'host');
      if (authority !== `${host}:${port}` && !(port === 80 && authority === host)) fail(403, 'Loopback Host is required');
      const source = header(req, 'origin');
      const site = header(req, 'sec-fetch-site');
      if ((source !== undefined && source !== origin) || (site !== undefined && site !== 'same-origin' && site !== 'none')) {
        fail(403, 'Cross-origin requests are not allowed');
      }
      const url = requestPath(req);
      const read = req.method === 'GET' || head;
      if (url === '/server-bootstrap.js') {
        if (!read) fail(405, 'Method not allowed');
        const state = readState();
        return send(res, 200, bootstrap(state, status(state), token), 'text/javascript', head);
      }
      if (!url.startsWith(api)) {
        if (!read) fail(405, 'Method not allowed');
        return serveStatic(res, url === '/' ? 'index.html' : url.slice(1), head);
      }
      const route = url.slice(api.length);
      if (read) {
        if (route === 'state') return send(res, 200, readState(), undefined, head);
        if (route === 'status') return send(res, 200, status(readState()), undefined, head);
        if (route === 'backups') return send(res, 200, {backups: backups()}, undefined, head);
        if (route.startsWith('backups/')) return send(res, 200, archived(route.slice(8)), undefined, head);
        if (route === 'restore' || route === 'stop') fail(405, 'Method not allowed');
        fail(404, 'Not found');
      }
      const change = req.method === 'PUT' && route === 'state';
      const restore = req.method === 'POST' && route === 'restore';
      const snapshot = req.method === 'POST' && route === 'backups';
      const stop = req.method === 'POST' && route === 'stop';
      if (!change && !restore && !snapshot && !stop) fail(405, 'Method not allowed');
      const supplied = header(req, 'x-navigator-token');
      if (source !== origin || !supplied || supplied.length !== 64 || !/^[a-f0-9]{64}$/.test(supplied) ||
          !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(token))) fail(403, 'Origin and token are required');
      if (change || restore) {
        const input = await body(req);
        if (stopping) fail(503, 'Navigator server is stopping');
        if (!revision(input.revision)) fail(400, 'Invalid revision');
        const current = readState();
        if (input.revision !== current.revision) fail(409, 'Stale revision');
        // No asynchronous work from the revision check through writing the new state.
        if (change) {
          if (!validData(input.changes)) fail(400, 'Invalid Navigator datasets');
          return send(res, 200, commit(current, {...current.data, ...input.changes}));
        }
        if (owns(input, 'id') === owns(input, 'data')) fail(400, 'Supply exactly one of id and data');
        return send(res, 200, commit(current, owns(input, 'id') ? archived(input.id).data : input.data));
      }
      const current = readState();
      if (snapshot) archive(current);
      if (stop) { stopping = true; res.once('finish', close); }
      send(res, 200, current);
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(`Navigator request failed: ${error.code || error.name}`);
      if (!res.destroyed && !res.headersSent) {
        send(res, error.status || 500, {error: error instanceof HttpError ? error.message : 'Navigator storage error'}, undefined, head);
      }
    }
  });
  // Both engines hold the same kernel lock for this canonical workspace. Unlike a PID file,
  // the lock disappears after a crash and cannot be stolen during a simultaneous cold start.
  const info = fs.statSync(root, {bigint: true});
  const identity = process.platform === 'win32' ? root.replace(/\\/g, '/').toLowerCase() : `${info.dev}:${info.ino}`;
  const lockPort = 10000 + crypto.createHash('sha256').update(identity).digest().readUInt16BE(0) % 20000;
  const guard = requested === lockPort ? null : net.createServer(socket => socket.destroy());
  let ownedRuntime = false;

  function close() {
    ready = false;
    stopping = true;
    if (ownedRuntime) {
      ownedRuntime = false;
      try {
        if (parse(fs.readFileSync(runtimePath)).token === token) fs.unlinkSync(runtimePath);
      } catch (error) {
        if (error.code !== 'ENOENT') console.error('Navigator could not remove the runtime record');
      }
    }
    server.close(() => guard?.close());
    server.closeIdleConnections?.();
  }

  try {
    try { await listen(guard || server, lockPort); } catch (error) {
      throw new Error(`Workspace is already running or its loopback lock port ${lockPort} is unavailable (${error.code})`);
    }
    if (guard) await listen(server, requested);
    port = server.address().port;
    origin = `http://${host}${port === 80 ? '' : `:${port}`}`;
    initialize();
    writeJson(runtimePath, {port, token, pid: process.pid, engine});
    ownedRuntime = true;
    ready = true;
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
    console.log(`OPEN http://${host}:${port}/`);
  } catch (error) {
    close();
    throw error;
  }
}

main().catch(error => { console.error(`Navigator: ${error.message}`); process.exitCode = 1; });
