(function(root){
  'use strict';
  const statuses={ready:'Не начат',running:'В работе',paused:'На паузе',done:'Завершён',cancelled:'Отменён',deleted:'Удалён'};
  const items=t=>t.workStages||[];
  const liveItems=t=>items(t).filter(stage=>stage.status!=='deleted');
  const allFinished=t=>{
    const stages=liveItems(t);
    return !t.deleted&&stages.length>0&&stages.every(stage=>stage.status==='done');
  };
  const maxOutcome=1000, maxDescription=1000, maxComment=4000, maxComments=500;
  const validComment=text=>typeof text==='string'&&Boolean(text.trim())&&text.length<=maxComment;
  const validDescription=value=>typeof value==='string'&&value.length<=maxDescription;
  const validOutcome=value=>typeof value==='string'&&value.length<=maxOutcome;
  const elapsed=(stage,now)=>stage.sessions.reduce((sum,s)=>sum+Math.max(0,(s.end??now)-s.start),0);
  const dateKey=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const managed=t=>t.deleted===true||t.stageWorkflow===true||Boolean(t.startDate)||Boolean(t.workStages);
  function stageStartDelay(s,now){
    return s.status==='ready'&&!s.sessions.length&&s.plan!==undefined&&now>s.plan?Math.max(1,Math.floor((now-s.plan)/60000)):0;
  }
  function startDelay(t,today){
    if(t.deleted||!t.startDate||t.startDate>=today)return 0;
    const stages=liveItems(t);
    if((stages.length&&!stages.some(s=>s.status==='ready'))||stages.some(s=>s.sessions.length||!['ready','cancelled'].includes(s.status)))return 0;
    return (Date.parse(today)-Date.parse(t.startDate))/86400000;
  }
  function stageLane(t,s,today,started=items(t).some(x=>x.sessions.length),now=Date.now()){
    if(s.status==='running')return 'active';
    if(s.status==='paused')return 'waiting';
    if(s.status==='cancelled'||s.status==='deleted')return 'cancelled';
    if(s.status!=='ready')return 'done';
    if(s.plan!==undefined){
      const day=dateKey(new Date(s.plan));
      return day<today||(day===today&&s.plan<=now)?'ready':'inbox';
    }
    return started||(t.startDate&&t.startDate<=today)?'ready':'inbox';
  }
  function lanes(t,today,now=Date.now()){
    if(t.deleted)return ['cancelled'];
    if(!managed(t))return [t.stage];
    const stages=liveItems(t), started=stages.some(s=>s.sessions.length);
    const visible=new Set(stages.filter(s=>s.status!=='done'&&s.status!=='cancelled').map(s=>stageLane(t,s,today,started,now)));
    const result=['active','waiting','ready','inbox'].filter(lane=>visible.has(lane));
    if(!result.length){
      if(stages.some(s=>s.status==='done'))result.push('done');
      else if(stages.length)result.push('cancelled');
      else result.push(t.startDate&&t.startDate<=today?'ready':'inbox');
    }
    if(!result.includes('cancelled')&&items(t).some(s=>s.status==='deleted'))result.push('cancelled');
    return result;
  }
  const current=tasks=>{
    for(const t of tasks){const stage=items(t).find(s=>s.status==='running');if(stage)return {t,stage};}
  };
  const stamp=v=>Number.isSafeInteger(v)&&v>=0&&v<=8640000000000000;
  function valid(tasks){
    const periods=[];
    for(const t of tasks){
      if(t.deleted!==undefined&&(t.deleted!==true||t.stage!=='cancelled'))return false;
      if(t.workStages===undefined)continue;
      const stages=t.workStages;
      if(!Array.isArray(stages)||stages.length>100)return false;
      const seen=new Set();
      for(const s of stages){
        if(!s||typeof s.id!=='string'||!/^[\w-]{1,80}$/.test(s.id)||seen.has(s.id)||typeof s.title!=='string'||!s.title.trim()||s.title.length>150||!Object.hasOwn(statuses,s.status)||!Array.isArray(s.sessions)||s.sessions.length>2000||(s.plan!==undefined&&!stamp(s.plan))||(s.description!==undefined&&!validDescription(s.description)))return false;
        if(s.request!==undefined&&(!s.request||typeof s.request.person!=='string'||!s.request.person||typeof s.request.text!=='string'||!s.request.text.trim()||s.request.text.length>1000||s.status!=='paused'))return false;
        if(s.outcome!==undefined&&!validOutcome(s.outcome))return false;
        if(s.comments!==undefined&&(!Array.isArray(s.comments)||s.comments.length>maxComments||s.comments.some(c=>!c||!stamp(c.at)||!validComment(c.text))))return false;
        if((t.deleted&&s.status!=='deleted')||(s.status==='deleted'&&(s.sessions.length||s.plan!==undefined)))return false;
        seen.add(s.id);
        const open=s.status==='running';
        if(open!==(s.sessions.at(-1)?.end===null)||((open||s.status==='paused')&&!s.sessions.length)||(s.status==='ready'&&s.sessions.length))return false;
        let previous=0;
        for(const [i,p] of s.sessions.entries()){
          if(!p||!stamp(p.start)||p.start<previous||(p.end===null?i!==s.sessions.length-1||!open:!stamp(p.end)||p.end<p.start))return false;
          previous=p.end??Infinity;
          if(previous>p.start)periods.push([p.start,previous]);
        }
      }
    }
    periods.sort((a,b)=>a[0]-b[0]);
    return periods.every(([start],i)=>!i||start>=periods[i-1][1]);
  }
  function action(tasks,t,id,op,now=Date.now(),outcome=''){
    const stages=items(t), s=stages.find(stage=>stage.id===id);
    if(t.deleted||!s||!stamp(now)||!({ready:['start','finish','cancel'],running:['pause','finish','cancel'],paused:['start','finish','cancel'],done:['start'],cancelled:['start']}[s.status]?.includes(op)))return false;
    const active=current(tasks);
    if(op==='finish'&&!validOutcome(outcome))return false;
    if((active&&now<active.stage.sessions.at(-1).start)||s.sessions.some(p=>(p.end??p.start)>now))return false;
    if(op==='start'){
      if(s.sessions.length>=2000||tasks.some(task=>items(task).some(stage=>stage.sessions.some(p=>p.end!==null&&p.end>now&&p.end>p.start))))return false;
      if(active){active.stage.sessions.at(-1).end=now;active.stage.status='paused';}
      s.sessions.push({start:now,end:null});s.status='running';
    }else{
      if(s.status==='running')s.sessions.at(-1).end=now;
      s.status={pause:'paused',finish:'done',cancel:'cancelled'}[op];
      if(op==='finish'){
        const text=outcome.trim();
        if(text)s.outcome=text;else delete s.outcome;
      }
    }
    if(op!=='pause')delete s.request;
    t.workStages=stages;return true;
  }
  const canResetStage=stage=>!['ready','deleted'].includes(stage.status);
  const canResetTask=t=>!t.deleted&&(!['inbox','ready'].includes(t.stage)||items(t).some(canResetStage));
  function reset(t,id,now=Date.now()){
    const stages=t.workStages||[];
    const targets=id?stages.filter(s=>s.id===id):stages;
    if(t.deleted||(id?!targets.some(canResetStage):!canResetTask(t)))return false;
    for(const stage of targets){
      if(stage.status==='deleted')continue;
      stage.status='ready';
      stage.sessions=[];
      delete stage.request;
    }
    if(!id||!stages.some(canResetStage)){
      t.events=t.events.filter(event=>event.kind!=='move');
      t.stage='inbox';
      t.stage=lanes(t,dateKey(new Date(now)),now)[0];
    }
    return true;
  }
  function add(t,title,plan,description='',{inheritStartDate=true}={}){
    const stages=items(t);title=title.trim();
    if(t.deleted||!title||title.length>150||stages.length>=100||!validDescription(description)||(plan!==undefined&&!stamp(plan)))return null;
    const stage={id:root.crypto.randomUUID(),title,status:'ready',sessions:[],...(plan===undefined?{}:{plan}),...(description?{description}:{})};
    if(inheritStartDate&&!stages.length&&!t.startDate&&plan!==undefined){
      const day=dateKey(new Date(plan));
      if(day.length===10)t.startDate=day;
    }
    t.workStages=t.workStages?[...stages,stage]:[stage];return stage;
  }
  function comment(t,id,text,at=Date.now()){
    const stage=items(t).find(s=>s.id===id);
    if(t.deleted||!stage||stage.status==='deleted'||!validComment(text)||!stamp(at)||(stage.comments?.length||0)>=maxComments)return false;
    (stage.comments??=[]).push({at,text:text.trim()});
    return true;
  }
  function remove(t,id){
    const stage=items(t).find(s=>s.id===id);
    if(t.deleted||!stage||stage.status==='deleted')return false;
    stage.status='deleted';stage.sessions=[];
    delete stage.request;delete stage.plan;
    return true;
  }
  function deleteTask(t){
    if(t.deleted)return false;
    for(const stage of items(t))remove(t,stage.id);
    t.deleted=true;t.stage='cancelled';
    return true;
  }
  function correct(tasks,t,id,index,start,end,now=Date.now()){
    const p=items(t).find(s=>s.id===id)?.sessions[index];
    if(!p||!stamp(start)||start>now||(p.end===null?end!==null:!stamp(end)||end>now||end<start))return false;
    const before={...p};Object.assign(p,{start,end});
    if(valid(tasks))return true;
    Object.assign(p,before);return false;
  }
  function byDay(tasks,now=Date.now(),from=-Infinity,to=Infinity){
    const days=new Map();
    for(const t of tasks)for(const stage of items(t))for(const [index,p] of stage.sessions.entries()){
      const end=Math.min(p.end??now,to);
      let start=Math.max(p.start,from);
      while(start<end){
        const date=new Date(start),key=dateKey(date);
        const boundary=new Date(date.getFullYear(),date.getMonth(),date.getDate()+1).getTime();
        if(!(boundary>start))break;
        const stop=Math.min(end,boundary);
        if(!days.has(key))days.set(key,[]);
        days.get(key).push({t,stage,index,start,end:stop,running:p.end===null&&stop===now});start=stop;
      }
    }
    for(const day of days.values())day.sort((a,b)=>a.start-b.start);
    return days;
  }
  function stats(tasks,now=Date.now(),since=-Infinity){
    const rows=[];let total=0;
    for(const t of tasks){
      const periods=items(t).flatMap(s=>s.sessions);
      for(const p of periods)total+=Math.max(0,Math.min(p.end??now,now)-Math.max(p.start,since));
      if(!periods.length)continue;
      const first=periods.reduce((a,p)=>Math.min(a,p.start),Infinity);
      if(first<since||first>now)continue;
      const plan=t.startDate?new Date(`${t.startDate}T00:00`).getTime():null;
      const delta=plan===null?null:Math.round((Date.parse(dateKey(new Date(first)))-Date.parse(t.startDate))/86400000)*1440;
      rows.push({t,first,plan,delta});
    }
    return {rows,elapsed:total};
  }
  const api={items,statuses,current,valid,action,add,comment,remove,deleteTask,correct,elapsed,byDay,stats,dateKey,managed,lanes,stageLane,startDelay,stageStartDelay,canResetStage,canResetTask,reset,allFinished,maxOutcome,maxDescription,maxComment};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.ReliefWorkModel=api;
})(globalThis);
