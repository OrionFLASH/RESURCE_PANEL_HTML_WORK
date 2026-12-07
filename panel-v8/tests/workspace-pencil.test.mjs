import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
const {chromium,webkit}=createRequire(import.meta.url)('../../node_modules/playwright');

test('Pencil collects an annotated local screenshot from a task dialog and exports ZIP',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try {
    const page=await browser.newPage({acceptDownloads:true,viewport:{width:1280,height:900}});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    // Force the manual fallback; no OS picker or capture of personal windows in tests.
    await page.addInitScript(()=>Object.defineProperty(navigator,'mediaDevices',{value:undefined}));
    await page.goto(new URL('../../workspace-v1/index.html',import.meta.url).href);
    await page.locator('#bug-pencil').click();
    await page.locator('#bug-editor').waitFor();
    assert.match(await page.locator('#bug-context').textContent(),/Ссылки/);
    await page.locator('#bug-cancel').click();
    await page.getByRole('button',{name:'Оформление',exact:true}).click();
    await page.locator('#bug-pencil').click();
    await page.locator('#bug-editor').waitFor();
    assert.match(await page.locator('#bug-context').textContent(),/Ссылки.*Меню «Рельефа»/);
    await page.locator('#bug-cancel').click();
    await page.getByRole('button',{name:'Закрыть меню',exact:true}).click();
    await page.locator('#tasks-nav > summary').click();
    await page.locator('[data-task-view=calendar]').click();
    const app=page.frameLocator('#tasks-pane');
    await app.getByRole('button',{name:'+ Новая задача',exact:true}).click();
    await app.getByLabel('Название',{exact:true}).fill('PRIVATE_QA_TASK');
    await app.getByRole('button',{name:'Добавить замечание для ИИ',exact:true}).click();
    await page.locator('#bug-editor').waitFor();
    assert.match(await page.locator('#bug-context').textContent(),/Создание и редактирование задач.*Новая задача/);
    const png=await page.screenshot();
    await page.locator('#bug-file').setInputFiles({name:'evidence.png',mimeType:'image/png',buffer:png});
    await page.locator('#bug-centered').click();
    await page.locator('#bug-annotation-comments textarea').fill('Проверить выделенную область');
    await page.locator('#bug-save').click();
    await page.locator('#bug-editor').waitFor({state:'hidden'});
    await app.getByRole('heading',{name:'Новая задача',exact:true}).waitFor();
    page.once('dialog',d=>d.accept());
    await app.getByRole('button',{name:'Назад без сохранения'}).click();
    await page.reload();
    await page.locator('#bug-open').click();
    await page.getByText('1. Проверить выделенную область',{exact:true}).waitFor();
    const [download]=await Promise.all([page.waitForEvent('download',{timeout:12000}),page.locator('#bug-download').click()]).catch(async error=>{
      throw new Error(`${error.message}\nExporter: ${await page.locator('#bug-list-error').textContent()}`);
    });
    const result=JSON.parse(execFileSync('python3',['-c',`import sys,zipfile,json\nwith zipfile.ZipFile(sys.argv[1]) as z:\n m=json.loads(z.read('reports/001/metadata.json'))\n print(json.dumps({'names':z.namelist(),'page':m['context']['page'],'window':m['context']['window'],'marks':m['screenshots'][0]['annotations'],'png':z.read('reports/001/screenshot.png')[:8].hex()}))`,await download.path()],{encoding:'utf8'}));
    assert.equal(result.page.title,'Создание и редактирование задач');
    assert.equal(result.window.title,'Новая задача');
    assert.equal(result.marks[0].comment,'Проверить выделенную область');
    assert.equal(result.png,'89504e470d0a1a0a');
    const metadata=execFileSync('/usr/bin/unzip',['-p',await download.path(),'reports/001/metadata.json'],{encoding:'utf8'});
    assert.doesNotMatch(metadata,/PRIVATE_QA_TASK/);
    assert.ok(result.names.includes('session.json'));
    assert.match(download.suggestedFilename(),/^Relief-bug-reports-.*\.zip$/);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('Pencil captures the real Chrome tab from a task dialog',{skip:!process.env.PENCIL_NATIVE},async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--auto-select-tab-capture-source-by-title=Relief Pencil QA','--enable-usermedia-screen-capturing']});
  try {
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo-calendar',import.meta.url).href);
    const app=page.frameLocator('#tasks-pane');
    await app.getByRole('button',{name:'+ Новая задача',exact:true}).click();
    await page.evaluate(()=>document.title='Relief Pencil QA');
    await app.getByRole('button',{name:'Добавить замечание для ИИ',exact:true}).click();
    await page.locator('#bug-editor').waitFor({timeout:15000});
    assert.match(await page.locator('#bug-capture-note').textContent(),/Снимок готов/);
    assert.ok(await page.locator('#bug-preview').evaluate(canvas=>canvas.width>=640&&canvas.height>=480));
    await page.locator('#bug-cancel').click();
    await page.locator('#bug-float-stop').click();
    await page.locator('#bug-float-stop').waitFor({state:'hidden'});
  } finally {await browser.close();}
});
