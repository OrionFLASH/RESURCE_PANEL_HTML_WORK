/* Portable display preferences. The installed JS wins when its contents change. */
(() => {
  'use strict';
  const query=new URLSearchParams(location.search);
  const demo=query.get('mode')==='demo'||query.get('demo')==='1'||(query.get('mode')!=='work'&&/^#demo(?:-|$)/.test(location.hash));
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
  const installed=!demo&&raw?.format===key&&raw.values&&typeof raw.values==='object'&&!Array.isArray(raw.values);
  const base=normalize(installed?raw.values:null);
  const signature=JSON.stringify(base);
  const defaults={relief_codes:true,relief_icons:true,relief_edges:true,rail_relief:true,relief_effect:'off',sort:'source',availability:'all'};
  let values={...base};
  if(!demo){
    let recovery;
    try{recovery=JSON.parse(localStorage.getItem(key));}catch{}
    if(recovery?.base===signature&&recovery.installed===Boolean(installed))values=normalize(recovery.values);
    else if(!installed){
      const legacy={};
      for(const k of Object.keys(rules)){
        for(const [storage,prefix] of [['sessionStorage','workspace-v1.catalog.relief.'],['localStorage','workspace-v1.catalog.']]){
          try{const v=window[storage].getItem(prefix+k);if(v!==null&&rules[k](JSON.parse(v))){legacy[k]=JSON.parse(v);break;}}catch{}
        }
      }
      values=normalize(legacy);
    }
  }
  // Do not flag an untouched implicit default or a switch returned to its default.
  function compact(values){return normalize(Object.fromEntries(Object.entries(values).filter(([k,v])=>!Object.hasOwn(defaults,k)||defaults[k]!==v)));}
  const changed=()=>!demo&&JSON.stringify(compact(values))!==JSON.stringify(compact(base));
  function set(k,value){
    if(!handles(k)||!rules[k](value))return false;
    values=normalize({...values,[k]:value});
    if(!demo)try{localStorage.setItem(key,JSON.stringify({base:signature,installed:Boolean(installed),values}));}catch{}
    document.dispatchEvent(new Event('relief-display-settings-change'));
    return true;
  }
  window.ReliefDisplaySettings={handles,set,changed,installed:Boolean(installed),get:(k,fallback)=>Object.hasOwn(values,k)?values[k]:fallback,
    script:()=>`window.RELIEF_DISPLAY_SETTINGS = ${JSON.stringify({format:key,values:compact(values)},null,2)};\n`};
})();
