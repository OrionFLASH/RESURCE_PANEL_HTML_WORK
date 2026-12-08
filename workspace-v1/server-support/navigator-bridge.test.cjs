const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const source=()=>readFileSync(require('node:path').join(__dirname,'../server-client.js'),'utf8');
const initial=(revision=0,data={})=>({version:1,revision,updatedAt:'test',data});
function setup({boot={state:initial(),token:'test-token',installationId:'test-install'},db=new Map(),fetch,search='',protocol='http:'}={}){
  const sent=[], events=new EventTarget();
  const storage={get length(){return db.size;},key:i=>[...db.keys()][i],getItem:k=>db.get(k)??null,setItem:(k,v)=>db.set(k,v),removeItem:k=>db.delete(k)};
  const window={location:{protocol,search,hash:'',origin:'http://localhost:4321'},NavigatorServerBoot:boot,
    localStorage:storage,navigator:{onLine:true},addEventListener:events.addEventListener.bind(events),dispatchEvent:events.dispatchEvent.bind(events),
    fetch:async (url,opts)=>{sent.push([url,opts]);return fetch?fetch(url,opts):new Response(JSON.stringify(initial(1,JSON.parse(opts.body).changes)));}};
  const document=new EventTarget();
  const context=vm.createContext({window,document,URL,URLSearchParams,structuredClone,AbortController,AbortSignal,Headers,Event,CustomEvent,Response,setTimeout,clearTimeout,Promise});
  vm.runInContext(source(),context);
  return {store:window.NavigatorStore,window,sent,db};
}
const plain=v=>JSON.parse(JSON.stringify(v));

test('a restarted server only receives queued edits when installation and revision match',async()=>{
  for(const installationId of ['test-install','other-install']){
    const {store,sent}=setup({fetch:async(url,opts)=>{
      if(url==='/server-bootstrap.js'){
        const boot={state:initial(),token:'new-token',installationId};
        return new Response('window.NavigatorServerBoot=JSON.parse('+JSON.stringify(JSON.stringify(boot))+');\n');
      }
      if(opts.headers.get('X-Navigator-Token')!=='new-token')return new Response('{"error":"Old token"}',{status:403});
      return new Response(JSON.stringify(initial(1,JSON.parse(opts.body).changes)));
    }});
    store.save('notes',{notes:['queued']});
    const status=await store.flush();
    const same=installationId==='test-install';
    assert.equal(status.pending,same?0:1);
    assert.equal(status.conflict,!same);
    assert.equal(sent.filter(([,opts])=>opts.method==='PUT').length,same?2:1);
  }
});

test('portable and demo entries have a disabled bridge and make no requests',()=>{
  for(const opts of [{protocol:'file:'},{search:'?mode=demo'},{boot:null}]){
    const {store,sent}=setup(opts);
    assert.equal(store.active,false);assert.equal(store.save('notes',{}),false);assert.equal(sent.length,0);
  }
});
test('first user write atomically seeds installed data and advances acknowledgement',async()=>{
  const {store,sent,db}=setup();
  store.seed({links:{from:'installed'},settings:{format:'test'}});
  assert.deepEqual(plain(store.state.data),{});
  assert.equal(store.snapshot().data.links.from,'installed');
  assert.equal(store.save('notes',{notes:['example']}),true);
  assert.ok(db.size>0,'queue is persisted before network');
  assert.equal((await store.flush()).pending,0);
  assert.deepEqual(JSON.parse(sent[0][1].body),{revision:0,changes:{links:{from:'installed'},settings:{format:'test'},notes:{notes:['example']}}});
  assert.equal(sent[0][1].headers.get('X-Navigator-Token'),'test-token');
  assert.equal(store.state.revision,1);assert.equal(db.size,0);
});
test('startup never rewrites a non-pristine server; a stale PUT is not retried',async()=>{
  const {store,sent,db}=setup({boot:{state:initial(3,{links:{from:'server'}}),token:'test-token',installationId:'test-install'},fetch:()=>new Response('{}',{status:409})});
  store.seed({links:{from:'disk'},notes:{notes:['disk']}});
  assert.deepEqual(plain(store.snapshot().data),{links:{from:'server'}});
  store.save('links',{from:'new'});
  assert.equal((await store.flush()).conflict,true);
  await store.flush();assert.equal(sent.length,1);assert.ok(db.size>0);
  assert.equal(store.state.data.links.from,'server');assert.equal(store.snapshot().data.links.from,'new');
});
test('recovered journal is available for export but not applied to the app or sent',async()=>{
  const {store,db}=setup();
  store.setDraft('notes',{title:'unfinished'});
  const fresh=setup({db});
  const recovered=await fresh.store.recovery();
  assert.equal(recovered.length,1);assert.equal(recovered[0].drafts.notes.title,'unfinished');
  assert.equal(recovered[0].compatible,true);assert.equal(fresh.store.draft('notes'),null);assert.equal(fresh.sent.length,0);
  const foreign=setup({db,boot:{state:initial(),token:'test-token',installationId:'different'}});
  assert.equal((await foreign.store.recovery())[0].compatible,false);
});

test('a failed explicit migration retains the selected legacy datasets in the journal',async()=>{
  const {store,window,sent,db}=setup({fetch:(_,opts)=>opts.method==='GET'?Response.json(initial()):new Response('{}',{status:409})});
  window.NavigatorLegacySnapshot=async()=>({notes:{notes:['legacy']},preferences:{example:true}});
  store.seed({links:{from:'installed'}});
  await assert.rejects(store.migrate(['notes']));
  assert.equal(store.status().conflict,true);
  assert.deepEqual(plain(store.snapshot().data),{links:{from:'installed'},notes:{notes:['legacy']}});
  assert.equal(sent[0][1].method,'GET');assert.equal(sent[0][1].headers.has('X-Navigator-Token'),false);
  assert.equal(sent[1][1].method,'PUT');assert.equal(db.size,1);
});

test('a second edit during PUT is only cleared after the next acknowledgement',async()=>{
  let release,revision=0, server={};
  const {store,sent}=setup({fetch:async (_,opts)=>{
    const {changes,revision:base}=JSON.parse(opts.body);
    assert.equal(base,revision);
    if(!revision)await new Promise(resolve=>{release=resolve;});
    server={...server,...changes};return Response.json({state:initial(++revision,server)});
  }});
  store.save('notes',{notes:['one']});
  const flushing=store.flush();
  store.save('notes',{notes:['two']});
  assert.equal(store.snapshot().data.notes.notes[0],'two');
  release();await flushing;
  assert.equal(store.state.data.notes.notes[0],'two');assert.equal(sent.length,2);
});

test('a transient failure keeps the journal and supports retry at the same revision',async()=>{
  let fails=true;
  const {store,db}=setup({fetch:(_,opts)=>{
    const {revision,changes}=JSON.parse(opts.body);
    assert.equal(revision,0);
    return fails?new Response('{}',{status:503}):Response.json(initial(1,changes));
  }});
  store.save('preferences',{test:true});
  assert.equal((await store.flush()).offline,true);assert.equal(db.size,1);
  fails=false;
  assert.equal((await store.flush()).offline,false);assert.equal(store.state.data.preferences.test,true);assert.equal(db.size,0);
});

test('a PUT response without the entire state is verified with a GET',async()=>{
  let state=initial();
  const {store,sent}=setup({fetch:(_,opts)=>{
    if(opts.method==='GET')return Response.json({state});
    state=initial(1,JSON.parse(opts.body).changes);
    return Response.json({revision:1});
  }});
  store.save('notes',{notes:['read back']});
  const result=await store.flush();
  assert.equal(result.pending,0);assert.equal(store.state.data.notes.notes[0],'read back');
  assert.deepEqual(sent.map(([,opts])=>opts.method),['PUT','GET']);
});
