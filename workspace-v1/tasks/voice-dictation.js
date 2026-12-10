/* Optional, browser-local dictation for the same-origin task pane. */
(() => {
  'use strict';
  const key = 'navigator.voice.enabled.v1';
  const portsKey = 'navigator.voice.ports.v1';
  const portFields = [['llama','X-Navigator-Llama-Port'],['adapter','X-Navigator-Voice-Port']];
  const validPort = value => value===''||value==='0'||(/^\d{1,5}$/.test(value)&&Number(value)>=1024&&Number(value)<=65535&&Number(value)!==Number(location.port));
  function ports(){try{return JSON.parse(localStorage.getItem(portsKey))||{};}catch{return {};}}
  function voiceHeaders(){
    const saved=ports();
    return Object.fromEntries(portFields.flatMap(([field,header])=>typeof saved[field]==='string'&&saved[field]&&validPort(saved[field])?[[header,saved[field]]]:[]));
  }
  const limit = 20;
  const moduleUrl = new URL('voice-pcm.js', document.currentScript.src);
  const fields = '#task-form :is([name=title],[name=context],[name=next],[name=done],[name=notes],[name=expect]), #work-stage-form :is([name=title],[name=description],[name=text],[name=comment],[name=outcome]), :is(#quick-form,#workspace-quick-form) [name=title]';
  const controls = new Map();
  let current, checkedPanel, check;
  const store = () => {try {return parent.NavigatorStore;} catch {return null;}};
  const enabled = () => {try {return store()?.active && localStorage.getItem(key) === '1';} catch {return false;}};
  async function diagnostics(signal){
    if(!enabled())return null;
    const headers=voiceHeaders();
    const result=await store().request('/__navigator/voice/status',{method:'POST',headers,signal});
    return {...result,llamaPort:headers['X-Navigator-Llama-Port']!=='0'?headers['X-Navigator-Llama-Port']:undefined};
  }
  const visible = field => field.isConnected && !field.closest('[hidden],dialog:not([open])') && !window.frameElement?.hidden;
  const live = run => current === run && enabled() && visible(run.field);
  const stopTracks = stream => stream?.getTracks().forEach(track => track.stop());

  function release(run) {
    clearTimeout(run.timer);
    if (run.node) {run.node.port.onmessage = null; run.node.port.close(); run.node.disconnect();}
    run.source?.disconnect();
    stopTracks(run.stream);
    if (run.audio && run.audio.state !== 'closed') void run.audio.close().catch(() => {});
    run.node = run.source = run.audio = run.stream = null;
  }
  function cancel() {
    if (!current) return;
    const run = current;
    current = null;
    release(run);
    run.abort.abort();
    run.chunks = [];
    run.panel.remove();
    run.mic.disabled = false;
  }
  const button = (text, fn) => {
    const el = document.createElement('button');
    el.type = 'button'; el.textContent = text; el.addEventListener('click', fn);
    return el;
  };
  function status(run, message, actions = []) {
    run.message.textContent = message;
    run.actions.replaceChildren(...actions, button('Отмена', () => {cancel(); run.mic.focus();}));
  }
  function wav(run) {
    const rate = run.audio.sampleRate;
    const ratio = rate / 16000;
    const count = Math.min(16000 * limit, Math.floor(run.count / ratio));
    const samples = new Float32Array(run.count);
    let offset = 0;
    for (const chunk of run.chunks) {samples.set(chunk, offset); offset += chunk.length;}
    const bytes = new ArrayBuffer(44 + count * 2), view = new DataView(bytes);
    const tag = (offset, str) => [...str].forEach((ch, idx) => view.setUint8(offset + idx, ch.charCodeAt(0)));
    const u32 = (offset, x) => view.setUint32(offset, x, true), u16 = (offset, x) => view.setUint16(offset, x, true);
    tag(0,'RIFF'); u32(4,bytes.byteLength - 8); tag(8,'WAVEfmt '); u32(16,16); u16(20,1); u16(22,1);
    u32(24,16000); u32(28,32000); u16(32,2); u16(34,16); tag(36,'data'); u32(40,count * 2);
    for (let i=0; i<count; i++) {
      const start = Math.floor(i * ratio), end = Math.max(start + 1, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j=start; j<end; j++) sum += samples[j];
      const x = Math.max(-1, Math.min(1, sum / (end - start)));
      view.setInt16(44 + i*2, x * (x < 0 ? 32768 : 32767), true);
    }
    return new Blob([bytes], {type:'audio/wav'});
  }
  function insert(run, text) {
    if (!live(run)) return;
    const field = run.field, old = field.value;
    const added = old && !/\s$/.test(old) ? ` ${text}` : text;
    if (field.maxLength >= 0 && old.length + added.length > field.maxLength) {
      run.message.textContent = 'Текст не помещается. Сократите поле и повторите вставку.';
      return;
    }
    field.value = old + added;
    cancel(); field.focus();
    field.dispatchEvent(new Event('input',{bubbles:true}));
  }
  async function finish(run) {
    if (!live(run) || run.phase !== 'record') return;
    run.phase = 'send';
    try {
      const payload = wav(run);
      release(run); run.chunks = [];
      if (payload.size < 44 + 3200) return status(run, 'Запись слишком короткая. Попробуйте ещё раз.');
      status(run, 'Распознавание на локальном сервере…');
      run.timer = setTimeout(() => run.abort.abort(), 75000);
      const result = await store().request('/__navigator/voice/transcribe', {method:'POST', headers:run.headers,body:payload, signal:run.abort.signal});
      if (!live(run)) return;
      const text = typeof result?.text === 'string' ? result.text.trim() : '';
      run.preview.textContent = text; run.preview.hidden = !text;
      status(run, text ? 'Проверьте текст перед вставкой.' : 'Речь не распознана. Попробуйте ещё раз.',
        text ? [button('Вставить', () => insert(run, text))] : []);
    } catch (error) {
      if (live(run)) status(run, error.status ? error.message : 'Локальное распознавание недоступно. Проверьте сервер и повторите.');
    } finally {release(run); run.chunks = [];}
  }
  async function start(field, mic) {
    if (!enabled() || !visible(field)) return;
    cancel();
    const panel = document.createElement('div'), message = document.createElement('p'), preview = document.createElement('p'), actions = document.createElement('div');
    panel.className = 'voice-panel'; message.setAttribute('role','status'); preview.hidden = true;
    panel.append(message,preview,actions); mic.after(panel); mic.disabled = true;
    const run = current = {field,mic,panel,message,preview,actions,headers:voiceHeaders(),phase:'setup',chunks:[],count:0,abort:new AbortController()};
    status(run,'Проверка локального адаптера…');
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext || !window.AudioWorkletNode) {
        return status(run,'Этот браузер или адрес не поддерживает локальную запись. Откройте Навигатор по адресу 127.0.0.1.');
      }
      run.audio = new AudioContext();
      const resume=run.audio.resume(); // Initiate during the explicit click for Safari.
      void resume.catch(()=>{});
      run.timer=setTimeout(()=>run.abort.abort(),5000);
      const backend=await store().request('/__navigator/voice/status',{method:'POST',headers:run.headers,signal:run.abort.signal});
      clearTimeout(run.timer);
      if(!live(run))return;
      if(backend?.gigaam!=='available'){
        release(run);run.phase='error';
        return status(run,backend?.gigaam==='unconfigured'?'Локальный GigaAM v4 не настроен.':'Локальный адаптер GigaAM v4 недоступен или несовместим.');
      }
      status(run,'Ожидание доступа к микрофону…');
      run.timer = setTimeout(() => {
        if (live(run)) {release(run); run.phase = 'expired'; status(run,'Микрофон не запустился. Проверьте разрешение и повторите.');}
      }, 20000);
      const capture = navigator.mediaDevices.getUserMedia({audio:{channelCount:1},video:false}).then(stream => {
        if (!live(run) || run.phase !== 'setup') {stopTracks(stream); return;}
        run.stream = stream;
      });
      // Call resume from the explicit click; Safari may require user activation.
      await Promise.all([capture,resume]);
      if (!live(run) || run.phase !== 'setup') return;
      await run.audio.audioWorklet.addModule(moduleUrl.href);
      if (!live(run) || run.phase !== 'setup') return;
      run.source = run.audio.createMediaStreamSource(run.stream);
      run.node = new AudioWorkletNode(run.audio,'navigator-voice-pcm',{channelCount:1,channelCountMode:'explicit'});
      run.node.port.onmessage = ({data}) => {
        if (!live(run) || run.phase !== 'record') return;
        const cap = Math.floor(run.audio.sampleRate * limit);
        const chunk = data.subarray(0,cap - run.count);
        run.chunks.push(chunk); run.count += chunk.length;
        if (run.count >= cap) void finish(run);
      };
      run.node.onprocessorerror = () => {if (live(run)) cancel();};
      run.stream.getTracks().forEach(track => track.addEventListener('ended', () => {
        if (live(run) && run.phase === 'record') void finish(run);
      }));
      run.source.connect(run.node).connect(run.audio.destination); // processor outputs only silence
      run.phase = 'record'; clearTimeout(run.timer);
      run.timer = setTimeout(() => void finish(run), limit * 1000);
      status(run,'Идёт запись · максимум 20 секунд',[button('Остановить',() => void finish(run))]);
    } catch (error) {
      release(run); run.phase = 'error';
      if (live(run)) status(run, error.name === 'NotAllowedError' ? 'Нет разрешения на микрофон.' : 'Не удалось запустить микрофон. Проверьте устройство и разрешения.');
    }
  }
  function sync() {
    const on = enabled();
    updateSettings(on);
    if (current && !live(current)) cancel();
    for (const [field,mic] of controls) if (!on || !field.isConnected) {mic.remove(); controls.delete(field);}
    if (!on) return;
    for (const field of document.querySelectorAll(fields)) {
      if (controls.has(field)) continue;
      const label = field.getAttribute('aria-label') || field.labels?.[0]?.firstChild?.textContent?.trim() || 'поле';
      const mic = button('🎙 Диктовать', () => void start(field,mic));
      mic.className = 'voice-mic'; mic.setAttribute('aria-label',`Диктовать: ${label}`);
      (field.closest('label') || field).after(mic);
      controls.set(field,mic);
    }
  }
  function updateSettings(on, refresh = false) {
    const panel = document.querySelector('.voice-settings');
    if (panel === checkedPanel && !refresh && Boolean(check) === Boolean(on && panel)) return;
    const isNew=panel!==checkedPanel;
    check?.abort(); check = null; checkedPanel = panel;
    if (!panel) return;
    if(isNew)fillPorts(panel);
    panel.querySelector('#local-voice-refresh').disabled = !on;
    const show = (llama, model) => {
      panel.querySelector('#local-voice-llama').textContent = llama;
      panel.querySelector('#local-voice-model-status').textContent = model;
    };
    if (!on) return show('Не проверяется', 'Голосовой ввод выключен');
    show('Проверка…', 'Проверка…');
    const run = check = new AbortController();
    const timer = setTimeout(() => run.abort(), 5000);
    const llama = {ready:'HTTP-сервис отвечает', loading:'Загрузка модели', unavailable:'Нет ответа на локальном порту', incompatible:'Ответ не похож на llama-server', unconfigured:'Порт не настроен'};
    const model = {available:'Адаптер ONNX сообщает о доступности GigaAM v4', unavailable:'Адаптер недоступен или несовместим', unconfigured:'Адаптер не настроен'};
    store().request('/__navigator/voice/status', {method:'POST', headers:voiceHeaders(),signal:run.signal}).then(result => {
      if (check === run && enabled() && panel.isConnected) show(llama[result?.llama] || 'Статус неизвестен', model[result?.gigaam] || 'Статус неизвестен');
    }).catch(() => {
      if (check === run && enabled() && panel.isConnected) show('Не удалось проверить', 'Не удалось проверить');
    }).finally(() => clearTimeout(timer));
  }
  function fillPorts(root){
    const saved=ports();
    for(const [field] of portFields){const input=root.querySelector(`[name=${field}]`);if(input)input.value=typeof saved[field]==='string'&&validPort(saved[field])?saved[field]:'';}
  }
  document.addEventListener('submit', event => {
    if(event.target.id!=='local-voice-ports')return;
    event.preventDefault();
    const form=event.target, message=form.querySelector('output');
    const data=Object.fromEntries(portFields.map(([field])=>[field,form.elements[field].value.trim()]));
    if(!Object.values(data).every(validPort)){message.textContent='Укажите 0, порт от 1024 до 65535 (не порт Навигатора) или оставьте поле пустым.';return;}
    try {localStorage.setItem(portsKey,JSON.stringify(data));}
    catch {message.textContent='Браузер не разрешил сохранить порты.';return;}
    message.textContent='Порты сохранены в этом браузере.';
    cancel(); updateSettings(enabled(),true);
  });
  document.addEventListener('click', event => {
    if (event.target.id === 'local-voice-refresh' && enabled()) updateSettings(true, true);
  });
  document.addEventListener('change', event => {
    if (event.target.id !== 'local-voice-toggle') return;
    const checked = event.target.checked;
    const hint = document.querySelector('#local-voice-help');
    try {
      if (checked) localStorage.setItem(key,'1'); else localStorage.removeItem(key);
      hint.textContent = 'Только на этом браузере. Запись начинается по кнопке; аудио обрабатывается локально.';
    } catch {hint.textContent = 'Браузер не разрешил сохранить настройку.';}
    event.target.checked = !!enabled();
    if (parent !== window) parent.LocalVoice?.sync();
    sync();
  });
  window.addEventListener('storage', event => {
    if(event.key===portsKey){
      cancel(); const panel=document.querySelector('.voice-settings');if(panel)fillPorts(panel);
      updateSettings(enabled(),true);return;
    }
    if (event.key !== key && event.key !== null) return;
    const toggle = document.querySelector('#local-voice-toggle');
    if (toggle) toggle.checked = !!enabled();
    sync();
  });
  window.addEventListener('pagehide', () => {cancel(); check?.abort();});
  new MutationObserver(sync).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','open']});
  if (window.frameElement) new MutationObserver(sync).observe(window.frameElement,{attributes:true,attributeFilter:['hidden']});
  window.LocalVoice = {sync, settings: () => store()?.active ? `<section class="panel voice-settings" aria-labelledby="local-voice-heading"><h3 id="local-voice-heading">Голосовой ввод</h3><label><input id="local-voice-toggle" role="switch" type="checkbox" aria-describedby="local-voice-help"${enabled()?' checked':''}> Голосовой ввод</label><p id="local-voice-help">Только на этом браузере. Запись начинается по кнопке; аудио обрабатывается локально.</p><label for="local-voice-model">Модель распознавания</label><select id="local-voice-model"><option value="gigaam-v4">GigaAM v4</option></select><form id="local-voice-ports" aria-label="Локальные порты"><p>Адрес обоих сервисов — 127.0.0.1. Пустое поле использует настройку сервера, 0 отключает подключение. Токен адаптера задаётся на сервере.</p><div class="fields two"><label>Порт llama.cpp <input name="llama" inputmode="numeric" maxlength="5" placeholder="например, 19332"></label><label>Порт адаптера GigaAM <input name="adapter" inputmode="numeric" maxlength="5" placeholder="например, 19333"></label></div><button type="submit">Сохранить порты</button> <output role="status"></output></form><dl aria-live="polite"><dt>llama.cpp</dt><dd id="local-voice-llama">Не проверяется</dd><dt>GigaAM v4</dt><dd id="local-voice-model-status">Голосовой ввод выключен</dd></dl><button type="button" id="local-voice-refresh" disabled>Проверить подключение</button><p>Диктовка GigaAM использует отдельный совместимый адаптер, не llama.cpp.</p></section>` : ''};
  Object.assign(window.LocalVoice,{enabled,diagnostics});
  sync();
})();
