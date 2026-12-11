/* Outlook MSG and MIME text decoding; no network or external libraries. */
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
  function ansiCodec(data,samples){
    const locale=TaskMsg.getLcidToAnsiCodePages()[data.messageLocaleId]?.[0];
    // Samples may end inside a multibyte character. Use them only for guessing,
    // never to discard a supported code page declared in the message.
    const declared=decoder(codePage(data.messageCodepage))||decoder(codePage(data.internetCodepage))||decoder(codePage(locale));
    if(declared&&declared.encoding!==western.encoding)return declared;
    const detected=choose(samples);
    if(declared){
      // Outlook can stamp a Western default on Cyrillic ANSI streams. Only
      // override it when the bytes support the Russian locale or valid UTF-8.
      if(declared.encoding===western.encoding&&(
        (locale===1251&&detected===russian)||
        (detected===strictUtf8&&samples.some(raw=>/[А-ЯЁа-яё]{3,}/u.test(strictUtf8.decode(raw))))
      ))return detected;
      return declared;
    }
    return detected;
  }
  function metaCodec(head){
    for(const tag of head.matchAll(/<!--[\s\S]*?(?:-->|$)|<meta(?=[\t\n\f\r />])(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)){
      if(tag[0].startsWith('<!--'))continue;
      const attrs=new Map();
      for(const [,name,quoted,single,bare] of tag[0].slice(5,-1).matchAll(/([^\t\n\f\r /=<>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)){
        const key=name.toLowerCase();
        if(!attrs.has(key))attrs.set(key,quoted??single??bare??'');
      }
      const content=attrs.get('http-equiv')?.trim().toLowerCase()==='content-type'?attrs.get('content'):null;
      const charset=attrs.get('charset')||/(?:^|;)\s*charset\s*=\s*["']?([a-z0-9._-]+)/i.exec(content??'')?.[1];
      const codec=decoder(charset?.trim());
      if(codec)return codec;
    }
    return null;
  }
  function html(data){
    if(typeof data.bodyHtml==='string'&&data.bodyHtml.trim())return data.bodyHtml;
    if(!ArrayBuffer.isView(data.html)||!data.html.byteLength)return '';
    const bytes=data.html.subarray(0,500000);
    const bom=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':bytes[0]===239&&bytes[1]===187&&bytes[2]===191?'utf-8':'';
    const head=western.decode(bytes.subarray(0,4096));
    // Keep decoding with the declared HTML codec even when a few bytes are malformed.
    const codec=decoder(bom)||decoder(codePage(data.internetCodepage))||metaCodec(head)||decoder(codePage(data.messageCodepage))||choose([bytes]);
    const truncatedUtf8=codec.encoding===strictUtf8.encoding&&bytes.length<data.html.length;
    const markup=truncatedUtf8?new TextDecoder('utf-8').decode(bytes,{stream:true}):codec.decode(bytes);
    return markup.replace(/\0+$/,'');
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
  const octets=value=>Uint8Array.from(value,c=>c.charCodeAt(0));
  function transfer(value,encoding){
    if(encoding==='base64')return octets(atob(value.replace(/[\t\r\n ]/g,'')));
    if(encoding==='quoted-printable')value=value.replace(/=[\t ]*\r?\n/g,'').replace(/=([\da-f]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
    return octets(value);
  }
  function decodeMime(bytes,charset){
    const codec=decoder(charset?.split('*',1)[0],{fatal:true});
    if(codec)try{return codec.decode(bytes);}catch{}
    return choose([bytes]).decode(bytes);
  }
  function headerText(value=''){
    return value.replace(/(\?=)[\t ]+(?==\?)/g,'$1').split(/(=\?[^?\s]+\?[bq]\?[^?\r\n]*\?=)/gi).map(part=>{
      const word=/^=\?([^?\s]+)\?([bq])\?([^?\r\n]*)\?=$/i.exec(part);
      if(!word)return decodeMime(octets(part));
      const base64=word[2].toLowerCase()==='b';
      try{return decodeMime(transfer(base64?word[3]:word[3].replace(/_/g,' '),base64?'base64':'quoted-printable'),word[1]);}
      catch{return part;}
    }).join('');
  }
  function entity(raw){
    const end=/\r?\n\r?\n/.exec(raw), fields=Object.create(null);
    if(!end||end.index>128*1024)return {fields,body:''};
    for(const line of raw.slice(0,end.index).replace(/\r?\n(?=[\t ])/g,'').split(/\r?\n/)){
      const match=/^([\w-]+):[\t ]*(.*)$/.exec(line);
      if(match)fields[match[1].toLowerCase()]??=match[2];
    }
    return {fields,body:raw.slice(end.index+end[0].length)};
  }
  function parameter(value,name){
    const match=new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"\\r\\n]*)"|([^;\\s]+))`,'i').exec(value);
    return match?.[1]??match?.[2];
  }
  function mailbox(value,recipType){
    const pair=/^(.*)<([^<>]+)>\s*$/.exec(value.trim());
    const address=(pair?.[2]??value).trim();
    const email=ReliefContacts.isEmail(address)?address:'';
    const name=headerText(pair?pair[1].trim().replace(/^"|"$/g,''):email?'':value).trim();
    return {name,email,recipType};
  }
  function addresses(value){
    const result=[];let quoted=false,angle=false,start=0;
    for(let i=0;i<value.length;i++){
      const c=value[i];
      if(quoted&&c==='\\')i++;
      else if(c==='"')quoted=!quoted;
      else if(!quoted&&c==='<')angle=true;
      else if(!quoted&&c==='>')angle=false;
      else if(!quoted&&!angle&&c===','){result.push(value.slice(start,i));start=i+1;}
    }
    return [...result,value.slice(start)].filter(s=>s.trim());
  }
  function readMime(bytes){
    let raw='';
    for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
    const top=entity(raw.replace(/^\xEF\xBB\xBF/,'')), f=top.fields;
    if(!['subject','from','to','mime-version','content-type'].some(key=>Object.hasOwn(f,key)))throw Error('Not a MIME message');
    let plain='',markup='',remaining=100;
    function visit({fields,body},depth){
      if(depth>12||remaining--<=0||/^attachment\b/i.test(fields['content-disposition']??''))return;
      const contentType=fields['content-type']??'text/plain';
      const type=contentType.split(';',1)[0].trim().toLowerCase();
      if(type.startsWith('multipart/')){
        const boundary=parameter(contentType,'boundary');
        if(!boundary||boundary.length>70)return;
        const escaped=boundary.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
        const delimiter=new RegExp(`^--${escaped}(--)?[\\t ]*\\r?$`,'gm');
        let start=null;
        for(const match of body.matchAll(delimiter)){
          if(start!==null)visit(entity(body.slice(start,match.index).replace(/\r?\n$/,'')),depth+1);
          if(match[1]||remaining<=0)break;
          start=match.index+match[0].length+1;
        }
      }else if((type==='text/plain'&&!plain)||(type==='text/html'&&!markup)){
        try{
          const value=decodeMime(transfer(body,(fields['content-transfer-encoding']??'').trim().toLowerCase()),parameter(contentType,'charset')).trim();
          if(type==='text/plain')plain=value;else markup=value;
        }catch{}
      }
    }
    visit(top,0);
    const from=mailbox(f.from??'','from');
    const recipients=['to','cc'].flatMap(role=>addresses(f[role]??'').map(value=>mailbox(value,role)));
    const data={subject:headerText(f.subject),senderName:from.name,senderEmail:from.email,recipients,clientSubmitTime:headerText(f.date),body:plain};
    return {data,html:()=>markup};
  }
  function read(bytes){
    if(![208,207,17,224,161,177,26,225].every((byte,i)=>bytes[i]===byte))return readMime(bytes);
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
      const codec=ansiCodec(data,samples);
      if(codec.encoding!==western.encoding){
        reader=new TaskMsg.MsgReader(bytes);
        reader.parserConfig={decodeAnsiString:raw=>{try{return codec.decode(raw);}catch{return choose([raw]).decode(raw);}}};
        data=reader.getFileData();
      }
    }
    return {reader,data,html:()=>html(data)};
  }
  return {read,participants};
})();
