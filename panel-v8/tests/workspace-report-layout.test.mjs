import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';

const entry=new URL('../../workspace-v1/index.html?mode=demo#demo',import.meta.url).href;
test('Kanban aligns desktop commands and legend columns, and the phone can still scroll',async()=>{
  const browser=process.env.WORKSPACE_WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'});
  try{
    const page=await browser.newPage({viewport:{width:1862,height:858}});
    page.setDefaultTimeout(6000);
    await page.route(/^https?:\/\//,route=>route.abort());
    await page.goto(entry);
    const app=page.frameLocator('#tasks-pane');
    const controls=app.locator('.workspace-command-row');
    await controls.locator('#board-filter-button').waitFor();
    const tops=await controls.evaluate(row=>['[data-action=new]','[data-action=outlook]','#search','#board-filter-button','#board-done','#board-cancelled','[data-action=clear]'].map(sel=>row.querySelector(sel).getBoundingClientRect().top));
    await page.getByRole('button',{name:'Легенда',exact:true}).click();
    const legend=app.getByRole('dialog',{name:'Легенда карточек'});
    const geometry=await legend.locator('.card-legend').evaluate(grid=>[...grid.querySelectorAll('section')].map(section=>{
      const card=section.getBoundingClientRect();
      return {top:card.top,bottom:card.bottom,descriptionStarts:[...section.querySelectorAll('li>div')].map(node=>node.getBoundingClientRect().left-card.left)};
    }));
    assert.equal(Math.max(...tops)-Math.min(...tops)<=1,true,JSON.stringify(tops));
    assert.ok(geometry.length===4);
    assert.ok(Math.max(...geometry.map(card=>card.top))-Math.min(...geometry.map(card=>card.top))<=1);
    assert.ok(Math.max(...geometry.map(card=>card.bottom))-Math.min(...geometry.map(card=>card.bottom))<=1);
    for(const card of geometry)assert.ok(Math.max(...card.descriptionStarts)-Math.min(...card.descriptionStarts)<=1,JSON.stringify(card));
    await page.setViewportSize({width:390,height:844});
    const narrow=await legend.evaluate(node=>({viewport:innerWidth,client:node.clientWidth,scroll:node.scrollWidth,overflow:[...node.querySelectorAll('*')].filter(el=>el.getBoundingClientRect().right>node.getBoundingClientRect().right+1).map(el=>el.tagName+':'+el.textContent.slice(0,40)).slice(0,12)}));
    assert.ok(narrow.scroll<=narrow.client,JSON.stringify(narrow));
    await legend.getByRole('button',{name:'Закрыть данные',exact:true}).click();
    assert.equal(await controls.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
  }finally{await browser.close();}
});
