"""Optional loopback server for Working Navigator; uses only the Python stdlib."""

from __future__ import annotations

import base64
from datetime import datetime, timezone
import errno
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import re
import secrets
import signal
import socket
import stat
import sys
from threading import Lock
from typing import Any, cast
from urllib.parse import unquote


HOST = '127.0.0.1'
ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / 'navigator-data'
LEGACY_DATA_DIR = ROOT / '.navigator-data'
BACKUP_DIR = DATA_DIR / 'backups'
ATTACHMENT_DIR = DATA_DIR / 'attachments'
STATE_PATH = DATA_DIR / 'state.json'
INSTALLATION_PATH = DATA_DIR / 'installation.json'
RUNTIME_PATH = DATA_DIR / 'runtime.json'
STATIC = frozenset(json.loads((ROOT / 'server-support' / 'static.json').read_text('utf-8')))
MIME = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript'}
DATASETS = frozenset(('tasks', 'notes', 'links', 'settings', 'reports', 'preferences'))
BACKUP_ID = re.compile(r'[0-9]{4}(?:-[0-9]{2}){2}T[0-9]{9}Z-[a-f0-9]{16}')
MAX_BODY = 128 * 1024 * 1024
MAX_BLOB = MAX_BODY // 4 * 3
MAX_REVISION = 2**53 - 1
BLOB_KEY = '_navigatorBlob'
BASE64 = re.compile(r'[A-Za-z0-9+/]*={0,2}')
API = '/__navigator/'


class HttpError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def now():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def revision(value):
    return type(value) in (int, float) and 0 <= value <= MAX_REVISION and value % 1 == 0


def valid_data(data):
    if not isinstance(data, dict) or not all(
        key in DATASETS and isinstance(value, list if key == 'reports' else dict)
        for key, value in data.items()
    ):
        return False
    return valid_value(data, 0)


def valid_value(value, depth):
    if depth > 100 or (type(value) is float and not math.isfinite(value)):
        return False
    children = value.values() if isinstance(value, dict) else value if isinstance(value, list) else ()
    return all(valid_value(child, depth + 1) for child in children)


def reject_constant(_value):
    raise ValueError('Invalid JSON constant')


def parse(bytes_):
    return json.loads(bytes_.decode('utf-8'), parse_constant=reject_constant)


def dump(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(',', ':'))


def iso_timestamp(value):
    if not isinstance(value, str) or not re.match(r'^[0-9]{4}-[0-9]{2}-[0-9]{2}T', value):
        return False
    try:
        datetime.fromisoformat(value.replace('Z', '+00:00'))
        return True
    except ValueError:
        return False


def read_local_json(file):
    if not stat.S_ISREG(file.lstat().st_mode) or file.resolve(strict=True) != file:
        raise ValueError('Navigator document must be a regular local file')
    return parse(file.read_bytes())


def read_state(file=STATE_PATH) -> dict[str, Any]:
    state = read_local_json(file)
    if (not isinstance(state, dict) or type(state.get('version')) not in (int, float) or state['version'] != 1
            or not revision(state.get('revision')) or not valid_data(state.get('data'))
            or 'updatedAt' not in state or (state['updatedAt'] is not None and not iso_timestamp(state['updatedAt']))):
        raise ValueError('Invalid Navigator state document')
    return dict(version=1, revision=int(state['revision']), updatedAt=state['updatedAt'], data=state['data'])


def sync_directory(directory):
    if os.name == 'nt':  # File contents are still flushed before replacement.
        return
    fd = os.open(directory, os.O_RDONLY)
    try:
        try:
            os.fsync(fd)
        except OSError as error:
            if error.errno not in (errno.EINVAL, errno.ENOTSUP):
                raise
    finally:
        os.close(fd)


def require_private_directory(directory):
    if not stat.S_ISDIR(directory.lstat().st_mode) or directory.resolve(strict=True) != directory:
        raise ValueError('Navigator data directory must not be redirected')


def make_private_directory(directory):
    directory.mkdir(mode=0o700, exist_ok=True)
    require_private_directory(directory)
    sync_directory(directory.parent)


def durable_replace(file, data):
    temporary = file.with_name(f'.tmp-{os.getpid()}-{secrets.token_hex(8)}')
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, file)
        sync_directory(file.parent)
    finally:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass


def write_json(file, value):
    durable_replace(file, (dump(value) + '\n').encode('ascii'))


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def safe_id(value):
    # Match JavaScript's UTF-16LE code units, including older imported IDs.
    return 'id-' + sha256(value.encode('utf-16le', 'surrogatepass'))[:32]


def is_id(value):
    return isinstance(value, str) and len(value) > 0


def replace_field(file, before, after, value):
    return {after if key == before else key: value if key == before else field for key, field in file.items()}


def blob_path(kind, owner_id, file_id, digest, create=False):
    require_private_directory(DATA_DIR)
    file = f'legacy-{digest[:32]}' if file_id is None else safe_id(file_id)
    directory = ATTACHMENT_DIR
    for segment in ('', kind, safe_id(owner_id), file):
        if segment:
            directory /= segment
        (make_private_directory if create else require_private_directory)(directory)
    return directory / digest


def read_blob(file, ref):
    if not stat.S_ISREG(file.lstat().st_mode) or file.resolve(strict=True) != file:
        raise ValueError('Navigator attachment must be a regular local file')
    flags = os.O_RDONLY | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
    with os.fdopen(os.open(file, flags), 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink > 1 or info.st_size != ref['size']:
            raise ValueError('Invalid Navigator attachment file')
        data = stream.read(int(ref['size']) + 1)
    if len(data) != ref['size'] or sha256(data) != ref['sha256']:
        raise ValueError('Invalid Navigator attachment checksum')
    return data


def keep_blob(kind, owner_id, file_id, data):
    ref = dict(sha256=sha256(data), size=len(data))
    disk = blob_path(kind, owner_id, file_id, ref['sha256'], create=True)
    # The workspace lock and transaction serialize writers. Never replace an existing blob.
    try:
        disk.lstat()
    except FileNotFoundError:
        durable_replace(disk, data)
    else:
        read_blob(disk, ref)
        sync_directory(disk.parent)
    return ref


def transform_attachments(data, mode):
    def invalid():
        if mode == 'input':
            raise HttpError(400, 'Invalid Navigator attachment')
        raise ValueError('Invalid Navigator attachment metadata')

    def transform_file(kind, owner, file):
        if not isinstance(file, dict):
            return file
        has_ref, has_data = BLOB_KEY in file, 'data' in file
        if not has_ref and (not has_data or mode in ('wire', 'verify')):
            return file  # Older inline state is readable.
        if not is_id(owner.get('id')) or ('id' in file and not is_id(file['id'])):
            invalid()
        if has_ref:
            ref = file[BLOB_KEY]
            if (mode == 'input' or has_data or not isinstance(ref, dict) or ref.keys() != {'sha256', 'size'}
                    or not isinstance(ref['sha256'], str) or not re.fullmatch(r'[a-f0-9]{64}', ref['sha256'])
                    or not revision(ref['size']) or ref['size'] > MAX_BLOB):
                invalid()
            data = read_blob(blob_path(kind, owner['id'], file.get('id'), ref['sha256']), ref)
            if mode == 'wire':
                return replace_field(file, BLOB_KEY, 'data', base64.b64encode(data).decode('ascii'))
            return file
        encoded = file['data']
        if (not isinstance(encoded, str) or len(encoded) > MAX_BODY or len(encoded) % 4
                or not BASE64.fullmatch(encoded)):
            invalid()
        ref = keep_blob(kind, owner['id'], file.get('id'), base64.b64decode(encoded, validate=True))
        return replace_field(file, 'data', BLOB_KEY, ref)

    result = dict(data)
    for kind in ('tasks', 'notes'):
        dataset = data.get(kind, {})
        if not isinstance(dataset.get(kind), list):
            continue
        result[kind] = {**dataset, kind: [
            {**owner, 'files': [transform_file(kind, owner, file) for file in owner['files']]}
            if isinstance(owner, dict) and isinstance(owner.get('files'), list) else owner
            for owner in dataset[kind]
        ]}
    return result


def to_wire(state):
    return {**state, 'data': transform_attachments(state['data'], 'wire')}


def initialize():
    # Run under the workspace lock, before creating any new storage.
    if LEGACY_DATA_DIR.exists() or LEGACY_DATA_DIR.is_symlink():
        require_private_directory(LEGACY_DATA_DIR)
        if DATA_DIR.exists() or DATA_DIR.is_symlink():
            raise ValueError('Both navigator-data and .navigator-data exist; no database was selected or overwritten.')
        LEGACY_DATA_DIR.rename(DATA_DIR)
        sync_directory(ROOT)
    make_private_directory(DATA_DIR)
    make_private_directory(BACKUP_DIR)
    try:
        state = read_state()
    except FileNotFoundError:
        write_json(STATE_PATH, dict(version=1, revision=0, updatedAt=None, data={}))
        return
    # Missing blobs must fail startup, never be mistaken for an absent state.json.
    transform_attachments(state['data'], 'verify')


def load_installation_id():
    try:
        record = read_local_json(INSTALLATION_PATH)
    except FileNotFoundError:
        record = dict(installationId=secrets.token_hex(16))
        write_json(INSTALLATION_PATH, record)
    installation_id = record.get('installationId') if isinstance(record, dict) else None
    if not isinstance(installation_id, str) or not re.fullmatch(r'[a-f0-9]{32}', installation_id):
        raise ValueError('Invalid Navigator installation record')
    return installation_id


def archive(state):
    require_private_directory(BACKUP_DIR)
    stamp = now().replace(':', '').replace('.', '')
    write_json(BACKUP_DIR / f'{stamp}-{secrets.token_hex(8)}.json', state)


def archived(archive_id):
    if not isinstance(archive_id, str) or not BACKUP_ID.fullmatch(archive_id):
        raise HttpError(404, 'Backup not found')
    file = BACKUP_DIR / f'{archive_id}.json'
    try:
        if file.is_symlink() or not file.is_file():
            raise HttpError(404, 'Backup not found')
        return read_state(file)
    except FileNotFoundError:
        raise HttpError(404, 'Backup not found') from None


def backups():
    ids = sorted((file.stem for file in BACKUP_DIR.iterdir() if file.suffix == '.json'
                  and not file.is_symlink() and file.is_file() and BACKUP_ID.fullmatch(file.stem)), reverse=True)
    result = []
    for archive_id in ids:
        state = archived(archive_id)
        result.append(dict(id=archive_id, updatedAt=state['updatedAt'], revision=state['revision']))
    return result


def commit(previous, data, *, merge=False, stored=False):
    if not valid_data(data):
        raise HttpError(400, 'Invalid Navigator datasets')
    if previous['revision'] == MAX_REVISION:
        raise HttpError(409, 'Navigator revision limit reached')
    new_data = transform_attachments(data, 'disk' if stored else 'input')
    prior = {**previous, 'data': transform_attachments(previous['data'], 'disk')}
    state = dict(version=1, revision=previous['revision'] + 1, updatedAt=now(),
                 data={**prior['data'], **new_data} if merge else new_data)
    wire = to_wire(state)
    archive(prior)
    write_json(STATE_PATH, state)
    return wire


def bootstrap(state, status, token):
    # Parse from a string so __proto__ and other keys retain JSON semantics.
    escaped = dump(dump(dict(state=state, token=token, **status)))
    escaped = escaped.replace('<', r'\u003c').replace('>', r'\u003e').replace('&', r'\u0026')
    return f'window.NavigatorServerBoot=JSON.parse({escaped});\n'.encode('ascii')


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    timeout = 5
    server_version = 'Navigator'
    sys_version = ''

    def log_message(self, format, *args):
        pass  # Request targets may include local data. Do not log them.

    def __getattr__(self, name):
        if name.startswith('do_'):
            return self.dispatch
        raise AttributeError(name)

    def send_error(self, code, message=None, explain=None):
        self.reply(code, dict(error=message or self.responses.get(code, ('Request failed',))[0]))

    def reply(self, code, payload, content_type='application/json'):
        data = dump(payload).encode('ascii') if content_type == 'application/json' else payload
        self.close_connection = True
        self.send_response(code)
        self.send_header('Content-Type', f'{content_type}; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Connection', 'close')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('X-Frame-Options', 'SAMEORIGIN')
        self.end_headers()
        if getattr(self, 'command', None) != 'HEAD':
            self.wfile.write(data)

    def header(self, name):
        values = self.headers.get_all(name, [])
        if len(values) > 1:
            raise HttpError(400, f'Duplicate {name.lower()} header')
        return values[0] if values else None

    def request_path(self):
        # BaseHTTPRequestHandler may normalize leading slashes; validate the raw target.
        raw = self.requestline.split()[1].split('?', 1)[0]
        try:
            decoded = unquote(raw, encoding='utf-8', errors='strict')
        except UnicodeError:
            raise HttpError(400, 'Invalid request path') from None
        if (not re.fullmatch(r'/[A-Za-z0-9_./-]*', decoded) or '//' in decoded
                or any(part in ('.', '..') for part in decoded.split('/'))):
            raise HttpError(400, 'Invalid request path')
        return decoded

    def body(self):
        if self.header('Transfer-Encoding') is not None:
            raise HttpError(400, 'Content-Length is required')
        if (self.header('Content-Type') or '').split(';', 1)[0].strip().lower() != 'application/json':
            raise HttpError(415, 'Content-Type must be application/json')
        size = self.header('Content-Length')
        if not size or not re.fullmatch(r'[0-9]+', size):
            raise HttpError(400, 'Content-Length is required')
        size = size.lstrip('0') or '0'
        if len(size) > len(str(MAX_BODY)) or int(size) > MAX_BODY:
            raise HttpError(413, 'JSON body is too large')
        size = int(size)
        try:
            raw = self.rfile.read(size)
            if len(raw) != size:
                raise ValueError('Incomplete JSON body')
            data = parse(raw)
        except (ValueError, RecursionError):
            raise HttpError(400, 'Invalid JSON body') from None
        if not isinstance(data, dict):
            raise HttpError(400, 'Expected a JSON object')
        return data

    def serve_static(self, file):
        if file not in STATIC:
            raise HttpError(404, 'Not found')
        disk = ROOT / file
        try:
            if disk.resolve(strict=True) != disk or not disk.is_file():
                raise HttpError(404, 'Not found')
            data = disk.read_bytes()
        except (FileNotFoundError, NotADirectoryError):
            raise HttpError(404, 'Not found') from None
        self.reply(200, data, MIME[disk.suffix])

    def dispatch(self):
        try:
            self.route()
        except (ConnectionError, TimeoutError):
            pass
        except HttpError as error:
            self.reply(error.status, dict(error=str(error)))
        except (OSError, ValueError, RecursionError) as error:
            print(f'Navigator request failed: {type(error).__name__}', file=sys.stderr)
            self.reply(500, dict(error='Navigator storage error'))

    def route(self):
        server = cast('Navigator', self.server)
        if server.stopping:
            raise HttpError(503, 'Navigator server is stopping')
        authority = self.header('Host')
        if authority != f'{HOST}:{server.server_port}' and not (server.server_port == 80 and authority == HOST):
            raise HttpError(403, 'Loopback Host is required')
        source = self.header('Origin')
        site = self.header('Sec-Fetch-Site')
        if (source is not None and source != server.origin) or site not in (None, 'same-origin', 'none'):
            raise HttpError(403, 'Cross-origin requests are not allowed')
        url = self.request_path()
        read = self.command in ('GET', 'HEAD')
        if url == '/server-bootstrap.js':
            if not read:
                raise HttpError(405, 'Method not allowed')
            state = to_wire(read_state())
            return self.reply(200, bootstrap(state, server.status(state), server.token), 'text/javascript')
        if not url.startswith(API):
            if not read:
                raise HttpError(405, 'Method not allowed')
            return self.serve_static('index.html' if url == '/' else url[1:])
        route = url[len(API):]
        if read:
            if route == 'state':
                return self.reply(200, to_wire(read_state()))
            if route == 'status':
                return self.reply(200, server.status(read_state()))
            if route == 'backups':
                return self.reply(200, dict(backups=backups()))
            if route.startswith('backups/'):
                return self.reply(200, to_wire(archived(route[8:])))
            if route in ('stop', 'restore'):
                raise HttpError(405, 'Method not allowed')
            raise HttpError(404, 'Not found')
        change = self.command == 'PUT' and route == 'state'
        restore = self.command == 'POST' and route == 'restore'
        snapshot = self.command == 'POST' and route == 'backups'
        stop = self.command == 'POST' and route == 'stop'
        if not (change or restore or snapshot or stop):
            raise HttpError(405, 'Method not allowed')
        supplied = self.header('X-Navigator-Token')
        if source != server.origin or not supplied or not re.fullmatch(r'[a-f0-9]{64}', supplied) or not hmac.compare_digest(supplied, server.token):
            raise HttpError(403, 'Origin and token are required')
        payload = self.body() if change or restore else {}
        with server.transaction:
            if server.stopping:
                raise HttpError(503, 'Navigator server is stopping')
            current = read_state()
            if change or restore:
                if not revision(payload.get('revision')):
                    raise HttpError(400, 'Invalid revision')
                if payload['revision'] != current['revision']:
                    raise HttpError(409, 'Stale revision')
                if change:
                    wire = commit(current, payload.get('changes'), merge=True)
                else:
                    if ('id' in payload) == ('data' in payload):
                        raise HttpError(400, 'Supply exactly one of id and data')
                    stored = 'id' in payload
                    data = archived(payload['id'])['data'] if stored else payload['data']
                    wire = commit(current, data, stored=stored)
            else:
                wire = to_wire(current)
                if snapshot:
                    archive({**current, 'data': transform_attachments(current['data'], 'disk')})
                if stop:
                    server.stopping = True
        return self.reply(200, wire)


def exclusive_socket(sock):
    if os.name == 'nt':
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
    else:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)


class Navigator(ThreadingHTTPServer):
    # Parallel reads serve browser assets; writes use one revision transaction at a time.
    allow_reuse_address = False
    daemon_threads = False
    timeout = 0.2
    stopping = False
    engine = 'python'
    installation_id: str

    def server_bind(self):
        # Avoid HTTPServer.server_bind's reverse DNS lookup for the loopback address.
        exclusive_socket(self.socket)
        self.socket.bind(self.server_address)
        self.server_port = self.socket.getsockname()[1]
        self.server_name = HOST
        self.server_address = (HOST, self.server_port)
        self.origin = f'http://{HOST}' if self.server_port == 80 else f'http://{HOST}:{self.server_port}'
        self.token = secrets.token_hex(32)
        self.started_at = now()
        self.transaction = Lock()

    def status(self, state):
        return dict(engine=self.engine, pid=os.getpid(), startedAt=self.started_at, port=self.server_port,
                    origin=self.origin, installationId=self.installation_id,
                    revision=state['revision'], updatedAt=state['updatedAt'])


def main():
    arg = sys.argv[1] if len(sys.argv) > 1 else '8765'
    if len(sys.argv) > 2 or not re.fullmatch(r'[0-9]{1,5}', arg) or int(arg) > 65535:
        raise ValueError('Usage: python server.py [port 0–65535]')
    requested = int(arg)
    # Kernel-owned lock shared with server.cjs, independent of the chosen HTTP port.
    info = ROOT.stat()
    identity = ROOT.as_posix().lower() if os.name == 'nt' else f'{info.st_dev}:{info.st_ino}'
    lock_port = 10000 + int.from_bytes(hashlib.sha256(identity.encode('utf-8')).digest()[:2], 'big') % 20000
    guard = None if requested == lock_port else socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        try:
            if guard is not None:
                exclusive_socket(guard)
                guard.bind((HOST, lock_port))
                guard.listen(1)
            server = Navigator((HOST, requested), Handler)
        except OSError as error:
            raise OSError(f'Could not bind loopback server port {requested} or workspace lock port {lock_port}: {error}') from None
        with server:
            initialize()
            server.installation_id = load_installation_id()
            runtime = dict(port=server.server_port, token=server.token, pid=os.getpid(), engine=server.engine)
            write_json(RUNTIME_PATH, runtime)

            def stop(_signum, _frame):
                server.stopping = True

            try:
                signal.signal(signal.SIGINT, stop)
                signal.signal(signal.SIGTERM, stop)
                print(f'OPEN http://{HOST}:{server.server_port}/', flush=True)
                while not server.stopping:
                    server.handle_request()
            finally:
                with server.transaction:
                    server.stopping = True
                    try:
                        record = parse(RUNTIME_PATH.read_bytes())
                        if isinstance(record, dict) and record.get('token') == server.token:
                            RUNTIME_PATH.unlink()
                    except FileNotFoundError:
                        pass
                    except (OSError, ValueError, RecursionError):
                        print('Navigator could not remove the runtime record', file=sys.stderr)
    finally:
        if guard is not None:
            guard.close()


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RecursionError) as exc:
        print(f'Navigator: {exc}', file=sys.stderr)
        sys.exit(1)
