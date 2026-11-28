'use strict';
const fs=require('node:fs/promises');
const {constants}=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const extensions=new Map([['image/png','png'],['image/jpeg','jpg'],['image/webp','webp'],['image/gif','gif']]);
const pastedName=/^pasted-image-[a-f0-9-]{36}\.(png|jpg|webp|gif)$/;
const maxBytes=12*1024*1024;
function matches(bytes,type){
 if(type==='image/png')return bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
 if(type==='image/jpeg')return bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 if(type==='image/webp')return bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
 return type==='image/gif'&&/^GIF8[79]a$/.test(bytes.toString('ascii',0,6));
}
async function savePastedImage(file,mime,data){
 if(!extensions.has(mime)||typeof data!=='string'||data.length>Math.ceil(maxBytes/3)*4)throw Error('Paste a PNG, JPEG, WebP or GIF image up to 12 MB.');
 const bytes=Buffer.from(data,'base64');
 if(!matches(bytes,mime))throw Error('The clipboard image could not be decoded.');
 if(!file){
  if(data.length>750000)throw Error('This file supports embedded clipboard images up to 550 KB. Paste a smaller image.');
  return 'data:'+mime+';base64,'+data;
 }
 const name='pasted-image-'+randomUUID()+'.'+extensions.get(mime);
 await fs.writeFile(path.join(path.dirname(file),name),bytes,{flag:'wx'});
 return name;
}
// Only serve created-image filenames. Never follow a link to a different file.
async function pastedImageUri(file,name,remaining=Infinity){
 if(!file||!pastedName.test(name))return null;
 const sibling=path.join(path.dirname(file),name);
 const handle=await fs.open(sibling,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK).catch(()=>null);
 if(!handle)return null;
 try{
  const stat=await handle.stat();
  if(!stat.isFile()||stat.size>maxBytes||Math.ceil(stat.size/3)*4>remaining)return null;
  const type=[...extensions].find(([,ext])=>name.endsWith('.'+ext))[0];
  const head=Buffer.alloc(12);await handle.read(head,0,12,0);
  if(!matches(head,type))return null;
  // Return the checked bytes rather than granting the webview a filesystem root.
  const data=Buffer.alloc(stat.size);
  let offset=0;
  while(offset<data.length){
   const read=await handle.read(data,offset,data.length-offset,offset);
   if(!read.bytesRead)return null;
   offset+=read.bytesRead;
  }
  return 'data:'+type+';base64,'+data.toString('base64');
 } finally {await handle.close();}
}
module.exports={savePastedImage,pastedImageUri};
