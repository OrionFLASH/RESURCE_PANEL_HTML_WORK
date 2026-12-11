import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {tmpdir} from 'node:os';
import {join,relative} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {chromium,webkit} from 'playwright';

test('Catalog preserves the selected layout across panes and fits tall route and section views',async t=>{
 const source=fileURLToPath(new URL('../../workspace-v1/',import.meta.url));
 const site=await mkdtemp(join(tmpdir(),'catalog-switch-'));
 const excluded=new Set(['navigator-data','.navigator-data','__pycache__']);
 await cp(source,site,{recursive:true,filter:path=>{
  const [dir,file]=relative(source,path).split(/[/\\]/);
  return !excluded.has(dir)&&!dir.startsWith('_node-probe-')&&(dir!=='data'||!file||file==='demo-data.js');
 }});
 const child=spawn(process.execPath,[join(site,'server.cjs'),'0'],{stdio:['ignore','pipe','pipe']});
 const closed=once(child,'close');
 t.after(async()=>{child.kill();await closed;await rm(site,{recursive:true,force:true});});
 const [line]=await Promise.race([once(createInterface({input:child.stdout}),'line'),closed.then(()=>{throw Error('Server exited before launch');})]);
 const url=new URL(line.replace(/^OPEN /,''));
 const {token}=JSON.parse(await readFile(join(site,'navigator-data/runtime.json'),'utf8'));
 const sections=Array.from({length:6},(_,i)=>({id:`fixture-${i}`,name:`Раздел ${i+1}`,icon:'layers'}));
 const routeIds=['chat','h-prom-a','kap-prom','dpm','acc-a'];
 const links=sections.flatMap((section,i)=>Array.from({length:8},(_,j)=>({id:j===0&&routeIds[i]?routeIds[i]:`fixture-${i}-${j}`,section:section.id,title:`Проверочная ссылка ${i+1}.${j+1}`,url:`https://example.invalid/${i}/${j}`,env:'PROM',seg:'ALPHA'})));
 const seed=await fetch(new URL('/__navigator/state',url),{method:'PUT',headers:{Origin:url.origin,'X-Navigator-Token':token,'Content-Type':'application/json'},body:JSON.stringify({revision:0,changes:{links:{sections,links},settings:{format:'relief-display-settings-v1',values:{style:'relief-opal',rp_groups:[]}}}})});
 assert.equal(seed.status,200);
 const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
 try{
  const context=await browser.newContext({viewport:{width:2300,height:1460}});
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
  await page.route(/^https?:\/\//,route=>new URL(route.request().url()).origin===url.origin?route.continue():route.abort());
  await page.goto(url.href);
  const grid=page.locator('#board-grid'), allSections=page.locator('#link-sections [data-id=""]');
  await grid.locator('.link-panel').first().waitFor();
  const expectFill=async style=>{
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const metric=await grid.evaluate(el=>({style:el.dataset.style,height:el.offsetHeight,pane:el.parentElement.clientHeight,scroll:el.parentElement.scrollHeight,
    lastGroup:el.lastElementChild?.getBoundingClientRect().bottom-el.getBoundingClientRect().top,
    tile:Math.max(0,...[...el.querySelectorAll('.catalog-group [data-catalog-link]')].map(link=>link.offsetHeight))}));
   assert.equal(metric.style,style);
   assert.ok(metric.scroll<=metric.pane+1,JSON.stringify(metric));
   if(style==='sections')assert.ok(metric.tile<=68&&metric.pane-metric.lastGroup<=8,JSON.stringify(metric));
   else assert.ok(metric.height>100&&metric.height<=1130,JSON.stringify(metric));
   return metric;
  };
  await page.getByRole('button',{name:'Все ссылки',exact:true}).click();
  await page.locator('#knowledge-nav').click();
  await allSections.click();
  assert.equal(await page.getByRole('button',{name:'Все ссылки',exact:true}).getAttribute('aria-pressed'),'true','Return via catalog root must not replace All links with grouped sections');
  for(let lap=0;lap<3;lap++){
   await page.reload();
   await grid.waitFor();
   assert.equal(await page.getByRole('button',{name:'Все ссылки',exact:true}).getAttribute('aria-pressed'),'true','Reload must preserve All links');
   if(!await page.locator('#tasks-nav').evaluate(node=>node.open)) await page.locator('#tasks-nav > summary').click();
   await page.locator('[data-task-view=board]').click();
   await page.frameLocator('#tasks-pane').locator('.board').waitFor();
   await page.reload();
   await page.frameLocator('#tasks-pane').locator('.board').waitFor();
   await page.locator('#links-nav > summary').click();
  }
  await page.getByRole('button',{name:'Обзор',exact:true}).click();
  await expectFill('routes');
  const other=await context.newPage();
  try{
   await other.goto('about:blank');await other.bringToFront();
   await page.bringToFront();await expectFill('routes');
  }finally{await other.close();}
  await page.locator('#tasks-nav > summary').click();
  await allSections.click();
  await expectFill('routes');
  await allSections.click();
  await expectFill('sections');
  const layouts=new Map();
  for(let lap=0;lap<8;lap++){
   await page.setViewportSize({width:lap%2?2300:1900,height:lap%2?1460:1080});
   for(const selector of ['[data-task-view=board]','[data-task-view=calendar]','[data-task-view=timeline]','#backup-nav','#knowledge-nav']){
    await page.locator(selector).click();
    if(selector==='[data-task-view=board]')await page.frameLocator('#tasks-pane').locator('.board').waitFor();
    await (lap%2?allSections:page.locator('#links-nav > summary')).click();
    const metric=await expectFill('sections');
    const size=lap%2;
    if(layouts.has(size))assert.deepEqual(metric,layouts.get(size),`Changed layout after ${selector}, lap ${lap+1}`);
    else layouts.set(size,metric);
   }
  }
  await page.setViewportSize({width:390,height:520});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const narrow=await grid.evaluate(el=>({style:el.dataset.style,scroll:el.parentElement.scrollHeight,pane:el.parentElement.clientHeight,horizontal:el.parentElement.scrollWidth-el.parentElement.clientWidth,row:el.querySelector('[data-catalog-link]').offsetHeight}));
  assert.equal(narrow.style,'sections');
  assert.ok(narrow.scroll>narrow.pane&&narrow.horizontal<=1&&narrow.row>=34,JSON.stringify(narrow));
 }finally{await browser.close();}
});

test('Catalog refits after returning from tasks, notes, and backups at a changed viewport',async()=>{
 const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(5000);
  await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
  await page.route(/^https?:\/\//,route=>route.abort());
  await page.goto(new URL('../../workspace-v1/index.html',import.meta.url).href);
  const grid=page.locator('#board-grid'), links=page.locator('#links-nav > summary');
  const measure=()=>grid.evaluate(el=>{
   const board=el.parentElement.getBoundingClientRect();
   const panels=[...el.querySelectorAll('.link-panel')];
   const tiles=[...el.querySelectorAll('[data-catalog-link]')];
   return {style:el.dataset.style,row:parseFloat(el.style.getPropertyValue('--row-height')),count:tiles.length,
    escaped:tiles.filter(tile=>{
     const rect=tile.getBoundingClientRect(), boundary=tile.closest('.link-panel,.catalog-group')?.getBoundingClientRect()||board;
     const label=tile.querySelector('.item-name').getBoundingClientRect();
     return rect.height<20||rect.width<35||rect.top<boundary.top-1||rect.right>boundary.right+1||
      (boundary!==board&&rect.bottom>boundary.bottom+1)||label.top<rect.top-1||label.bottom>rect.bottom+1||label.width<8;
    }).length,
    panels:panels.filter(panel=>panel.getBoundingClientRect().bottom>board.bottom+1).length};
  });
  const stable=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const expectLayout=async(label)=>{
   await grid.waitFor();await stable();
   const layout=await measure();
   assert.ok(layout.count>0&&layout.row>=22&&!layout.escaped&&!layout.panels,`${label}: ${JSON.stringify(layout)}`);
   return layout;
  };
  const task=page.locator('#tasks-nav > summary');
  const menu=page.locator('#task-sections');
  await grid.locator('.link-panel').first().waitFor();
  await expectLayout('overview');
  await task.click();
  for(const [name,width,height] of [['Канбан',1024,600],['Лента дня',1440,740],['Календарь',740,570],['Создание и редактирование задач',390,844],['Канбан',740,430],['Лента дня',800,330]]){
   await menu.getByRole('button',{name,exact:true}).click();
   await page.frameLocator('#tasks-pane').locator('body').waitFor();
   await page.setViewportSize({width,height});
   await links.click();
   await expectLayout(name);
  }
  await page.setViewportSize({width:390,height:844});
  await page.locator('#link-sections [data-id=""]').click();
  await expectLayout('narrow groups');
  await menu.getByRole('button',{name:'Канбан',exact:true}).click();
  await links.click();
  await expectLayout('narrow groups after Kanban');
  await page.getByRole('button',{name:'Все ссылки',exact:true}).click();
  await expectLayout('narrow all links');
  await page.setViewportSize({width:1280,height:720});
  await page.locator('#link-sections [data-id=comms]').click();
  const section=await expectLayout('section');
  for(const id of ['knowledge-nav','backup-nav']){
   await page.locator('#'+id).click();
   await links.click();
   assert.deepEqual(await expectLayout(id),section);
  }
  await page.locator('#link-sections [data-id=""]').click();
  const groups=await expectLayout('groups');
  await menu.getByRole('button',{name:'Канбан',exact:true}).click();
  await links.click();
  assert.deepEqual(await expectLayout('groups after Kanban'),groups);
  await page.getByRole('button',{name:'Обзор',exact:true}).click();
  await menu.getByRole('button',{name:'Канбан',exact:true}).click();
  await page.setViewportSize({width:1100,height:110});
  await links.click();
  await stable();
  const short=await grid.evaluate(el=>({row:parseFloat(el.style.getPropertyValue('--row-height')),height:el.parentElement.clientHeight,overflow:getComputedStyle(el.parentElement).overflowY}));
  assert.ok(short.row>=34&&short.overflow==='auto',`Short window must scroll rather than crush the rows: ${JSON.stringify(short)}`);
 }finally{await browser.close();}
});

test('All sections shows every visible group and fits their links on one desktop screen',async()=>{
 const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 try {
  const page=await browser.newPage({viewport:{width:1280,height:720}});page.setDefaultTimeout(4000);
  await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
  await page.goto(new URL('../../workspace-v1/index.html',import.meta.url).href);
  await page.locator('#link-sections [data-id=""]').click();
  const board=page.locator('#board-grid');
  const defaults=['comms','heroes','kap','sup','access','itsm'];
  const expected=await page.evaluate(ids=>RP_LINKS.links.filter(l=>ids.includes(l.section)).map(l=>l.id).sort(),defaults);
  const all=await page.evaluate(()=>RP_LINKS.links.map(l=>l.id).sort());
  const displayed=()=>board.locator('[data-catalog-link]').evaluateAll(els=>els.map(e=>e.dataset.catalogLink).sort());
  assert.deepEqual(await displayed(),expected);
  await board.getByRole('heading',{name:/Коммуникации/}).waitFor();
  const groups=board.locator('.catalog-group');
  assert.deepEqual(await groups.evaluateAll(nodes=>nodes.map(node=>({section:node.querySelector('h2').dataset.section,links:[...node.querySelectorAll('[data-catalog-link]')].map(link=>link.dataset.catalogLink).sort()}))),
    await page.evaluate(ids=>RP_LINKS.sections.filter(s=>ids.includes(s.id)).map(s=>({section:s.id,links:RP_LINKS.links.filter(l=>l.section===s.id).map(l=>l.id).sort()})),defaults));
  assert.ok(await groups.evaluateAll(nodes=>nodes.every((node,i)=>getComputedStyle(node).borderTopWidth!=='0px'&&(!i||node.getBoundingClientRect().top>nodes[i-1].getBoundingClientRect().bottom))));
  assert.equal(await page.locator('#catalog').getAttribute('data-pages'),'1');
  assert.ok(await board.evaluate(el=>el.scrollHeight<=el.parentElement.clientHeight+1),'All cards should fit at 1280×720');
  const layout=()=>groups.evaluateAll(nodes=>nodes.map(group=>{
    const grid=group.querySelector('.catalog-group-links');
    const tiles=[...grid.querySelectorAll('.resource')];
    const minLabel=Math.min(...tiles.map(tile=>tile.querySelector('.item-name').getBoundingClientRect().width));
    const first=tiles[0].getBoundingClientRect();
    const sameRow=tiles.filter(tile=>Math.abs(tile.getBoundingClientRect().top-first.top)<1);
    return {group:group.querySelector('h2').dataset.section,minLabel,unused:grid.getBoundingClientRect().right-sameRow.at(-1).getBoundingClientRect().right};
  }));
  for(const [width,height] of [[1280,720],[1920,1080]]) {
    await page.setViewportSize({width,height});
    const metrics=await layout();
    assert.ok(metrics.every(group=>group.minLabel>=72&&group.unused<=2),JSON.stringify({width,metrics}));
  }
  await page.setViewportSize({width:1280,height:720});
  await page.locator('#lock').click();
  await page.getByRole('button',{name:'Видимые разделы',exact:true}).click();
  const controls=page.locator('#pref-sections');
  assert.deepEqual(await controls.locator('[data-action=group][aria-pressed=true]').evaluateAll(els=>els.map(e=>e.dataset.id)),defaults);
  await controls.getByRole('button',{name:'Показать все разделы'}).click();
  await page.reload();
  await page.locator('#link-sections [data-id=""]').click();
  assert.deepEqual(await displayed(),all,'An explicit show-all preference survives reload');
  await page.evaluate(()=>RP.store.set('rp_groups',['comms']));
  await page.reload();
  await page.locator('#link-sections [data-id=""]').click();
  assert.equal(await board.locator('[data-section=comms]').count(),0,'Hidden sections are not included in All sections');
  await page.locator('#views [data-id=all]').click();
  assert.equal(await board.locator('[data-catalog-link]').count(),all.length);
  await page.setViewportSize({width:390,height:750});
  assert.equal(await board.locator('[data-catalog-link]').count(),all.length);
 }finally{await browser.close();}
});

test('Returning from Kanban keeps route cards and All sections at their visible sizes',async()=>{
 const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 try {
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(6000);
  await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
  await page.route(/^https?:\/\//,route=>route.abort());
  await page.goto(new URL('../../workspace-v1/index.html',import.meta.url).href);
  const links=page.locator('#links-nav > summary');
  const allSections=page.getByRole('button',{name:'Все разделы',exact:true});
  const grid=page.locator('#board-grid');
  const rowHeight=()=>grid.evaluate(el=>parseFloat(el.style.getPropertyValue('--row-height')));
  const cardHeight=selector=>grid.locator(selector).first().evaluate(el=>el.offsetHeight);
  const waitForLayout=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await grid.locator('.link-panel [data-catalog-link]').first().waitFor();
  await waitForLayout();
  const routesHeight=await cardHeight('.link-panel');
  assert.ok(routesHeight>100);
  const visibleRowHeight=await rowHeight();

  await page.locator('#tasks-nav > summary').click();
  const kanban=page.frameLocator('#tasks-pane').getByRole('heading',{name:'Канбан',exact:true});
  await kanban.waitFor();
  await waitForLayout();
  assert.equal(await rowHeight(),visibleRowHeight,'Hidden catalog must not replace the visible row height');

  await allSections.click();
  assert.equal(await grid.getAttribute('data-style'),'routes','Returning via All sections must keep the overview');
  assert.equal(await cardHeight('.link-panel'),routesHeight);

  await page.getByRole('button',{name:'Канбан',exact:true}).click();
  await kanban.waitFor();
  await links.click();
  assert.equal(await cardHeight('.link-panel'),routesHeight);

  await allSections.click();
  const sectionCardHeight=await cardHeight('.catalog-group [data-catalog-link]');
  assert.ok(sectionCardHeight>=24);
  await page.getByRole('button',{name:'Канбан',exact:true}).click();
  await kanban.waitFor();
  await waitForLayout();
  await allSections.click();
  assert.equal(await cardHeight('.catalog-group [data-catalog-link]'),sectionCardHeight);
 }finally{await browser.close();}
});

test('Report 001: grouped working links use the available height after returning from Tasks',async t=>{
 const source=fileURLToPath(new URL('../../workspace-v1/',import.meta.url));
 const root=await mkdtemp(join(tmpdir(),'catalog-layout-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 await cp(source,root,{recursive:true,filter:path=>{
  const [dir,file]=relative(source,path).split(/[/\\]/);
  return !/^\.?navigator-data$|^_node-probe-|^node-probe\.cjs$|^__pycache__$/.test(dir)&&
    (dir!=='data'||!file||file==='demo-data.js');
 }});
 const sizes=[14,14,14,14,16,16];
 const sections=sizes.map((_,i)=>({id:`fixture-${i}`,name:`Test section ${i+1}`,icon:'layers'}));
 const links=sections.flatMap(({id},i)=>Array.from({length:sizes[i]},(_,j)=>({
  id:`${id}-link-${j}`,section:id,title:`Example resource ${i+1}.${j+1} with a longer title`,
  url:`https://example.invalid/${i}/${j}`,icon:'link',env:j<8?'PROM':'PSI',
  seg:j%2?'ALPHA':'SIGMA',fav:j<2,meet:i===0&&j>=8&&j<11,
 })));
 const fixture={
  'links.js':['RP_LINKS',{sections,links}],
  'display-settings.js':['RELIEF_DISPLAY_SETTINGS',{format:'relief-display-settings-v1',values:{style:'relief-bay',theme:'dark',rp_groups:[]}}],
  'tasks-data.js':['RELIEF_TASKS_FILE',null],
  'notes-data.js':['RELIEF_NOTES_FILE',null],
  'contacts-data.js':['RELIEF_CONTACTS_FILE',null],
 };
 await Promise.all(Object.entries(fixture).map(([name,[key,value]])=>
  writeFile(join(root,'data',name),`window.${key} = ${JSON.stringify(value)};\n`)));
 const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
 t.after(()=>browser.close());
 const desktop={width:1862,height:916};
 const page=await browser.newPage({viewport:desktop});
 page.setDefaultTimeout(5000);
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));
 await page.route(/^https?:\/\//,route=>route.abort());
 await page.goto(pathToFileURL(join(root,'index.html')).href+'?mode=work');
 const allSections=page.locator('#link-sections [data-id=""]');
 const grid=page.locator('#board-grid');
 const board=page.locator('#board-body');
 const task=page.locator('#tasks-nav > summary');
 const linksSummary=page.locator('#links-nav > summary');
 const measure=async()=>{
  await grid.waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  return grid.evaluate(el=>{
   const pane=el.parentElement;
   const groups=[...el.querySelectorAll('.catalog-group')];
   const cards=groups.flatMap(group=>[...group.querySelectorAll('[data-catalog-link]')]);
   const hidden=cards.filter(card=>{
    const rect=card.getBoundingClientRect();
    const title=card.querySelector('.item-name').getBoundingClientRect();
    const group=card.closest('.catalog-group').getBoundingClientRect();
    return rect.right>group.right+1||rect.bottom>group.bottom+1||title.width<72||title.top<rect.top-1||title.bottom>rect.bottom+1;
   });
   return {groups:groups.map(group=>{
    const section=group.querySelector('h2').dataset.section;
    const tiles=[...group.querySelectorAll('[data-catalog-link]')];
    return {section,ids:tiles.map(card=>card.dataset.catalogLink),matching:tiles.every(card=>card.dataset.section===section)};
   }),row:Math.min(...cards.map(card=>card.getBoundingClientRect().height)),escaped:hidden.length,
   height:pane.clientHeight,occupied:el.offsetHeight,scrollHeight:pane.scrollHeight,
   overflow:getComputedStyle(pane).overflowY,horizontal:pane.scrollWidth-pane.clientWidth};
  });
 };
 const expectGroups=(layout,visible)=>{
  assert.deepEqual(layout.groups,sections.map(({id})=>({section:id,matching:true,ids:visible.filter(link=>link.section===id).map(link=>link.id)})));
  assert.equal(layout.escaped,0);
  assert.ok(layout.horizontal<=1);
 };
 await allSections.click();
 const full=await measure();
 expectGroups(full,links);
 assert.ok(full.row>=34&&full.occupied>=full.height*.9&&full.scrollHeight<=full.height+1,JSON.stringify(full));
 await page.locator('#filter-button').click();
 await page.locator('#fEnv [data-val="PROM"]').click();
 await page.keyboard.press('Escape');
 const visible=links.filter(link=>link.env==='PROM');
 const filtered=await measure();
 expectGroups(filtered,visible);
 assert.ok(filtered.row>=54&&filtered.row>full.row&&filtered.occupied>=filtered.height*.85&&filtered.scrollHeight<=filtered.height+1,JSON.stringify(filtered));
 await task.click();
 await page.frameLocator('#tasks-pane').getByRole('heading',{name:'Канбан',exact:true}).waitFor();
 await linksSummary.click();
 assert.deepEqual(await measure(),filtered);
 for(const [viewport,minRow] of [[{width:390,height:844},40],[{width:1100,height:430},34]]){
  await task.click();
  await page.setViewportSize(viewport);
  await allSections.click();
  const small=await measure();
  expectGroups(small,visible);
  assert.ok(small.row>=minRow&&small.overflow==='auto'&&small.scrollHeight>small.height,JSON.stringify(small));
  const tail=grid.locator(`[data-catalog-link="${visible.at(-1).id}"]`);
  assert.ok(await board.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop>0;}));
  await tail.scrollIntoViewIfNeeded();
  const [paneRect,tailRect]=await Promise.all([board.boundingBox(),tail.boundingBox()]);
  assert.ok(tailRect.y+tailRect.height<=paneRect.y+paneRect.height+1);
 }
 await task.click();
 await page.setViewportSize(desktop);
 await linksSummary.click();
 assert.deepEqual(await measure(),filtered);
 assert.equal(await allSections.getAttribute('aria-pressed'),'true');
 assert.deepEqual(errors,[]);
});
