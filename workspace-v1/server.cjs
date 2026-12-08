'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const host = '127.0.0.1';
const root = fs.realpathSync.native(__dirname);
const dataDir = path.join(root, 'navigator-data');
const legacyDataDir = path.join(root, '.navigator-data');
const backupDir = path.join(dataDir, 'backups');
const attachmentDir = path.join(dataDir, 'attachments');
const statePath = path.join(dataDir, 'state.json');
const installationPath = path.join(dataDir, 'installation.json');
const runtimePath = path.join(dataDir, 'runtime.json');
const staticFiles = new Set(require('./server-support/static.json'));
const mime = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript'};
const keys = new Set(['tasks', 'notes', 'links', 'settings', 'reports', 'preferences']);
const backupId = /^\d{4}(?:-\d{2}){2}T\d{9}Z-[a-f0-9]{16}$/;
const maxBody = 128 * 1024 * 1024;
const maxBlob = maxBody / 4 * 3;
const blobKey = '_navigatorBlob';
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

function readLocalJson(file) {
  if (!fs.lstatSync(file).isFile() || !samePath(fs.realpathSync.native(file), file)) {
    throw new Error('Navigator document must be a regular local file');
  }
  return parse(fs.readFileSync(file));
}

function readState(file = statePath) {
  const state = readLocalJson(file);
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
function requirePrivateDirectory(dir) {
  if (!fs.lstatSync(dir).isDirectory() || !samePath(fs.realpathSync.native(dir), dir)) {
    throw new Error('Navigator data directory must not be redirected');
  }
}

function makePrivateDirectory(dir) {
  try { fs.mkdirSync(dir, {mode: 0o700}); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  requirePrivateDirectory(dir);
  syncDirectory(path.dirname(dir));
}

function durableReplace(file, bytes) {
  const dir = path.dirname(file);
  const temporary = path.join(dir, `.tmp-${process.pid}-${hex()}`);
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
    syncDirectory(dir);
  } finally {
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function writeJson(file, value) { durableReplace(file, `${JSON.stringify(value)}\n`); }

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
// UTF-16LE code units match Python's surrogatepass encoding even for older imported IDs.
const safeId = id => `id-${sha256(Buffer.from(id, 'utf16le')).slice(0, 32)}`;
const isId = id => typeof id === 'string' && id.length > 0;
const replaceField = (file, before, after, value) => Object.fromEntries(
  Object.entries(file).map(([key, field]) => key === before ? [after, value] : [key, field]));

function blobPath(kind, ownerId, fileId, digest, create = false) {
  requirePrivateDirectory(dataDir);
  const file = fileId === undefined ? `legacy-${digest.slice(0, 32)}` : safeId(fileId);
  let dir = attachmentDir;
  for (const segment of ['', kind, safeId(ownerId), file]) {
    if (segment) dir = path.join(dir, segment);
    (create ? makePrivateDirectory : requirePrivateDirectory)(dir);
  }
  return path.join(dir, digest);
}

function readBlob(file, ref) {
  if (!fs.lstatSync(file).isFile() || !samePath(fs.realpathSync.native(file), file)) {
    throw new Error('Navigator attachment must be a regular local file');
  }
  const {O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0} = fs.constants;
  const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.nlink > 1 || info.size !== ref.size) throw new Error('Invalid Navigator attachment file');
    const bytes = fs.readFileSync(fd);
    if (bytes.length !== ref.size || sha256(bytes) !== ref.sha256) throw new Error('Invalid Navigator attachment checksum');
    return bytes;
  } finally { fs.closeSync(fd); }
}

function keepBlob(kind, ownerId, fileId, bytes) {
  const ref = {sha256: sha256(bytes), size: bytes.length};
  const disk = blobPath(kind, ownerId, fileId, ref.sha256, true);
  // The workspace lock and transaction serialize writers. Never replace an existing blob.
  if (fs.lstatSync(disk, {throwIfNoEntry: false})) {
    readBlob(disk, ref);
    syncDirectory(path.dirname(disk));
  } else durableReplace(disk, bytes);
  return ref;
}

function transformAttachments(data, mode) {
  const invalid = () => {
    if (mode === 'input') fail(400, 'Invalid Navigator attachment');
    throw new Error('Invalid Navigator attachment metadata');
  };
  const result = {...data};
  for (const kind of ['tasks', 'notes']) {
    const dataset = data[kind];
    if (!Array.isArray(dataset?.[kind])) continue;
    result[kind] = {...dataset, [kind]: dataset[kind].map(owner => {
      if (!object(owner) || !Array.isArray(owner.files)) return owner;
      return {...owner, files: owner.files.map(file => {
        if (!object(file)) return file;
        const hasRef = owns(file, blobKey), hasData = owns(file, 'data');
        if (!hasRef && !hasData) return file;
        if (!hasRef && (mode === 'wire' || mode === 'verify')) return file; // Older inline state is readable.
        if (!isId(owner.id) || (owns(file, 'id') && !isId(file.id))) invalid();
        if (hasRef) {
          const ref = file[blobKey];
          if (mode === 'input' || hasData || !object(ref) || Object.keys(ref).length !== 2 ||
              typeof ref.sha256 !== 'string' || ref.sha256.length !== 64 || !/^[a-f0-9]{64}$/.test(ref.sha256) ||
              !revision(ref.size) || ref.size > maxBlob) invalid();
          const bytes = readBlob(blobPath(kind, owner.id, file.id, ref.sha256), ref);
          return mode === 'wire' ? replaceField(file, blobKey, 'data', bytes.toString('base64')) : file;
        }
        const encoded = file.data;
        if (typeof encoded !== 'string' || encoded.length > maxBody || encoded.length % 4 ||
            /[^A-Za-z0-9+/=]/.test(encoded)) invalid();
        const padding = encoded.indexOf('=');
        if (padding !== -1 && !['=', '=='].includes(encoded.slice(padding))) invalid();
        const ref = keepBlob(kind, owner.id, file.id, Buffer.from(encoded, 'base64'));
        return replaceField(file, 'data', blobKey, ref);
      })};
    })};
  }
  return result;
}

function toWire(state) { return {...state, data: transformAttachments(state.data, 'wire')}; }

function initialize() {
  // Run under the workspace lock, before creating any new storage.
  if (fs.lstatSync(legacyDataDir, {throwIfNoEntry:false})) {
    requirePrivateDirectory(legacyDataDir);
    if (fs.lstatSync(dataDir, {throwIfNoEntry:false})) throw new Error('Both navigator-data and .navigator-data exist; no database was selected or overwritten.');
    fs.renameSync(legacyDataDir, dataDir);
    syncDirectory(root);
  }
  makePrivateDirectory(dataDir);
  makePrivateDirectory(backupDir);
  let state;
  try { state = readState(); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    writeJson(statePath, {version: 1, revision: 0, updatedAt: null, data: {}});
    return;
  }
  // Missing blobs must fail startup, never be mistaken for an absent state.json.
  transformAttachments(state.data, 'verify');
}

function loadInstallationId() {
  let record;
  try { record = readLocalJson(installationPath); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    record = {installationId: crypto.randomBytes(16).toString('hex')};
    writeJson(installationPath, record);
  }
  const id = record?.installationId;
  if (typeof id !== 'string' || id.length !== 32 || !/^[a-f0-9]{32}$/.test(id)) {
    throw new Error('Invalid Navigator installation record');
  }
  return id;
}

function archive(stored) {
  requirePrivateDirectory(backupDir);
  const stamp = now().replace(/[:.]/g, '');
  writeJson(path.join(backupDir, `${stamp}-${hex()}.json`), stored);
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

function commit(previous, data, {merge = false, stored = false} = {}) {
  if (!validData(data)) fail(400, 'Invalid Navigator datasets');
  if (previous.revision === Number.MAX_SAFE_INTEGER) fail(409, 'Navigator revision limit reached');
  const next = transformAttachments(data, stored ? 'disk' : 'input');
  const prior = {...previous, data: transformAttachments(previous.data, 'disk')};
  const state = {version: 1, revision: previous.revision + 1, updatedAt: now(), data: merge ? {...prior.data, ...next} : next};
  const wire = toWire(state);
  archive(prior);
  writeJson(statePath, state);
  return wire;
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
  let port, origin, installationId, stopping = false, ready = false;
  const engine = 'node';
  const status = state => ({engine, pid: process.pid, startedAt, port, origin, installationId,
    revision: state.revision, updatedAt: state.updatedAt});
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
        const state = toWire(readState());
        return send(res, 200, bootstrap(state, status(state), token), 'text/javascript', head);
      }
      if (!url.startsWith(api)) {
        if (!read) fail(405, 'Method not allowed');
        return serveStatic(res, url === '/' ? 'index.html' : url.slice(1), head);
      }
      const route = url.slice(api.length);
      if (read) {
        if (route === 'state') return send(res, 200, toWire(readState()), undefined, head);
        if (route === 'status') return send(res, 200, status(readState()), undefined, head);
        if (route === 'backups') return send(res, 200, {backups: backups()}, undefined, head);
        if (route.startsWith('backups/')) return send(res, 200, toWire(archived(route.slice(8))), undefined, head);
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
          return send(res, 200, commit(current, input.changes, {merge: true}));
        }
        if (owns(input, 'id') === owns(input, 'data')) fail(400, 'Supply exactly one of id and data');
        const stored = owns(input, 'id');
        return send(res, 200, commit(current, stored ? archived(input.id).data : input.data, {stored}));
      }
      const current = readState();
      const wire = toWire(current);
      if (snapshot) archive({...current, data: transformAttachments(current.data, 'disk')});
      if (stop) { stopping = true; res.once('finish', close); }
      send(res, 200, wire);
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
    installationId = loadInstallationId();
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
