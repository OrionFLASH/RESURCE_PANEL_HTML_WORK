/* Launch/stop the server belonging to this folder, without PowerShell. */
'use strict';
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const {join}=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const dir=join(__dirname,'navigator-data');
const legacyDir=join(__dirname,'.navigator-data');
const currentDir=()=>fs.existsSync(dir)?dir:fs.existsSync(legacyDir)?legacyDir:dir;
function readRuntime(){
  try{
    const row=JSON.parse(fs.readFileSync(join(currentDir(),'runtime.json'),'utf8'));
    if(!Number.isInteger(row.port)||row.port<1||row.port>65535||!Number.isSafeInteger(row.pid)||row.pid<1||!/^[a-f0-9]{64}$/.test(row.token))throw Error('Invalid runtime record. No process was stopped.');
    return row;
  }catch(error){if(error.code==='ENOENT')return null;throw error;}
}
const address=port=>`http://127.0.0.1${port===80?'':':'+port}`;
const request=(url,options)=>fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(1500)});
async function runningAddress(instance){
  if(!instance)return null;
  const origin=address(instance.port);
  try{
    const response=await request(origin+'/server-bootstrap.js');
    const text=await response.text();
    const match=/^window\.NavigatorServerBoot=JSON\.parse\(("[\s\S]*")\);\s*$/.exec(text);
    if(!response.ok||!match)return null;
    const boot=JSON.parse(JSON.parse(match[1]));
    if(boot.pid===instance.pid&&boot.token===instance.token&&readRuntime()?.token===instance.token)return origin+'/';
  }catch{}
  return null;
}
async function stop(){
  const instance=readRuntime();
  if(!instance){console.log('NOT_RUNNING: this folder has no server runtime record.');return;}
  const origin=address(instance.port);
  let result;
  try{result=await request(origin+'/__navigator/stop',{method:'POST',headers:{Origin:origin,'X-Navigator-Token':instance.token}});}catch{throw Error('No response from this server. It may already be stopped; no process was killed.');}
  await result.arrayBuffer();
  if(!result.ok)throw Error(`Stop refused (HTTP ${result.status}). No process was killed.`);
  for(let i=0;i<30;i++){
    if(readRuntime()?.token!==instance.token){console.log('STOPPED '+origin);return;}
    await delay(100);
  }
  throw Error('Stop accepted but shutdown was not confirmed.');
}
function startOptions(args){
  const options={background:false,engine:'node',port:'8765',python:'C:\\Program Files\\anaconda3\\python.exe'};
  for(let i=0;i<args.length;i++){
    const key=args[i].toLowerCase();
    if(key==='-background')options.background=true;
    else if(key==='-reuse')options.reuse=true;
    else if(key==='-requiredata')options.requireData=true;
    else if(key==='-engine'||key==='-port'||key==='-python'){
      if(i+1===args.length)throw Error(`Missing value for ${args[i]}`);
      options[key.slice(1)]=args[++i];
    }else throw Error(`Unknown option ${args[i]}`);
  }
  options.engine=options.engine.toLowerCase();
  if(!['node','python'].includes(options.engine))throw Error('Engine must be Node or Python.');
  if(!/^\d{1,5}$/.test(options.port)||+options.port>65535)throw Error('Invalid TCP port.');
  return options;
}
async function start(args){
  const {background,engine,port,python,reuse,requireData}=startOptions(args);
  if(requireData){
    const folder=currentDir(), manifest=join(folder,'manifest.json');
    let file=manifest, state;
    try{
      if(!fs.lstatSync(manifest,{throwIfNoEntry:false}))file=join(folder,'state.json');
      state=JSON.parse(fs.readFileSync(file,'utf8'));
    }catch{throw Error(`Cannot read ${file}. Copy the whole workspace-v1 folder, including navigator-data. An empty database was not created.`);}
    const parts=file===manifest&&state?.version===2?state.parts:file!==manifest&&state?.version===1?state.data:null;
    if(!parts||typeof parts!=='object'||Array.isArray(parts)||!Object.keys(parts).length)throw Error(`No saved data in ${file}. Copy navigator-data from the working folder before opening Navigator.`);
  }
  if(reuse){
    const existing=await runningAddress(readRuntime());
    if(existing){console.log(`OPEN ${existing}`);return;}
  }
  const primary=engine==='node', executable=primary?process.execPath:python;
  const script=join(__dirname,primary?'server.cjs':'server.py');
  if(!background){
    const child=spawn(executable,[script,port],{cwd:__dirname,stdio:'inherit'});
    const interrupt=()=>{};
    process.on('SIGINT',interrupt);
    try{process.exitCode=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>resolve(code??1));});}
    finally{process.removeListener('SIGINT',interrupt);}
    return;
  }
  const migrating=fs.existsSync(legacyDir);
  if(!migrating)fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const log=migrating?join(__dirname,`.navigator-launch-${randomUUID()}.log`):join(dir,`server-${randomUUID()}.log`);
  const fd=fs.openSync(log,'wx',0o600);
  let child;
  try{child=spawn(executable,[script,port],{cwd:__dirname,detached:true,windowsHide:true,stdio:['ignore',fd,fd]});}
  finally{fs.closeSync(fd);}
  let failure;
  child.once('error',error=>{failure=error;});
  for(let i=0;i<45;i++){
    if(failure||child.exitCode!==null||child.signalCode!==null)throw Error(`Server did not start${failure?' ('+failure.code+')':''}. Log: ${log}`);
    let instance;
    try{instance=readRuntime();}catch{}
    if(instance?.pid===child.pid){
      const origin=address(instance.port);
      try{
        const status=await request(origin+'/__navigator/status');
        if(status.ok&&(await status.json()).pid===child.pid){child.unref();console.log(`OPEN ${origin}/`);return;}
      }catch{}
    }
    await delay(200);
  }
  child.unref();
  throw Error(`Startup was not confirmed. Check the log and use stop before retrying: ${log}`);
}
(async()=>{
  const [action,...args]=process.argv.slice(2);
  if(action==='start')await start(args);
  else if(action==='stop'&&!args.length)await stop();
  else throw Error('Usage: node server-control.cjs start [-Background] [-Reuse] [-RequireData] [-Engine Node|Python] [-Port 8765] | stop');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
