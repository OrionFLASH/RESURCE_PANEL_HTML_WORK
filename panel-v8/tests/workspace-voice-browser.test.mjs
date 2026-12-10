import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {cp, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {createInterface} from 'node:readline';
import {test} from 'node:test';

const require = createRequire(import.meta.url);
const {chromium, webkit} = require(process.env.NAVIGATOR_PLAYWRIGHT || '../../node_modules/playwright');

test('Dictation is opt-in, cancels capture and late replies, and inserts only on demand', async t => {
  const root = await mkdtemp(join(tmpdir(), 'nav-voice-browser-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  await cp(new URL('../../workspace-v1/', import.meta.url), root, {recursive:true,
    filter: path => !/[/\\](?:\.?navigator-data|__pycache__)(?:[/\\]|$)/.test(path)});
  const env = {...process.env, NAVIGATOR_VOICE_PORT:'', NAVIGATOR_VOICE_TOKEN:''};
  const child = spawn(process.execPath, ['server.cjs', '0'], {cwd:root, env, stdio:['ignore','pipe','inherit']});
  const exit = once(child, 'close');
  const lines = createInterface({input:child.stdout});
  let browser;
  t.after(async () => {try {await browser?.close();} finally {child.kill(); await exit;}});
  let origin;
  for await (const line of lines) if (line.startsWith('OPEN ')) {origin = line.slice(5); break;}
  assert.ok(origin);
  browser = await (process.env.WORKSPACE_WEBKIT ? webkit : chromium).launch();
  const context = await browser.newContext({viewport:{width:1440,height:900}});
  await context.addInitScript(() => {
    if (window === parent) return;
    window.fixture = {requests:0, tracks:[]};
    // Real WebAudio graph; replace only the microphone source/permission boundary.
    navigator.mediaDevices.getUserMedia = async () => {
      fixture.requests++;
      const audio = new AudioContext();
      const osc = audio.createOscillator(), dest = audio.createMediaStreamDestination();
      osc.connect(dest); osc.start(); await audio.resume();
      const track = dest.stream.getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => {stop(); osc.stop(); void audio.close();};
      fixture.tracks.push(track);
      if (fixture.delay) await new Promise(resolve => {fixture.release = resolve;});
      return dest.stream;
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  const errors = [], requests = [];
  page.on('pageerror', err => errors.push(err.message));
  const statusCalls = [];
  page.on('request', req => {
    if (/voice\/transcribe|voice-pcm/.test(req.url())) requests.push(req);
    if (req.url().endsWith('/__navigator/voice/status')) statusCalls.push(req);
  });
  await page.goto(origin);
  await page.locator('#tasks-nav').click();
  const app = page.frameLocator('#tasks-pane');
  const frame = page.frames().find(frame => frame.url().includes('task-view.html'));
  const nav = page.locator('#task-sections');
  const openSettings = () => page.getByRole('button',{name:'Настройки задач',exact:true}).click();
  assert.equal(await nav.locator('[data-task-view=editor]').count(),0);
  const openEditor = async () => {
    await nav.locator('[data-task-view=board]').click();
    const resume=page.locator('#task-resume-draft');
    if(await resume.isVisible())await resume.click();
    else await app.getByRole('button',{name:'Создать задачу во входящих'}).click();
  };
  const toggle = app.getByRole('switch',{name:'Голосовой ввод'});
  const field = app.locator('#task-form [name=title]');
  const mic = app.getByRole('button',{name:'Диктовать: Название',exact:true});
  const stopped = () => frame.waitForFunction(() => fixture.tracks.length === fixture.requests && fixture.tracks.every(track => track.readyState === 'ended'));
  await openSettings(); await toggle.waitFor();
  assert.equal(await toggle.isChecked(), false);
  await openEditor(); await field.fill('Исходный текст');
  assert.equal(await mic.count(), 0);
  assert.equal(await frame.evaluate(() => fixture.requests), 0);
  assert.equal(requests.length, 0);
  assert.equal(statusCalls.length, 0);
  await openSettings();
  const settings = app.locator('.voice-settings');
  await settings.getByRole('combobox',{name:'Модель распознавания'}).waitFor({state:'attached'});
  const statusRequest = page.waitForRequest(req => req.url().endsWith('/__navigator/voice/status'));
  await toggle.check();
  await statusRequest;
  await settings.getByText('Адаптер не настроен',{exact:true}).waitFor();
  await settings.getByText('Нет ответа на локальном порту',{exact:true}).waitFor();
  assert.equal(await settings.getByRole('combobox',{name:'Модель распознавания'}).inputValue(), 'gigaam-v4');
  await page.locator('#workspace-quick').click();
  const taskQuick = app.locator('#quick-dialog');
  await taskQuick.getByRole('button',{name:/Диктовать/}).waitFor();
  await taskQuick.getByRole('button',{name:'Закрыть быстрый ввод'}).click();
  await page.locator('#links-nav').click();
  await page.locator('#workspace-quick').click();
  const shellQuick = page.locator('#workspace-quick-dialog');
  await shellQuick.getByRole('button',{name:/Диктовать/}).waitFor();
  await shellQuick.getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.locator('#tasks-nav').click();
  await openEditor(); await mic.waitFor();
  assert.equal(requests.length, 0);
  assert.equal(await frame.evaluate(() => fixture.requests), 0);
  await mic.click();
  await app.getByText('Локальный GigaAM v4 не настроен.',{exact:true}).waitFor();
  assert.equal(await frame.evaluate(() => fixture.requests),0);
  assert.equal(requests.length,0);
  await app.locator('.voice-panel').getByRole('button',{name:'Отмена',exact:true}).click();
  await page.route('**/__navigator/voice/status',route=>route.fulfill({json:{llama:'unavailable',gigaam:'available'}}));
  await mic.click();
  await app.getByText('Идёт запись', {exact:false}).first().waitFor();
  await page.waitForTimeout(500);
  await app.getByRole('button',{name:'Остановить',exact:true}).click();
  await app.getByText('Локальный GigaAM v4 не настроен.',{exact:true}).waitFor();
  await stopped(); assert.equal(await field.inputValue(), 'Исходный текст');
  await app.locator('.voice-panel').getByRole('button',{name:'Отмена',exact:true}).click();
  const afterUnavailable = requests.length;
  await mic.click();
  await app.getByText('Идёт запись', {exact:false}).first().waitFor();
  await app.locator('.voice-panel').getByRole('button',{name:'Отмена',exact:true}).click();
  await stopped();
  assert.equal(requests.length, afterUnavailable);

  let release, received;
  const sent = new Promise(resolve => {received = resolve;});
  await page.route('**/__navigator/voice/transcribe', async route => {
    const audio = route.request().postDataBuffer();
    assert.equal(audio.toString('ascii', 0, 4), 'RIFF');
    assert.equal(audio.readUInt32LE(24), 16000);
    assert.ok(audio.length > 1000);
    if (!release) await new Promise(resolve => {release = resolve; received();});
    await route.fulfill({json:{text:'Результат диктовки'}}).catch(() => {});
  });
  async function record() {
    await mic.click();
    await app.getByText('Идёт запись', {exact:false}).first().waitFor();
    await page.waitForTimeout(500);
    await app.getByRole('button',{name:'Остановить',exact:true}).click();
  }
  await record(); await sent;
  // Disable from a second same-origin tab while the editor and request stay open.
  const second = await context.newPage();
  await second.goto(origin);
  await second.locator('#tasks-nav').click();
  await second.getByRole('button',{name:'Настройки задач',exact:true}).click();
  await second.frameLocator('#tasks-pane').getByRole('switch',{name:'Голосовой ввод'}).uncheck();
  await mic.waitFor({state:'detached'});
  release(); await second.close();
  assert.equal(await mic.count(), 0);
  assert.equal(await field.inputValue(), 'Исходный текст');
  assert.equal(await app.getByText('Результат диктовки',{exact:true}).count(), 0);
  await stopped();
  const networkCount = requests.length;
  await openSettings(); await toggle.check(); await openEditor();
  await frame.evaluate(() => {fixture.delay = true;});
  await mic.click(); await frame.waitForFunction(() => !!fixture.release);
  await openSettings(); await toggle.uncheck();
  await frame.evaluate(() => {fixture.release(); fixture.delay = false;});
  await stopped(); assert.equal(requests.length, networkCount);

  await toggle.check(); await openEditor(); await record();
  await app.getByText('Результат диктовки',{exact:true}).waitFor();
  assert.equal(await field.inputValue(), 'Исходный текст');
  await app.getByRole('button',{name:'Вставить',exact:true}).click();
  assert.equal(await field.inputValue(), 'Исходный текст Результат диктовки');
  assert.equal((await (await page.request.get(`${origin}__navigator/state`)).json()).revision, 0);
  await app.getByRole('button',{name:'Добавить этап',exact:true}).first().click();
  await app.getByRole('button',{name:'Диктовать: Описание этапа',exact:true}).waitFor();
  assert.deepEqual(errors, []);
});
