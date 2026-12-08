/* Portable address book and offline mail composition. */
(() => {
  'use strict';
  const format='relief-contacts-v1';
  const fields={firstName:150,lastName:150,position:150,comment:2000,mobile:80,sberChat:500,middleName:150,email:254};
  const email=s=>typeof s==='string'&&/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(s);
  function mailContour(address){
    if(!email(address))return '';
    const domain=address.split('@')[1].toLowerCase().replace(/\.$/,'');
    return domain==='sbrf.ru'||domain.includes('omega')||domain.includes('омега')?'alpha':'sigma';
  }
  function migrateMail(person){
    const row={...person};
    if(!row.email)return row;
    const address=row.email.trim(), field=mailContour(address);
    if(!field)return row;
    if([row.sigma,row.alpha].some(value=>value?.toLowerCase()===address.toLowerCase()))delete row.email;
    else if(!row[field]){row[field]=address;delete row.email;}
    return row;
  }
  function formatMobile(value){
    if(!/^[+0-9\s().-]*$/.test(value))return value;
    const number=value.replace(/[^0-9]/g,'').replace(/^[78](?=9[0-9]{9}$)/,'');
    return /^9[0-9]{9}$/.test(number)?`+7 (${number.slice(0,3)}) ${number.slice(3,6)}-${number.slice(6,8)}-${number.slice(8)}`:value;
  }
  const personnelNumber=value=>value===''?'':typeof value==='string'&&/^[0-9]{1,20}$/.test(value)?value.padStart(20,'0'):null;
  const displayPersonnelNumber=value=>value?value.replace(/^0+(?=\d)/,'').padStart(8,'0'):'';
  function normalize(p){
    const [first,...last]=p.name.trim().split(/\s+/);
    return {...migrateMail(p),firstName:p.firstName??first,lastName:p.lastName??last.join(' '),position:p.position??'',comment:p.comment??'',mobile:p.mobile??'',sberChat:p.sberChat??''};
  }
  function decode(raw){
    const value=JSON.parse(raw), ids=new Set(), numbers=new Set();
    if(value?.format!==format||!Array.isArray(value.contacts)||value.contacts.length>5000)throw Error('Неверный формат справочника.');
    return value.contacts.map(p=>{
      if(!p||typeof p.id!=='string'||!/^[\w-]{1,80}$/.test(p.id)||ids.has(p.id)||typeof p.name!=='string'||!p.name.trim()||p.name.length>150||!['team','sigma','alpha'].every(k=>typeof p[k]==='string'&&p[k].length<=254)||Object.entries(fields).some(([k,n])=>Object.hasOwn(p,k)&&(typeof p[k]!=='string'||p[k].length>n)))throw Error('Некорректный контакт в справочнике.');
      ids.add(p.id);
      const row=normalize(p);
      const result=Object.fromEntries(['id','name','team','sigma','alpha',...Object.keys(fields)].map(k=>[k,row[k]]));
      if(!result.middleName)delete result.middleName;
      if(!result.email)delete result.email;
      const number=personnelNumber(Object.hasOwn(p,'personnelNumber')?p.personnelNumber:'');
      if(number===null||number&&numbers.has(number))throw Error('Некорректный или повторяющийся табельный номер.');
      if(number){numbers.add(number);result.personnelNumber=number;}
      return result;
    });
  }
  const archive=contacts=>({format,contacts:contacts.map(normalize)});
  const addresses=p=>{
    const row=p?migrateMail(p):{};
    return [...new Map([row.sigma,row.alpha,row.email].filter(email).map(a=>[a.toLowerCase(),a])).values()];
  };
  const addressList=value=>[...new Map(value.split(/[,;]/).map(a=>a.trim()).filter(Boolean).map(a=>[a.toLowerCase(),a])).values()];
  function mailto(to,subject,body,cc=''){
    const recipients=addressList(to), copies=addressList(cc);
    if(!recipients.length||![...recipients,...copies].every(email))return '';
    const used=new Set(recipients.map(a=>a.toLowerCase()));
    const copy=copies.filter(a=>!used.has(a.toLowerCase()));
    const encodeList=list=>list.map(a=>encodeURIComponent(a).replace('%40','@')).join(',');
    return `mailto:${encodeList(recipients)}?subject=${encodeURIComponent(subject.replace(/[\r\n]+/g,' '))}&body=${encodeURIComponent(body.replace(/\r\n|\r|\n/g,'\r\n'))}${copy.length?`&cc=${encodeList(copy)}`:''}`;
  }
  window.ReliefContacts={normalize,decode,archive,isEmail:email,mailContour,migrateMail,addresses,addressList,mailto,fields,personnelNumber,displayPersonnelNumber,formatMobile};
})();
