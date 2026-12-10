"""Opt-in test of genuine GigaAM inference through both Navigator HTTP routes."""
import argparse
import http.client
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit
import wave
import io

ROOT = Path(__file__).resolve().parents[2] / 'workspace-v1'


def start(cmd, cwd, env):
    return subprocess.Popen(cmd, cwd=cwd, env=env, stdout=subprocess.PIPE, text=True)


def stop(proc):
    proc.terminate()
    try:
        proc.wait(timeout=3)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
    proc.stdout.close()


def origin(proc):
    while line := proc.stdout.readline():
        if line.startswith('OPEN '):
            return urlsplit(line[5:].strip())
    raise RuntimeError(f'Server exited without OPEN ({proc.wait()})')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--bundle', required=True)
    p.add_argument('--upstream', required=True)
    p.add_argument('--wav', required=True, help='16 kHz, mono, signed PCM16 synthetic Russian voice')
    p.add_argument('--expect', default='проверка голосового ввода')
    args = p.parse_args()
    with wave.open(args.wav, 'rb') as wav:
        assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (16000, 1, 2)
        pcm = wav.readframes(wav.getnframes())
    canonical = io.BytesIO()
    with wave.open(canonical, 'wb') as wav:
        wav.setparams((1, 2, 16000, 0, 'NONE', 'not compressed'))
        wav.writeframes(pcm)
    payload = canonical.getvalue()
    env = dict(os.environ, NAVIGATOR_VOICE_TOKEN=secrets.token_hex(32), NAVIGATOR_VOICE_PORT='0')
    adapter = start([sys.executable, str(ROOT / 'server-support/gigaam_adapter.py'),
                     '--bundle', str(Path(args.bundle).resolve()), '--upstream', str(Path(args.upstream).resolve())], ROOT, env)
    try:
        env['NAVIGATOR_VOICE_PORT'] = str(origin(adapter).port)
        for engine, exe in [('cjs', 'node'), ('py', sys.executable)]:
            with tempfile.TemporaryDirectory(prefix='navigator-voice-real-') as tmp:
                shutil.copy(ROOT / f'server.{engine}', tmp)
                shutil.copytree(ROOT / 'server-support', Path(tmp) / 'server-support',
                                ignore=shutil.ignore_patterns('__pycache__'))
                (Path(tmp) / 'index.html').write_text('<title>Synthetic Navigator QA</title>', encoding='utf-8')
                server = start([exe, f'server.{engine}', '0'], tmp, env)
                try:
                    url = origin(server)
                    conn = http.client.HTTPConnection('127.0.0.1', url.port, timeout=73)
                    try:
                        token = json.loads((Path(tmp) / 'navigator-data/runtime.json').read_text())['token']
                        t = time.monotonic()
                        conn.request('POST', '/__navigator/voice/transcribe', payload, {
                            'Origin': f'http://127.0.0.1:{url.port}', 'X-Navigator-Token': token, 'Content-Type': 'audio/wav'})
                        response = conn.getresponse()
                        result = json.loads(response.read())
                        assert response.status == 200 and args.expect.casefold() in result.get('text','').casefold(), (response.status, result)
                        conn.request('GET', '/__navigator/state')
                        response = conn.getresponse()
                        assert json.loads(response.read())['revision'] == 0
                        print(f'{engine}: real synthetic utterance matched; {time.monotonic()-t:.2f} s; revision unchanged', flush=True)
                    finally:
                        conn.close()
                finally:
                    stop(server)
    finally:
        stop(adapter)


if __name__ == '__main__':
    main()
