/* Ported from SPOD_PROM / SPOD-Web / app/core. */
/* Small offline ZIP writer (STORE, UTF-8), interoperable with standard unzip tools. */
(function(root){
'use strict';
const encoder=new TextEncoder(),table=new Uint32Array(256);
for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0;}
function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=table[(c^b)&255]^(c>>>8);return(c^0xffffffff)>>>0;}
function header(size,fields){const b=new Uint8Array(size),v=new DataView(b.buffer);for(const[offset,value,width]of fields)width===2?v.setUint16(offset,value,true):v.setUint32(offset,value,true);return b;}
async function zip(files){const parts=[],central=[];let offset=0,centralSize=0;for(const file of files){const name=encoder.encode(file.name),data=file.data instanceof Blob?new Uint8Array(await file.data.arrayBuffer()):encoder.encode(file.data),crc=crc32(data),size=data.length;
const local=header(30,[[0,0x04034b50,4],[4,20,2],[6,0x800,2],[12,33,2],[14,crc,4],[18,size,4],[22,size,4],[26,name.length,2]]);
const dir=header(46,[[0,0x02014b50,4],[4,20,2],[6,20,2],[8,0x800,2],[14,33,2],[16,crc,4],[20,size,4],[24,size,4],[28,name.length,2],[42,offset,4]]);
parts.push(local,name,data);central.push(dir,name);offset+=local.length+name.length+size;centralSize+=dir.length+name.length;}
return new Blob([...parts,...central,header(22,[[0,0x06054b50,4],[8,files.length,2],[10,files.length,2],[12,centralSize,4],[16,offset,4]])],{type:'application/zip'});}
root.SpodBugZip={zip};
})(globalThis);
