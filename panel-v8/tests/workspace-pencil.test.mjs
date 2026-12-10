import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {execFileSync,spawn} from 'node:child_process';
import {cp,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
const {chromium,webkit}=createRequire(import.meta.url)('playwright');
const launch=()=>process.env.WORKSPACE_WEBKIT?webkit.launch():chromium.launch(process.env.PLAYWRIGHT_BROWSERS_PATH?{}:{channel:'chrome'});

test('Pencil stays at the bottom of the left rail outside the workspace',async()=>{
  const browser=await launch();
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    await page.addInitScript(()=>Object.defineProperty(navigator,'mediaDevices',{value:undefined}));
    page.setDefaultTimeout(5000);
    await page.goto(new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href,{waitUntil:'commit'});
    for(const viewport of [{width:1280,height:900},{width:460,height:650}]){
      await page.setViewportSize(viewport);
      await page.locator('#workspace-versions').evaluate(footer=>{
        const pencil=document.querySelector('#bug-float');
        const rail=footer.closest('#section-rail');
        const box=footer.getBoundingClientRect();
        const rows=[...footer.children];
        if(footer.parentElement!==rail||footer.previousElementSibling!==pencil||rows.length!==2||box.bottom>rail.getBoundingClientRect().bottom)
          throw Error('Versions must be docked below the pencil as two rows');
        const front=rows[0].querySelector('time'), back=rows[1].querySelector('time');
        if(!/^\d+\.\d+\.\d+$/.test(rows[0].querySelector('#frontend-version').textContent)||rows[1].querySelector('#backend-version').textContent!=='—'||!front?.dateTime||!back?.hidden)throw Error('Incorrect offline release metadata');
        if(parseFloat(getComputedStyle(footer).fontSize)>11)throw Error('Version text is not compact');
      });
      await page.locator('#bug-pencil').evaluate(button=>{
        const rail=button.closest('#section-rail');
        assertGeometry(rail,button);
        function assertGeometry(rail,button){
          if(!rail)throw Error('Pencil is outside the left rail');
          const box=rail.getBoundingClientRect(), panel=button.parentElement.getBoundingClientRect();
          const footer=rail.querySelector('#workspace-versions').getBoundingClientRect();
          if(panel.width===0||panel.right>box.right||panel.bottom>footer.top||footer.top-panel.bottom>12)throw Error('Pencil is not docked at the rail bottom');
        }
      });
    }
    await page.locator('#bug-pencil').click();
    await page.locator('#bug-editor').waitFor();
    await page.locator('#bug-minimize').click();
    await page.locator('#section-rail #bug-pencil').click();
    await page.locator('#bug-editor').waitFor();
    await page.locator('#bug-cancel').click();
    await page.locator('#section-rail #bug-open').click();
    await page.locator('#bug-list').waitFor();
  }finally{await browser.close();}
});

test('Pencil collects an annotated local screenshot from a task dialog and exports ZIP',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'navigator-pencil-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await cp(fileURLToPath(new URL('../../workspace-v1/',import.meta.url)),dir,{recursive:true,filter:source=>!['navigator-data','.navigator-data'].includes(source.split(/[/\\]/).at(-1))});
  const server=spawn(process.execPath,[join(dir,'server.cjs'),'0'],{stdio:['ignore','pipe','inherit']});
  const closed=once(server,'close');
  t.after(async()=>{server.kill();await closed;});
  const lines=createInterface({input:server.stdout});
  const [line]=await Promise.race([once(lines,'line'),closed.then(()=>{throw Error('Server exited before OPEN');})]);
  const origin=line.match(/^OPEN (http:\/\/127\.0\.0\.1:\d+\/)$/)[1];
  const browser=await launch();
  try {
    const page=await browser.newPage({acceptDownloads:true,viewport:{width:1280,height:900}});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    // Force the manual fallback; no OS picker or capture of personal windows in tests.
    await page.addInitScript(()=>Object.defineProperty(navigator,'mediaDevices',{value:undefined}));
    await page.route(/^https?:\/\//,route=>route.request().url().startsWith(origin)?route.continue():route.abort());
    await page.goto(origin);
    assert.equal(await page.locator('#frontend-version').textContent(),await page.evaluate(()=>window.RP_VERSION.version));
    const liveVersion=await page.evaluate(async()=> (await (await fetch('/__navigator/status')).json()).backendVersion);
    assert.equal(await page.locator('#backend-version').textContent(),liveVersion);
    const releasedAt=await page.evaluate(async()=> (await (await fetch('/__navigator/status')).json()).backendReleasedAt);
    assert.match(releasedAt,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.equal(await page.locator('#backend-release').getAttribute('datetime'),releasedAt);
    for(const width of [1920,1280,460,320]){
      await page.setViewportSize({width,height:900});
      const fits=await page.locator('#workspace-versions').evaluate(footer=>{
        const rail=footer.parentElement.getBoundingClientRect();
        return [...footer.children].map(row=>{
          const time=row.querySelector('time');const bounds=time.getBoundingClientRect();
          return {text:time.textContent,visible:bounds.width>0,right:bounds.right,rail:rail.right,scroll:row.scrollWidth,client:row.clientWidth,height:row.clientHeight,line:parseFloat(getComputedStyle(row).lineHeight)};
        });
      });
      assert.ok(fits.every(r=>/^\d\d\.\d\d\.\d\d \d\d:\d\d$/.test(r.text)&&r.visible&&r.right<=r.rail+0.5&&r.scroll<=r.client+1&&r.height<=r.line+1),`Both version rows fit at ${width}px: ${JSON.stringify(fits)}`);
    }
    await page.setViewportSize({width:1280,height:900});
    await page.locator('#bug-pencil').click();
    await page.locator('#bug-editor').waitFor();
    assert.match(await page.locator('#bug-context').textContent(),/Ссылки/);
    await page.locator('#bug-cancel').click();
    await page.getByRole('button',{name:'Оформление',exact:true}).click();
    await page.keyboard.press('Alt+Shift+KeyB');
    await page.locator('#bug-editor').waitFor();
    assert.match(await page.locator('#bug-context').textContent(),/Ссылки.*Меню «Рельефа»/);
    await page.locator('#bug-cancel').click();
    await page.getByRole('button',{name:'Закрыть меню',exact:true}).click();
    await page.locator('#tasks-nav > summary').click();
    await page.locator('[data-task-view=board]').click();
    const app=page.frameLocator('#tasks-pane');
    await app.getByRole('button',{name:'+ Новая задача',exact:true}).click();
    await app.getByLabel('Название',{exact:true}).fill('PRIVATE_QA_TASK');
    await app.getByRole('button',{name:'Добавить замечание для ИИ',exact:true}).click();
    await page.locator('#bug-editor').waitFor();
    assert.match(await page.locator('#bug-context').textContent(),/Канбан.*Новая задача/);
    const png=await page.screenshot();
    await page.locator('#bug-file').setInputFiles({name:'evidence.png',mimeType:'image/png',buffer:png});
    await page.locator('#bug-centered').click();
    await page.locator('#bug-annotation-comments textarea').fill('Проверить выделенную область');
    await page.locator('#bug-save').click();
    await page.locator('#bug-editor').waitFor({state:'hidden'});
    await app.getByRole('heading',{name:'Новая задача',exact:true}).waitFor();
    page.once('dialog',d=>d.accept());
    await app.getByRole('button',{name:'Назад без сохранения'}).click();
    await page.evaluate(()=>NavigatorStore.flush());
    await page.reload();
    await page.locator('#bug-open').click();
    await page.getByText('1. Проверить выделенную область',{exact:true}).waitFor();
    const [download]=await Promise.all([page.waitForEvent('download',{timeout:12000}),page.locator('#bug-download').click()]).catch(async error=>{
      throw new Error(`${error.message}\nExporter: ${await page.locator('#bug-list-error').textContent()}`);
    });
    const result=JSON.parse(execFileSync('python3',['-c',`import sys,zipfile,json\nwith zipfile.ZipFile(sys.argv[1]) as z:\n m=json.loads(z.read('reports/001/metadata.json'))\n print(json.dumps({'names':z.namelist(),'page':m['context']['page'],'window':m['context']['window'],'marks':m['screenshots'][0]['annotations'],'png':z.read('reports/001/screenshot.png')[:8].hex()}))`,await download.path()],{encoding:'utf8'}));
    assert.equal(result.page.title,'Канбан');
    assert.equal(result.window.title,'Новая задача');
    assert.equal(result.marks[0].comment,'Проверить выделенную область');
    assert.equal(result.png,'89504e470d0a1a0a');
    const metadata=execFileSync('python3',['-c',"import sys,zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read('reports/001/metadata.json'))",await download.path()],{encoding:'utf8'});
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
