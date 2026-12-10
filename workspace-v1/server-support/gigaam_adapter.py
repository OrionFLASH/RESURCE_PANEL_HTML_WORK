"""Optional loopback OpenAI-compatible ASR adapter for the pinned GigaAM v4 ONNX bundle."""
import argparse
from email import policy
from email.parser import BytesParser
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, HTTPServer
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
from threading import Timer
from time import monotonic
from typing import Callable

from voice_proxy import MODEL, PROTOCOL, MAX_WAV, deadline, valid_wav

MANIFEST_SHA = '9b39365e932f454a6a4e0889cc783b0539550653b11e072213c530c2cd6025b7'
ENGINE_SHA = 'dc0b2b56e98c55dddcce2ec6400ea8df3958883a700c153a869577bcf4f52db8'
MAX_UPLOAD = MAX_WAV + 4096


def digest(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def load(bundle, upstream):
    manifest = bundle / 'manifest.json'
    if digest(manifest) != MANIFEST_SHA or digest(upstream) != ENGINE_SHA:
        raise ValueError('Unrecognized GigaAM model or Python engine')
    for item in json.loads(manifest.read_text(encoding='utf-8'))['files']:
        asset = bundle / item['path']
        if asset.stat().st_size != item['bytes'] or digest(asset) != item['sha256']:
            raise ValueError('Invalid GigaAM model file')
    os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1', HF_HUB_DISABLE_TELEMETRY='1')
    import numpy as np
    import onnxruntime as rt
    import torch

    spec = importlib.util.spec_from_file_location('navigator_gigaam_upstream', upstream)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    torch.set_num_threads(2)
    options = rt.SessionOptions()
    options.graph_optimization_level = rt.GraphOptimizationLevel.ORT_ENABLE_BASIC
    options.intra_op_num_threads = 2
    options.log_severity_level = 4
    run_options = None
    expires = 0

    class Session:
        def __init__(self, path):
            self.session = rt.InferenceSession(str(path), sess_options=options, providers=['CPUExecutionProvider'])

        def __getattr__(self, name):
            return getattr(self.session, name)

        def run(self, outputs, inputs):
            if monotonic() >= expires:
                raise TimeoutError('Inference deadline')
            return self.session.run(outputs, inputs, run_options)

    engine = module.GigaAMModel
    sessions, config = engine.load_onnx(bundle, 'rnnt_320ms', session_factory=Session)

    def transcribe(wav):
        nonlocal run_options, expires
        run_options = rt.RunOptions()
        run_options.log_severity_level = 4
        expires = monotonic() + 60
        timer = Timer(60, setattr, (run_options, 'terminate', True))
        timer.daemon = True
        timer.start()
        try:
            samples = np.frombuffer(wav, dtype='<i2', offset=44).astype(np.float32) / 32768
            with torch.inference_mode():
                stream = engine.create_onnx_stream(config, sessions)
                pieces = []
                for offset in range(0, len(samples), 16000):
                    pieces.append(stream.transcribe_partial(torch.from_numpy(samples[offset:offset + 16000]))['e2e'].text)
                pieces.append(stream.flush()['e2e'].text)
                text = ''.join(pieces).strip()
            if monotonic() >= expires:
                raise TimeoutError('Inference deadline')
            return text if len(text.encode('utf-8')) <= 8000 else ''
        finally:
            timer.cancel()
            run_options = None

    return transcribe


def wav_part(mime, body):
    if not re.fullmatch(r'multipart/form-data;\s*boundary=(?:[\w-]{1,70}|"[\w-]{1,70}")', mime, re.ASCII | re.I):
        return None
    message = BytesParser(policy=policy.default).parsebytes(b'Content-Type: ' + mime.encode('ascii') + b'\r\n\r\n' + body)
    parts = {}
    for part in message.iter_parts():
        name = part.get_param('name', header='content-disposition')
        if part.get_content_disposition() != 'form-data' or name not in ('file', 'model', 'language', 'response_format') or name in parts or part.is_multipart():
            return None
        parts[name] = part.get_payload(decode=True)
    audio = parts.get('file')
    if (message.defects or parts.get('model') != MODEL.encode('ascii') or parts.get('response_format', b'json') != b'json'
            or parts.get('language', b'ru') != b'ru' or not isinstance(audio, bytes) or not valid_wav(audio)):
        return None
    return audio


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def handle(self):
        timer = deadline(self.connection, 5)
        self.header_deadline = timer
        try:
            super().handle()
        except OSError:
            pass
        finally:
            timer.cancel()

    def reply(self, status, output):
        body = json.dumps(output, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('X-Navigator-Voice-Protocol', PROTOCOL)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(body)

    def authorized(self):
        supplied = self.headers.get('Authorization', '')
        if (self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}' or self.headers.get('Origin') is not None
                or self.headers.get('Sec-Fetch-Site') is not None or not re.fullmatch(r'Bearer [a-f0-9]{64}', supplied)
                or not hmac.compare_digest(supplied[7:], self.server.token)):
            self.reply(403, {'error': 'Local adapter authorization required'})
            return False
        return True

    def do_GET(self):
        nonce = self.headers.get('X-Navigator-Voice-Nonce', '')
        if (self.path != '/v1/models' or self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}'
                or self.headers.get('Origin') is not None or self.headers.get('Sec-Fetch-Site') is not None
                or not re.fullmatch(r'[a-f0-9]{64}', nonce)):
            return self.reply(403, {'error': 'Local adapter challenge required'})
        proof = hmac.new(self.server.token.encode('ascii'), f'{PROTOCOL}:{MODEL}:{nonce}'.encode('ascii'), 'sha256').hexdigest()
        self.reply(200, {'object': 'list', 'proof': proof, 'data': [{'id': MODEL, 'object': 'model', 'owned_by': 'local'}]})

    def do_POST(self):
        if not self.authorized():
            return
        if self.path != '/v1/audio/transcriptions':
            return self.reply(404, {'error': 'Not found'})
        size = self.headers.get('Content-Length', '')
        if self.headers.get('Transfer-Encoding') or not re.fullmatch(r'[0-9]{1,7}', size):
            return self.reply(400, {'error': 'Content-Length required'})
        size = int(size)
        if not 0 < size <= MAX_UPLOAD:
            return self.reply(413, {'error': 'Audio is too large'})
        body = self.rfile.read(size)
        self.header_deadline.cancel()
        try:
            audio = wav_part(self.headers.get('Content-Type', ''), body) if len(body) == size else None
        except (ValueError, RecursionError):
            audio = None
        del body
        if audio is None:
            return self.reply(400, {'error': 'Expected pinned model and 16 kHz mono PCM WAV'})
        try:
            text = self.server.recognize(audio)
        except Exception as error:
            print(f'GigaAM inference failed: {type(error).__name__}', file=sys.stderr, flush=True)
            return self.reply(503, {'error': 'GigaAM inference did not complete'})
        self.reply(200, {'text': text})


class Adapter(HTTPServer):
    request_queue_size = 2  # one request at a time; no in-memory inference queue
    recognize: Callable[[bytes], str]
    token: str

    def handle_error(self, request, client_address):
        # Never log request metadata, waveform bytes or decoder output.
        print('GigaAM adapter request failed.', file=sys.stderr, flush=True)

    def server_bind(self):
        # A numeric loopback socket; avoid HTTPServer's hostname lookup.
        self.socket.bind(self.server_address)
        self.server_port = self.socket.getsockname()[1]
        self.server_name = '127.0.0.1'
        self.server_address = (self.server_name, self.server_port)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bundle', type=Path, required=True)
    parser.add_argument('--upstream', type=Path, required=True, help='Pinned modeling_gigaam.py')
    args = parser.parse_args()
    port = os.environ.get('NAVIGATOR_VOICE_PORT', '')
    token = os.environ.get('NAVIGATOR_VOICE_TOKEN', '')
    if not re.fullmatch(r'[0-9]{1,5}', port) or not (int(port) == 0 or 1023 < int(port) <= 65535) or not re.fullmatch(r'[a-f0-9]{64}', token):
        parser.error('Set NAVIGATOR_VOICE_PORT and NAVIGATOR_VOICE_TOKEN (64 lowercase hex characters)')
    try:
        with Adapter(('127.0.0.1', int(port)), Handler) as server:
            server.recognize = load(args.bundle.resolve(), args.upstream.resolve())
            server.token = token
            print(f'OPEN http://127.0.0.1:{server.server_port}/', flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        return
    except Exception:
        sys.exit('Could not start GigaAM v4. Check the port, pinned assets and optional Python environment.')


if __name__ == '__main__':
    main()
