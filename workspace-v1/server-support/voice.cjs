'use strict';
const http = require('node:http');
const {createHmac,randomBytes,timingSafeEqual} = require('node:crypto');

const model = 'gigaam-v4-rnnt-streaming-fp32-320ms-v1';
const protocol = 'gigaam-v4-onnx/1';
const maxWav = 44 + 20 * 32000;
const limit = 16_384;
const format = Buffer.from('WAVEfmt ', 'ascii');
const pcm = Buffer.from('1000000001000100803e0000007d00000200100064617461', 'hex');

function backend(port, token, path, signal, timeout, upload, nonce) {
  return new Promise((resolve, reject) => {
    const headers = {Connection: 'close'};
    if(nonce)headers['X-Navigator-Voice-Nonce']=nonce;
    if(upload)headers.Authorization=`Bearer ${token}`;
    if (upload) Object.assign(headers, {'Content-Type': `multipart/form-data; boundary=${upload.boundary}`, 'Content-Length': upload.body.length});
    const request = http.request({host:'127.0.0.1', port, path, method:upload ? 'POST' : 'GET', agent:false, headers, signal}, response => {
      const chunks = [];
      let size = 0;
      response.on('error', reject);
      if (response.statusCode !== 200 || response.headers['x-navigator-voice-protocol'] !== protocol) {
        request.destroy();
        return reject(new Error('Incompatible adapter'));
      }
      response.on('data', chunk => {
        size += chunk.length;
        if (size > limit) request.destroy(new Error('Voice response too large'));
        else chunks.push(chunk);
      });
      response.on('end', () => {
        try { resolve(JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks)))); }
        catch (error) { reject(error); }
      });
    });
    const timer = setTimeout(() => request.destroy(new Error('Voice backend timeout')), timeout);
    request.once('close', () => clearTimeout(timer));
    request.on('error', reject);
    request.end(upload?.body);
  });
}

function llamaHealth(port) {
  if (!port) return Promise.resolve('unconfigured');
  return new Promise(resolve => {
    const request = http.get({host:'127.0.0.1', port, path:'/health', agent:false, signal:AbortSignal.timeout(1500)}, response => {
      let size = 0;
      const chunks = [];
      response.on('error', () => resolve('unavailable'));
      response.on('data', chunk => {
        size += chunk.length;
        if (size > limit) { resolve('incompatible'); request.destroy(); }
        else chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (response.statusCode === 200 && value?.status === 'ok') return resolve('ready');
          if (response.statusCode === 503 && value?.error?.message === 'Loading model') return resolve('loading');
        } catch { /* Not the expected health response. */ }
        resolve('incompatible');
      });
    });
    request.on('error', () => resolve('unavailable'));
  });
}

function createVoiceRoute(fail, header, serverPort) {
  const port = process.env.NAVIGATOR_VOICE_PORT || '';
  const token = process.env.NAVIGATOR_VOICE_TOKEN || '';
  const validPort = value => /^[0-9]{1,5}$/.test(value) && Number(value) > 1023 && Number(value) <= 65535;
  const resolvePort = (req, name, fallback) => {
    const value = req ? header(req,name) : undefined;
    if(value === undefined) return validPort(fallback)&&Number(fallback)!==serverPort()?Number(fallback):0;
    if(value==='0')return 0;
    if(!validPort(value)||Number(value)===serverPort())fail(400,'Недопустимый локальный порт.');
    return Number(value);
  };
  const rawLlamaPort = process.env.NAVIGATOR_LLAMA_PORT ?? '8080';
  const probeModel = async (target, signal) => {
    const nonce=randomBytes(32).toString('hex');
    const result = await backend(target, token, '/v1/models', signal, 2000, null, nonce).catch(() => null);
    const proof=createHmac('sha256',token).update(`${protocol}:${model}:${nonce}`).digest();
    return typeof result?.proof==='string'&&/^[a-f0-9]{64}$/.test(result.proof)&&timingSafeEqual(proof,Buffer.from(result.proof,'hex'))&&
      Array.isArray(result.data) && result.data.some(row => row?.id === model);
  };
  let busy = false;
  const transcribe = async (req, res) => {
    const target=resolvePort(req,'x-navigator-voice-port',port);
    if (!target || !/^[a-f0-9]{64}$/.test(token)) fail(503, 'Локальный GigaAM v4 не настроен.');
    if (header(req, 'transfer-encoding') !== undefined) fail(400, 'Content-Length is required');
    if (header(req, 'content-type')?.toLowerCase() !== 'audio/wav') fail(415, 'Ожидается audio/wav.');
    const length = header(req, 'content-length');
    if (!length || !/^\d+$/.test(length)) fail(400, 'Content-Length is required');
    const size = Number(length);
    if (size > maxWav) fail(413, 'Запись длиннее 20 секунд.');
    if (size < 46 || size % 2) fail(400, 'Некорректная запись WAV.');
    if (busy) fail(429, 'Локальное распознавание занято. Повторите позже.');
    busy = true;
    const cancellation = new AbortController();
    const disconnect = () => cancellation.abort();
    res.once('close', disconnect);
    const uploadTimer = setTimeout(() => req.destroy(), 5000);
    try {
      const chunks = [];
      let received = 0;
      for await (const chunk of req) {
        received += chunk.length;
        if (received > size) fail(400, 'Некорректная запись WAV.');
        chunks.push(chunk);
      }
      clearTimeout(uploadTimer);
      const audio = Buffer.concat(chunks);
      if (audio.length !== size || audio.toString('ascii', 0, 4) !== 'RIFF' || audio.readUInt32LE(4) !== size - 8 ||
          !audio.subarray(8, 16).equals(format) || !audio.subarray(16, 40).equals(pcm) || audio.readUInt32LE(40) !== size - 44) {
        fail(400, 'Ожидается WAV PCM 16 бит, моно, 16 кГц.');
      }
      if (!await probeModel(target,cancellation.signal)) fail(503, 'Локальный адаптер GigaAM v4 недоступен или несовместим.');
      if (cancellation.signal.aborted) return;
      const boundary = randomBytes(24).toString('hex');
      const head = `--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${model}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="speech.wav"\r\nContent-Type: audio/wav\r\n\r\n`;
      const result = await backend(target, token, '/v1/audio/transcriptions',
        cancellation.signal, 65_000,
        {boundary, body:Buffer.concat([Buffer.from(head), audio, Buffer.from(`\r\n--${boundary}--\r\n`)])}).catch(() => null);
      if (typeof result?.text !== 'string' || Buffer.byteLength(result.text) > 8000 || /[\uD800-\uDFFF]/u.test(result.text)) {
        fail(503, 'GigaAM v4 не завершил распознавание. Повторите позже.');
      }
      return {text:result.text};
    } catch (error) {
      if (!res.destroyed) {
        if (error.status) throw error;
        fail(400, 'Не удалось прочитать запись WAV.');
      }
    } finally {
      clearTimeout(uploadTimer);
      res.removeListener('close', disconnect);
      busy = false;
    }
  };
  const status = async req => {
    const llamaPort=resolvePort(req,'x-navigator-llama-port',rawLlamaPort);
    const target=resolvePort(req,'x-navigator-voice-port',port);
    const configured=target&&/^[a-f0-9]{64}$/.test(token);
    const [llama, available] = await Promise.all([llamaHealth(llamaPort), configured && probeModel(target)]);
    return {llama, gigaam:configured ? (available ? 'available' : 'unavailable') : 'unconfigured'};
  };
  return {transcribe, status};
}

module.exports = createVoiceRoute;
