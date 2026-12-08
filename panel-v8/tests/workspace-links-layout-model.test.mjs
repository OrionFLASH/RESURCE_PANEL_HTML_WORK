import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Exercise the production fit without opening a browser or exporting test-only globals.
const url=new URL('../../workspace-v1/catalog/concepts.js',import.meta.url);
const source=readFileSync(url,'utf8').replace(/\}\)\(\);\s*$/, 'globalThis.fit = fitAllSections;})();');
const scope={
  document:{body:{dataset:{edition:'production'}},documentElement:{dataset:{}},querySelector:()=>null,addEventListener(){}},
  window:{RP:{store:{get:(_,fallback)=>fallback},ui:{},theme:{}},matchMedia:()=>({})},
  location:{search:'',hash:''},URLSearchParams,
};
runInNewContext(source,scope,{filename:url.pathname});

const geometry={minWidth:176,padding:4,heading:20,headingGap:3,groupGap:7,tileGap:3,minRow:34};
const fit=(groups,width,height,options=geometry)=>scope.fit(
  groups.reduce((sum,n)=>sum+n+1,0),width,height,{sizes:groups,...options});
const fullGroups=[14,14,14,14,16,16];
const filteredGroups=[8,8,8,8,8,8];

function occupied(groups,shape,options=geometry){
  const rows=groups.reduce((sum,n)=>sum+Math.ceil(n/shape.columns),0);
  return rows*shape.rowHeight+(rows-groups.length)*options.tileGap+
    groups.length*(2+options.padding*2+options.heading+options.headingGap)+(groups.length-1)*options.groupGap;
}

test('Grouped links allocate room to the displayed rows instead of using a flat catalog fit',()=>{
  const height=694;
  const full=fit(fullGroups,1612,height);
  const filtered=fit(filteredGroups,1612,height);
  assert.ok(filtered.rowHeight>=54,`Sparse sections should use the available height: ${filtered.rowHeight}px`);
  assert.ok(full.rowHeight>=34&&full.rowHeight<filtered.rowHeight);
  for(const [groups,shape] of [[fullGroups,full],[filteredGroups,filtered]]){
    assert.equal(shape.capacity,groups.reduce((sum,n)=>sum+n+1,0),'Headings and links stay on one scrollable page');
    assert.ok(occupied(groups,shape)<=height);
  }
  assert.ok(occupied(filteredGroups,filtered)>=height*.85);
});

test('Grouped links have readable rows and can overflow a narrow or short board',()=>{
  for(const [width,height,minRow] of [[266,686,40],[1110,181,34]]){
    const options={...geometry,minRow};
    const shape=fit(fullGroups,width,height,options);
    assert.equal(shape.rowHeight,minRow);
    assert.ok(occupied(fullGroups,shape,options)>height);
    assert.equal(shape.capacity,94,'Scrolling must not remove groups from the layout');
    if(width===266)assert.equal(shape.columns,1);
  }
});
