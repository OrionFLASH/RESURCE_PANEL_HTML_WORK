'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const {isDeepStrictEqual} = require('node:util');

const host = '127.0.0.1';
const root = fs.realpathSync.native(__dirname);
const dataDir = path.join(root, 'navigator-data');
const legacyDataDir = path.join(root, '.navigator-data');
const backupDir = path.join(dataDir, 'backups');
const attachmentDir = path.join(dataDir, 'attachments');
const statePath = path.join(dataDir, 'state.json');
const manifestPath = path.join(dataDir, 'manifest.json');
const recordsDir = path.join(dataDir, 'records');
const installationPath = path.join(dataDir, 'installation.json');
const runtimePath = path.join(dataDir, 'runtime.json');
const staticFiles = new Set(require('./server-support/static.json'));
const {version: backendVersion, releasedAt: backendReleasedAt} = require('./server-support/version.json');
const mime = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript'};
const keys = new Set(['tasks', 'notes', 'links', 'settings', 'reports', 'preferences', 'link-clicks']);
const taskParts = ['tasks-active', 'tasks-closed', 'task-order'];
const partKeys = new Set([...keys].filter(key => key !== 'tasks').concat('tasks-meta', 'contacts', taskParts));
const backupId = /^\d{4}(?:-\d{2}){2}T\d{9}Z-[a-f0-9]{16}$/;
const maxBody = 128 * 1024 * 1024;
const maxBlob = maxBody / 4 * 3;
const maxManifest = 16 * 1024;
// Python can escape a two-byte UTF-8 code point as six ASCII bytes.
const maxRecord = 3 * maxBody + 1;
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
const json = value => Buffer.from(JSON.stringify(value));
const timestamp = value => value === null || (typeof value === 'string' &&
  /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value)));
const hex = () => crypto.randomBytes(8).toString('hex');
const now = () => new Date().toISOString();

function validData(data) {
  if (!object(data) || !Object.entries(data).every(([key, value]) => keys.has(key) &&
    (key === 'reports' ? Array.isArray(value) : object(value)) &&
    (key !== 'link-clicks' || Object.values(value).every(revision)))) return false;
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

function readLocalBytes(file, max = Infinity) {
  if (!fs.lstatSync(file).isFile() || !samePath(fs.realpathSync.native(file), file)) {
    throw new Error('Navigator document must be a regular local file');
  }
  const {O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0} = fs.constants;
  const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.size > max) throw new Error('Invalid Navigator document size or type');
    // Read only the size we checked, even if a damaged file grows during the read.
    const bytes = Buffer.allocUnsafe(info.size);
    for (let offset = 0; offset < bytes.length;) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) throw new Error('Navigator document changed while reading');
      offset += count;
    }
    if (fs.readSync(fd, Buffer.allocUnsafe(1), 0, 1, null)) throw new Error('Navigator document changed while reading');
    return bytes;
  } finally { fs.closeSync(fd); }
}

function readLocalJson(file, max) { return parse(readLocalBytes(file, max)); }

function legacyState(state) {
  if (!object(state) || state.version !== 1 || !revision(state.revision) || !validData(state.data) || !timestamp(state.updatedAt)) {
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
function validateManifest(manifest) {
  if (!object(manifest) || manifest.version !== 2 || !revision(manifest.revision) || !timestamp(manifest.updatedAt) ||
      !object(manifest.parts) || Object.keys(manifest).length !== 4 ||
      !Object.entries(manifest.parts).every(([key, digest]) => partKeys.has(key) && typeof digest === 'string' &&
        digest.length === 64 && /^[a-f0-9]{64}$/.test(digest))) {
    throw new Error('Invalid Navigator manifest');
  }
  const {parts} = manifest;
  const taskCount = taskParts.filter(key => owns(parts, key)).length;
  if ((taskCount !== 0 && taskCount !== taskParts.length) ||
      ((taskCount || owns(parts, 'contacts')) && !owns(parts, 'tasks-meta'))) {
    throw new Error('Invalid Navigator manifest layout');
  }
  return manifest;
}

const terminal = status => status === 'done' || status === 'cancelled';
function closedTask(task) {
  if (!object(task)) return false;
  if (task.deleted === true) return true;
  // Match work-model.js: an empty managed workflow is not closed.
  if (task.stageWorkflow !== true && !task.startDate && !task.workStages) return terminal(task.stage);
  if (!Array.isArray(task.workStages)) return false;
  const stages = task.workStages.filter(stage => stage?.status !== 'deleted');
  return stages.length > 0 && stages.every(stage => object(stage) && terminal(stage.status));
}

function splitParts(data) {
  const parts = Object.create(null);
  for (const [key, value] of Object.entries(data)) {
    if (key !== 'tasks') {
      parts[key] = value;
      continue;
    }
    const meta = {...value};
    parts['tasks-meta'] = meta;
    if (Array.isArray(value.tasks)) {
      delete meta.tasks;
      const active = [], closed = [], order = [];
      for (const task of value.tasks) {
        const terminal = closedTask(task);
        (terminal ? closed : active).push(task);
        order.push(terminal ? 1 : 0);
      }
      parts['tasks-active'] = active;
      parts['tasks-closed'] = closed;
      parts['task-order'] = order;
    }
    if (Array.isArray(value.contacts)) {
      delete meta.contacts;
      parts.contacts = value.contacts;
    }
  }
  return parts;
}

function joinParts(manifest, parts) {
  const invalid = () => { throw new Error('Invalid Navigator record layout'); };
  const data = {};
  const splitTasks = owns(parts, 'tasks-active');
  const splitContacts = owns(parts, 'contacts');
  for (const [key, value] of Object.entries(parts)) {
    if (key === 'tasks-meta') {
      if (!object(value) || Array.isArray(value.tasks) || Array.isArray(value.contacts)) invalid();
      const tasks = {...value};
      if (splitTasks) {
        const {'tasks-active': active, 'tasks-closed': closed, 'task-order': order} = parts;
        if (owns(value, 'tasks') || ![active, closed, order].every(Array.isArray)) invalid();
        if (order.length !== active.length + closed.length) invalid();
        let a = 0, c = 0;
        tasks.tasks = order.map(marker => {
          if (marker === 0 && a < active.length) return active[a++];
          if (marker === 1 && c < closed.length) return closed[c++];
          return invalid();
        });
      }
      if (splitContacts) {
        if (owns(value, 'contacts') || !Array.isArray(parts.contacts)) invalid();
        tasks.contacts = parts.contacts;
      }
      data.tasks = tasks;
    } else if (keys.has(key)) data[key] = value;
  }
  if (!validData(data)) invalid();
  return {version: 1, revision: manifest.revision, updatedAt: manifest.updatedAt, data};
}

const recordPath = (key, digest) => path.join(recordsDir, `${key}-${digest}.json`);
function readRecord(key, digest) {
  const bytes = readLocalBytes(recordPath(key, digest), maxRecord);
  if (sha256(bytes) !== digest) throw new Error('Invalid Navigator record checksum');
  return parse(bytes);
}

function readSnapshot(manifest) {
  const refs = Object.entries(manifest.parts);
  if (refs.length) requirePrivateDirectory(recordsDir);
  const parts = Object.create(null);
  for (const [key, digest] of refs) parts[key] = readRecord(key, digest);
  return {manifest, parts, state: joinParts(manifest, parts)};
}

function currentSnapshot() {
  return readSnapshot(validateManifest(readLocalJson(manifestPath, maxManifest)));
}

function stageSnapshot(state, reusable = []) {
  requirePrivateDirectory(recordsDir);
  const manifest = {version: 2, revision: state.revision, updatedAt: state.updatedAt, parts: {}};
  const parts = Object.create(null);
  for (const [key, value] of Object.entries(splitParts(state.data))) {
    const old = reusable.find(snapshot => snapshot.parts && owns(snapshot.parts, key) &&
      isDeepStrictEqual(snapshot.parts[key], value));
    if (old) {
      manifest.parts[key] = old.manifest.parts[key];
      parts[key] = old.parts[key];
      continue;
    }
    const bytes = Buffer.from(`${JSON.stringify(value)}\n`);
    if (bytes.length > maxRecord) throw new Error('Navigator record is too large');
    const digest = sha256(bytes);
    const file = recordPath(key, digest);
    // The workspace lock and synchronous transaction serialize all writers.
    const exists = fs.lstatSync(file, {throwIfNoEntry: false});
    if (!exists) durableReplace(file, bytes);
    parts[key] = readRecord(key, digest);
    if (exists) syncDirectory(recordsDir);
    manifest.parts[key] = digest;
  }
  const bytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
  if (bytes.length > maxManifest) throw new Error('Navigator manifest is too large');
  const wire = json(toWire(joinParts(validateManifest(parse(bytes)), parts)));
  return {bytes, wire};
}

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
  if (fs.lstatSync(manifestPath, {throwIfNoEntry: false})) {
    // An unreadable manifest, chunk or attachment is corruption, not an absent database.
    transformAttachments(currentSnapshot().state.data, 'verify');
    makePrivateDirectory(recordsDir);
    return;
  }
  if (fs.lstatSync(recordsDir, {throwIfNoEntry: false})) {
    requirePrivateDirectory(recordsDir);
    const records = fs.opendirSync(recordsDir);
    try {
      // Even a surviving state.json may be stale. Restore a known-good manifest on a copy.
      if (records.readSync()) throw new Error('Navigator manifest is missing but records exist; restore a known-good manifest on a copy before retrying');
    } finally { records.closeSync(); }
  }
  const legacy = fs.lstatSync(statePath, {throwIfNoEntry: false});
  if (!legacy && ([installationPath, attachmentDir].some(file => fs.lstatSync(file, {throwIfNoEntry:false})) || fs.readdirSync(backupDir).length)) {
    throw new Error('Navigator state and manifest are missing; manual recovery is required');
  }
  const state = legacy ? legacyState(readLocalJson(statePath)) : {version: 1, revision: 0, updatedAt: null, data: {}};
  makePrivateDirectory(recordsDir);
  const migrated = {...state, data: transformAttachments(state.data, 'disk')};
  durableReplace(manifestPath, stageSnapshot(migrated).bytes);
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

function archive(manifest) {
  requirePrivateDirectory(backupDir);
  const stamp = now().replace(/[:.]/g, '');
  writeJson(path.join(backupDir, `${stamp}-${hex()}.json`), manifest);
}

function archived(id, metadataOnly = false) {
  if (typeof id !== 'string' || id.length !== 38 || !backupId.test(id)) fail(404, 'Backup not found');
  const file = path.join(backupDir, `${id}.json`);
  let document;
  try {
    const info = fs.lstatSync(file);
    if (!info.isFile()) fail(404, 'Backup not found');
    document = readLocalJson(file);
    if (document?.version === 2 && info.size > maxManifest) throw new Error('Invalid Navigator backup manifest size');
  } catch (error) {
    if (error.code === 'ENOENT') fail(404, 'Backup not found');
    throw error;
  }
  // Missing chunks are not a missing backup. Listing never opens a manifest's records.
  if (document?.version === 2) {
    const manifest = validateManifest(document);
    return metadataOnly ? manifest : readSnapshot(manifest);
  }
  const state = legacyState(document);
  return metadataOnly ? state : {state};
}

function backupIds() {
  const files = fs.readdirSync(backupDir, {withFileTypes: true});
  return files.filter(file => file.isFile() && file.name.endsWith('.json') && backupId.test(file.name.slice(0, -5)))
    .map(file => file.name.slice(0, -5)).sort().reverse();
}
function backups() {
  return backupIds().map(id => {
      const {revision, updatedAt} = archived(id, true);
      return {id, updatedAt, revision};
    });
}

function storageOverview() {
  const {manifest, parts} = currentSnapshot();
  const internal = new Set(['tasks-meta', 'task-order']);
  const count = (key, value) => {
    if (key === 'notes' || key === 'links') value = value?.[key] ?? value;
    if (Array.isArray(value)) return value.length;
    if (key === 'link-clicks' && object(value)) return Object.keys(value).length;
    return ['settings', 'preferences'].includes(key) && object(value) ? 1 : null;
  };
  const cache = new Map();
  const pathFor = (key, digest) => `records/${key}-${digest}.json`;
  const files = Object.fromEntries(Object.entries(manifest.parts).filter(([key]) => !internal.has(key)).map(([key,digest]) => {
    const path = pathFor(key,digest), size = count(key,parts[key]);
    cache.set(path,size);
    return [key,{current:{path,count:size},previous:null}];
  }));
  const history = [];
  for (const id of backupIds()) {
    let doc;
    try { doc = archived(id,true); } catch { continue; }
    const counts = {};
    if (doc.version === 2) {
      for (const [key,digest] of Object.entries(doc.parts)) {
        if (internal.has(key)) continue;
        const path = pathFor(key,digest);
        if (!cache.has(path)) {
          try { cache.set(path,count(key,readRecord(key,digest))); } catch { cache.set(path,null); }
        }
        counts[key] = cache.get(path);
        if (owns(files,key) && doc.revision < manifest.revision && !files[key].previous && path !== files[key].current.path && counts[key] !== null) {
          files[key].previous = {path,count:counts[key]};
        }
      }
    } else {
      for (const [key,value] of Object.entries(splitParts(doc.data))) if (!internal.has(key)) counts[key] = count(key,value);
    }
    history.push({id,revision:doc.revision,updatedAt:doc.updatedAt,counts});
  }
  return {revision:manifest.revision,files,backups:history};
}

function commit(previous, data, {merge = false, source} = {}) {
  if (!validData(data)) fail(400, 'Invalid Navigator datasets');
  if (previous.state.revision === Number.MAX_SAFE_INTEGER) fail(409, 'Navigator revision limit reached');
  const next = transformAttachments(data, source ? 'disk' : 'input');
  transformAttachments(previous.state.data, 'verify');
  const state = {revision: previous.state.revision + 1, updatedAt: now(), data: merge ? {...previous.state.data, ...next} : next};
  const staged = stageSnapshot(state, source ? [previous, source] : [previous]);
  archive(previous.manifest);
  durableReplace(manifestPath, staged.bytes);
  return staged.wire;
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
  const status = state => ({engine, backendVersion, backendReleasedAt, pid: process.pid, startedAt, port, origin, installationId,
    revision: state.revision, updatedAt: state.updatedAt});
  const voiceRoutes = require('./server-support/voice.cjs')(fail, header, () => port);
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
        const state = toWire(currentSnapshot().state);
        return send(res, 200, bootstrap(state, status(state), token), 'text/javascript', head);
      }
      if (!url.startsWith(api)) {
        if (!read) fail(405, 'Method not allowed');
        return serveStatic(res, url === '/' ? 'index.html' : url.slice(1), head);
      }
      const route = url.slice(api.length);
      if (read) {
        if (route === 'state') return send(res, 200, toWire(currentSnapshot().state), undefined, head);
        if (route === 'status') {
          const {state, manifest} = currentSnapshot();
          return send(res, 200, {...status(state), parts: manifest.parts}, undefined, head);
        }
        if (route === 'backups') return send(res, 200, {backups: backups()}, undefined, head);
        if (route === 'storage-overview') return send(res, 200, storageOverview(), undefined, head);
        if (route.startsWith('backups/')) return send(res, 200, toWire(archived(route.slice(8)).state), undefined, head);
        if (route === 'restore' || route === 'stop') fail(405, 'Method not allowed');
        fail(404, 'Not found');
      }
      const change = req.method === 'PUT' && route === 'state';
      const restore = req.method === 'POST' && route === 'restore';
      const snapshot = req.method === 'POST' && route === 'backups';
      const stop = req.method === 'POST' && route === 'stop';
      const voice = req.method === 'POST' && route === 'voice/transcribe';
      const voiceStatus = req.method === 'POST' && route === 'voice/status';
      if (!change && !restore && !snapshot && !stop && !voice && !voiceStatus) fail(405, 'Method not allowed');
      const supplied = header(req, 'x-navigator-token');
      if (source !== origin || !supplied || supplied.length !== 64 || !/^[a-f0-9]{64}$/.test(supplied) ||
          !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(token))) fail(403, 'Origin and token are required');
      if (voiceStatus) return send(res, 200, await voiceRoutes.status(req));
      if (voice) {
        const result = await voiceRoutes.transcribe(req, res);
        if (result && !res.destroyed) return send(res, 200, result);
        return;
      }
      if (change || restore) {
        const input = await body(req);
        if (stopping) fail(503, 'Navigator server is stopping');
        if (!revision(input.revision)) fail(400, 'Invalid revision');
        const current = currentSnapshot();
        if (input.revision !== current.state.revision) fail(409, 'Stale revision');
        // No asynchronous work from the revision check through writing the new state.
        if (change) {
          return send(res, 200, commit(current, input.changes, {merge: true}));
        }
        if (owns(input, 'id') === owns(input, 'data')) fail(400, 'Supply exactly one of id and data');
        const source = owns(input, 'id') ? archived(input.id) : undefined;
        return send(res, 200, commit(current, source ? source.state.data : input.data, {source}));
      }
      const current = currentSnapshot();
      const wire = json(toWire(current.state));
      if (snapshot) archive(current.manifest);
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
