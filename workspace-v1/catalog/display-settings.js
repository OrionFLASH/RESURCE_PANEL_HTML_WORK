/* Portable display preferences. The installed JS wins when its contents change. */
(() => {
  'use strict';
  const query=new URLSearchParams(location.search);
  const demo=query.get('mode')==='demo'||query.get('demo')==='1'||(query.get('mode')!=='work'&&/^#demo(?:-|$)/.test(location.hash));
  const store=!demo&&window.NavigatorStore?.active?window.NavigatorStore:null;
  const key='relief-display-settings-v1';
  const oneOf=(...choices)=>v=>choices.includes(v);
  const bool=v=>typeof v==='boolean';
  const rules={
    rp_groups:v=>Array.isArray(v)&&v.length<=1000&&v.every(id=>typeof id==='string'&&/^[\w-]{1,80}$/.test(id)),
    style:v=>typeof v==='string'&&/^relief-(bay|sage|stone|graphite|opal|dusk|mist|lift|beam|plum)$/.test(v),
    theme:oneOf(null,'light','dark'),rp_theme:oneOf('light','dark'),
    relief_codes:bool,relief_icons:bool,relief_edges:bool,rail_relief:bool,
    relief_effect:oneOf('style','tilt','lift','beam','pulse','rock','wave','off'),
    sort:oneOf('source','alpha','usage'),availability:oneOf('all','up','down','unknown','wait','local','skip')
  };
  const handles=k=>Object.hasOwn(rules,k);
  function normalize(values){
    const result={};
    for(const [k,accept] of Object.entries(rules))if(values&&Object.hasOwn(values,k)&&accept(values[k])){
      result[k]=k==='rp_groups'?[...new Set(values[k])].sort():values[k];
    }
    return result;
  }
  const raw=window.RELIEF_DISPLAY_SETTINGS;
  const valid=data=>data?.format===key&&data.values&&typeof data.values==='object'&&!Array.isArray(data.values);
  const wrap=values=>({format:key,values});
  let installed=Boolean(!demo&&valid(raw));
  let base=normalize(installed?raw.values:null);
  let signature=JSON.stringify(base);
  const defaults={relief_codes:true,relief_icons:true,relief_edges:true,rail_relief:true,relief_effect:'off',sort:'source',availability:'all'};
  let values={...base};
  function legacy(){
    let recovery;
    try{recovery=JSON.parse(localStorage.getItem(key));}catch{}
    const values={};
    for(const k of Object.keys(rules)){
      for(const [storage,prefix] of [['sessionStorage','workspace-v1.catalog.relief.'],['localStorage','workspace-v1.catalog.']]){
        try{const v=window[storage].getItem(prefix+k);if(v!==null&&rules[k](JSON.parse(v))){values[k]=JSON.parse(v);break;}}catch{}
      }
    }
    return {recovery,values:normalize(values)};
  }
  if(store){
    const snapshot=store.get('settings');
    if(snapshot!==undefined)values=normalize(valid(snapshot)?snapshot.values:null);
  }else if(!demo){
    const old=legacy();
    if(old.recovery?.base===signature&&old.recovery.installed===Boolean(installed))values=normalize(old.recovery.values);
    else if(!installed)values=old.values;
  }
  // Do not flag an untouched implicit default or a switch returned to its default.
  function compact(values){return normalize(Object.fromEntries(Object.entries(values).filter(([k,v])=>!Object.hasOwn(defaults,k)||defaults[k]!==v)));}
  const changed=()=>!demo&&JSON.stringify(compact(values))!==JSON.stringify(compact(base));
  function set(k,value){
    if(!handles(k)||!rules[k](value))return false;
    const next=normalize({...values,[k]:value});
    if(store&&!store.save('settings',wrap(next)))return false;
    values=next;
    if(!store&&!demo)try{localStorage.setItem(key,JSON.stringify({base:signature,installed:Boolean(installed),values}));}catch{}
    document.dispatchEvent(new Event('relief-display-settings-change'));
    return true;
  }
  function prepareInstalled(data){
    if(!valid(data))throw Error('display-settings.js содержит неподдерживаемые настройки.');
    const next=normalize(data.values);
    if(Object.keys(next).length!==Object.keys(data.values).length)throw Error('display-settings.js содержит недопустимые поля или значения.');
    const before=compact(values),after=compact(next),different=JSON.stringify(before)!==JSON.stringify(after);
    return {before,after,different,apply:()=>{
      if(store){if(!store.save('settings',wrap(next)))throw Error('Настройки не поставлены в очередь сохранения.');}
      else if(!demo&&(different||changed()))localStorage.removeItem(key);
      base=next;signature=JSON.stringify(base);installed=true;values={...base};
      document.dispatchEvent(new Event('relief-display-settings-change'));
    }};
  }
  window.ReliefDisplaySettings={handles,set,changed,prepareInstalled,get installed(){return installed;},get:(k,fallback)=>Object.hasOwn(values,k)?values[k]:fallback,
    installedSnapshot:()=>valid(raw)?wrap(normalize(raw.values)):null,
    legacySnapshot:()=>{const old=legacy();return old.recovery?.values?wrap(normalize(old.recovery.values)):Object.keys(old.values).length?wrap(old.values):null;},
    script:()=>`window.RELIEF_DISPLAY_SETTINGS = ${JSON.stringify(wrap(compact(values)),null,2)};\n`};
})();
