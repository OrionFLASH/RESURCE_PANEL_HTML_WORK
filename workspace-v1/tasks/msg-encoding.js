/* Encoding adapter for the bundled MSG reader; no network or external libraries. */
window.ReliefMsg=(()=>{
  'use strict';
  const codePages={874:'windows-874',932:'shift_jis',936:'gbk',949:'euc-kr',950:'big5',1200:'utf-16le',1201:'utf-16be',20127:'ascii',20866:'koi8-r',21866:'koi8-u',28591:'iso-8859-1',28595:'iso-8859-5',28605:'iso-8859-15',50220:'iso-2022-jp',51932:'euc-jp',54936:'gb18030',65001:'utf-8'};
  const decoder=(label,options)=>{
    if(!label)return null;
    try{return new TextDecoder(label,options);}catch{return null;}
  };
  const codePage=n=>codePages[n]||(n>=1250&&n<=1258?`windows-${n}`:'');
  const strictUtf8=decoder('utf-8',{fatal:true});
  const western=decoder('windows-1252'), russian=decoder('windows-1251');
  function choose(samples){
    const nonAscii=samples.filter(bytes=>bytes.some(x=>x>=128));
    if(!nonAscii.length)return western;
    try{for(const bytes of nonAscii)strictUtf8.decode(bytes);return strictUtf8;}catch{}
    // Typical CP1251 misread as CP1252 has whole words made of accented Latin glyphs.
    // Don't reinterpret ordinary names like André or résumé (or isolated ambiguous bytes).
    let suspicious=0;
    for(const bytes of nonAscii){
      const cp1251=russian.decode(bytes), cp1252=western.decode(bytes);
      if(/[А-ЯЁа-яё]{3,}/.test(cp1251))
        suspicious+=(cp1252.match(/[À-ÖØ-öø-ÿ]{3,}/g)||[]).reduce((n,w)=>n+w.length,0);
    }
    return suspicious>=6?russian:western;
  }
  function html(data){
    if(typeof data.bodyHtml==='string'&&data.bodyHtml.trim())return data.bodyHtml;
    if(!ArrayBuffer.isView(data.html)||!data.html.byteLength)return '';
    const bytes=data.html.subarray(0,500000);
    const bom=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':bytes[0]===239&&bytes[1]===187&&bytes[2]===191?'utf-8':'';
    const head=western.decode(bytes.subarray(0,4096));
    const charset=/<meta\b[^>]*?\bcharset\s*=\s*["']?([a-z0-9._-]+)/i.exec(head)?.[1];
    const codec=decoder(bom)||decoder(codePage(data.internetCodepage))||decoder(charset)||decoder(codePage(data.messageCodepage))||choose([bytes]);
    try{return codec.decode(bytes).replace(/\0+$/,'');}catch{return choose([bytes]).decode(bytes).replace(/\0+$/,'');}
  }
  const text=(value,limit=150)=>typeof value==='string'?value.trim().replace(/\s+/gu,' ').slice(0,limit):'';
  function participant(row,role){
    const exchange=typeof row.addressType==='string'&&row.addressType.toUpperCase()==='EX';
    const email=[row.smtpAddress,exchange?'':row.email]
      .map(value=>text(value,255)).find(value=>value.length<=254&&ReliefContacts.isEmail(value))||'';
    const givenName=text(row.givenName), lastName=text(row.surname), middleName=text(row.middleName);
    const display=text(row.name)||text([givenName,middleName,lastName].filter(Boolean).join(' '));
    if(!display&&!email)return null;
    const [family,given]=display.split(/,\s*/,2);
    const [first,...rest]=(given||display||text(email)).split(' ');
    const exchangeId=exchange?text(row.email,2048).toLowerCase():'';
    const identity=email?`smtp:${email.toLowerCase()}`:exchangeId?`exchange:${exchangeId}`:`name:${display.toLocaleLowerCase('ru')}`;
    return {role,identity,name:display||text(email),firstName:givenName||first,lastName:lastName||(given?family:rest.join(' ')),
      middleName,email,position:text(row.title),team:text(row.departmentName),mobile:text(row.mobileTelephoneNumber,80)};
  }
  function participants(data){
    const from=participant({name:data.senderName,smtpAddress:data.senderSmtpAddress,email:data.senderEmail,addressType:data.senderAddressType},'from');
    const recipients=(data.recipients||[]).filter(row=>row.recipType==='to'||row.recipType==='cc');
    return [from,...recipients.map(row=>participant(row,row.recipType))].filter(Boolean);
  }
  function read(bytes){
    let reader=new TaskMsg.MsgReader(bytes);
    const samples=[];
    // The first pass reads code-page metadata and samples raw ANSI streams; the reader
    // invokes its decoder before the message's fixed properties have been fully read.
    reader.parserConfig={propertyObserver(owner,tag,raw){
      if((tag&0xffff)===0x001e&&[0x0037,0x1000,0x0c1a,0x3001,0x3704,0x3707,0x3a06,0x3a11,0x3a17,0x3a18,0x3a44].includes(tag>>>16)&&raw.length&&samples.length<48){
        // Keep complete UTF-8 sequences at the sample boundary.
        let end=Math.min(raw.length,8192);
        if(end<raw.length)while(end>0&&(raw[end]&192)===128)end--;
        samples.push(raw.subarray(0,end));
      }
    }};
    let data=reader.getFileData();
    if(!data.error&&samples.some(s=>s.some(x=>x>=128))){
      const locale=TaskMsg.getLcidToAnsiCodePages()[data.messageLocaleId]?.[0];
      const codec=decoder(codePage(data.messageCodepage))||decoder(codePage(data.internetCodepage))||decoder(codePage(locale))||choose(samples);
      if(codec!==western){
        reader=new TaskMsg.MsgReader(bytes);
        reader.parserConfig={decodeAnsiString:raw=>{try{return codec.decode(raw);}catch{return western.decode(raw);}}};
        data=reader.getFileData();
      }
    }
    return {reader,data,html:()=>html(data)};
  }
  return {read,participants};
})();
