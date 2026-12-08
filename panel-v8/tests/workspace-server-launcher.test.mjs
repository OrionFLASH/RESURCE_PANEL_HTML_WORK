import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {cp,mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const exec=promisify(execFile);
const workspace=new URL('../../workspace-v1/',import.meta.url);

test('Windows wrappers do not invoke PowerShell scripts',async()=>{
  for(const command of ['start','stop']){
    const text=await readFile(new URL(command+'-server.cmd',workspace),'utf8');
    assert.doesNotMatch(text,/powershell|\.ps1|executionpolicy/i);
    assert.match(text,new RegExp('node(?:\\.exe)? .*server-control\\.cjs.*'+command));
  }
});

test('one-click Windows wrapper opens the confirmed local address and falls back to the clipboard',async()=>{
  const text=await readFile(new URL('open-navigator.cmd',workspace),'utf8');
  assert.doesNotMatch(text,/powershell|\.ps1|python/i);
  assert.match(text,/%~dp0server-control\.cjs" start -Background -Reuse/);
  assert.match(text,/-RequireData/);
  assert.match(text,/start "" "%[A-Z_]+%"/i);
  assert.match(text,/clip\.exe/i);
});

test('launcher returns while a detached server remains available and stops it by runtime token',async()=>{
  const root=await mkdtemp(join(tmpdir(),'navigator launch space '));
  const call=(...args)=>exec(process.execPath,[join(root,'server-control.cjs'),...args],{timeout:15000});
  try{
    for(const name of ['server.cjs','server-control.cjs','server-support'])await cp(new URL(name,workspace),join(root,name),{recursive:true});
    await assert.rejects(call('start','-Background','-Port','0','-RequireData'),/\.navigator-data[/\\]state\.json/);
    const {stdout}=await call('start','-Background','-Port','0');
    const origin=stdout.match(/OPEN (http:\/\/127\.0\.0\.1:\d+\/)\s/)[1];
    const response=await fetch(origin+'__navigator/status',{signal:AbortSignal.timeout(3000)});
    assert.equal(response.status,200);
    assert.equal((await response.json()).engine,'node');
    assert.equal((await fetch(origin+'server-control.cjs')).status,404);
    assert.equal((await call('start','-Background','-Port','0','-Reuse')).stdout,stdout);
    await assert.rejects(call('start','-Background','-Port','0','-Reuse','-RequireData'),/no saved data/i);
    await assert.rejects(call('start','-Background','-Port','0'),/Server did not start/);
    assert.equal((await fetch(origin+'__navigator/status')).status,200);
    assert.match((await call('stop')).stdout,/STOPPED/);
    await assert.rejects(fetch(origin+'__navigator/status',{signal:AbortSignal.timeout(3000)}));
    assert.match((await call('stop')).stdout,/NOT_RUNNING/);
  }finally{await call('stop').catch(()=>{});await rm(root,{recursive:true,force:true});}
});
