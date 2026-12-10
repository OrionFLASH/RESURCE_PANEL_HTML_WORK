"""Dependency-free Navigator proxy. The optional recognizer is a separate process."""
from copy import copy
import hmac
import http.client
import json
import os
import re
import secrets
import socket
import struct
from select import select
from threading import Event, Lock, Thread, Timer

MODEL = 'gigaam-v4-rnnt-streaming-fp32-320ms-v1'
PROTOCOL = 'gigaam-v4-onnx/1'
MAX_WAV = 44 + 20 * 32000
MAX_RESPONSE = 16384
WAV_HEADER = struct.Struct('<4sI8sIHHIIHH4sI')


def valid_wav(audio):
    size = len(audio)
    return (46 <= size <= MAX_WAV and size % 2 == 0 and
            WAV_HEADER.unpack_from(audio) == (b'RIFF', size - 8, b'WAVEfmt ', 16, 1, 1, 16000, 32000, 2, 16, b'data', size - 44))


def interrupt(sock):
    try:
        sock.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass


def deadline(sock, seconds):
    timer = Timer(seconds, interrupt, (sock,))
    timer.daemon = True
    timer.start()
    return timer


def disconnected(sock):
    try:
        return bool(select([sock], [], [], 0)[0]) and not sock.recv(1, socket.MSG_PEEK)
    except (OSError, ValueError):
        return True


class VoiceProxy:
    def __init__(self):
        port = os.environ.get('NAVIGATOR_VOICE_PORT', '')
        self.token = os.environ.get('NAVIGATOR_VOICE_TOKEN', '')
        self.port = int(port) if re.fullmatch(r'[0-9]{1,5}', port) else 0
        self.configured = 1023 < self.port <= 65535 and re.fullmatch(r'[a-f0-9]{64}', self.token)
        llama_port = os.environ.get('NAVIGATOR_LLAMA_PORT', '8080')
        self.llama_port = int(llama_port) if re.fullmatch(r'[0-9]{1,5}', llama_port) else 0
        self.busy = Lock()

    def for_request(self, handler, error):
        scoped = copy(self)  # Share the inference lock; do not mutate another request's ports.
        for field, name in (('port', 'X-Navigator-Voice-Port'), ('llama_port', 'X-Navigator-Llama-Port')):
            value = handler.header(name)
            if value is not None:
                if value != '0' and (not re.fullmatch(r'[0-9]{1,5}', value) or not 1023 < int(value) <= 65535
                                     or int(value) == handler.server.server_port):
                    raise error(400, 'Недопустимый локальный порт.')
                setattr(scoped, field, int(value))
            elif getattr(scoped, field) == handler.server.server_port:
                setattr(scoped, field, 0)
        scoped.configured = 1023 < scoped.port <= 65535 and re.fullmatch(r'[a-f0-9]{64}', scoped.token)
        return scoped

    def llama_health(self):
        if not 1023 < self.llama_port <= 65535:
            return 'unconfigured'
        connection = http.client.HTTPConnection('127.0.0.1', self.llama_port, timeout=1.5)
        timer = None
        try:
            connection.connect()
            timer = deadline(connection.sock, 1.5)
            connection.request('GET', '/health', headers={'Connection': 'close'})
            with connection.getresponse() as response:
                raw = response.read(MAX_RESPONSE + 1)
                value = json.loads(raw.decode('utf-8')) if len(raw) <= MAX_RESPONSE else None
                if isinstance(value, dict):
                    if response.status == 200 and value.get('status') == 'ok':
                        return 'ready'
                    error = value.get('error')
                    if response.status == 503 and isinstance(error, dict) and error.get('message') == 'Loading model':
                        return 'loading'
                return 'incompatible'
        except (ValueError, RecursionError):
            return 'incompatible'
        except (OSError, http.client.HTTPException):
            return 'unavailable'
        finally:
            if timer:
                timer.cancel()
            connection.close()

    def model_available(self, client=None):
        nonce = secrets.token_hex(32)
        probe = self.backend('/v1/models', 2, nonce=nonce, client=client)
        proof = probe.get('proof') if probe else None
        expected = hmac.new(self.token.encode('ascii'), f'{PROTOCOL}:{MODEL}:{nonce}'.encode('ascii'), 'sha256').hexdigest()
        if not isinstance(proof, str) or not re.fullmatch(r'[a-f0-9]{64}', proof) or not hmac.compare_digest(proof, expected):
            return False
        rows = probe.get('data') if probe else None
        return isinstance(rows, list) and any(isinstance(row, dict) and row.get('id') == MODEL for row in rows)

    def status(self):
        llama = self.llama_health()
        gigaam = ('available' if self.model_available() else 'unavailable') if self.configured else 'unconfigured'
        return {'llama': llama, 'gigaam': gigaam}

    def backend(self, path, seconds, payload=None, boundary=None, nonce=None, client=None):
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=min(2, seconds))
        timer = None
        finished = Event()
        watcher = None
        try:
            connection.connect()
            upstream = connection.sock
            upstream.settimeout(seconds)
            timer = deadline(upstream, seconds)
            if client is not None:
                if disconnected(client):
                    return None

                def watch():
                    while not finished.wait(0.1):
                        if disconnected(client):
                            interrupt(upstream)
                            break

                watcher = Thread(target=watch, daemon=True)
                watcher.start()
            headers = {'Connection': 'close'}
            if nonce is not None:
                headers['X-Navigator-Voice-Nonce'] = nonce
            if payload is not None:
                headers['Authorization'] = f'Bearer {self.token}'
                headers['Content-Type'] = f'multipart/form-data; boundary={boundary}'
            connection.request('GET' if payload is None else 'POST', path, body=payload, headers=headers)
            with connection.getresponse() as response:
                if response.status != 200 or response.getheader('X-Navigator-Voice-Protocol') != PROTOCOL:
                    return None  # http.client never follows redirects
                body = response.read(MAX_RESPONSE + 1)
                if len(body) <= MAX_RESPONSE:
                    data = json.loads(body.decode('utf-8'))
                    return data if isinstance(data, dict) else None
        except (OSError, http.client.HTTPException, ValueError, RecursionError):
            return None
        finally:
            finished.set()
            if watcher is not None:
                watcher.join()
            if timer:
                timer.cancel()
            connection.close()

    def transcribe(self, handler, error):
        if not self.configured:
            raise error(503, 'Локальный GigaAM v4 не настроен.')
        if handler.header('Transfer-Encoding') is not None:
            raise error(400, 'Content-Length is required')
        if (handler.header('Content-Type') or '').lower() != 'audio/wav':
            raise error(415, 'Ожидается audio/wav.')
        length = handler.header('Content-Length') or ''
        if not re.fullmatch(r'[0-9]+', length):
            raise error(400, 'Content-Length is required')
        length = length.lstrip('0') or '0'
        if len(length) > len(str(MAX_WAV)) or int(length) > MAX_WAV:
            raise error(413, 'Запись длиннее 20 секунд.')
        size = int(length)
        if size < 46 or size % 2:
            raise error(400, 'Некорректная запись WAV.')
        if not self.busy.acquire(blocking=False):
            raise error(429, 'Локальное распознавание занято. Повторите позже.')
        try:
            timer = deadline(handler.connection, 5)
            try:
                audio = handler.rfile.read(size)
            finally:
                timer.cancel()
            if len(audio) != size or not valid_wav(audio):
                raise error(400, 'Ожидается WAV PCM 16 бит, моно, 16 кГц.')
            if not self.model_available(handler.connection):
                raise error(503, 'Локальный адаптер GigaAM v4 недоступен или несовместим.')
            boundary = secrets.token_hex(24)
            head = (f'--{boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n{MODEL}\r\n'
                    f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="speech.wav"\r\n'
                    'Content-Type: audio/wav\r\n\r\n').encode('ascii')
            result = self.backend('/v1/audio/transcriptions', 65, head + audio + f'\r\n--{boundary}--\r\n'.encode('ascii'), boundary, client=handler.connection)
            text = result.get('text') if result else None
            if not isinstance(text, str) or len(text.encode('utf-8', errors='surrogatepass')) > 8000 or re.search(r'[\ud800-\udfff]', text):
                raise error(503, 'GigaAM v4 не завершил распознавание. Повторите позже.')
            return {'text': text}
        finally:
            self.busy.release()
