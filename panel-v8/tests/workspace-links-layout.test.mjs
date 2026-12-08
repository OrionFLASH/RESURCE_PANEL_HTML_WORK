import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';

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
