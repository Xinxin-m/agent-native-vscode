import {api} from '../api/client';
import type {FileRecord} from './helpers';

const formats:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp','image/avif':'avif'};
export function pastedImages(event:ClipboardEvent){
 return Array.from(event.clipboardData?.items||[]).filter(item=>item.kind==='file'&&formats[item.type]).map(item=>item.getAsFile()).filter((file):file is File=>!!file);
}
export async function savePastedImage(image:File,file:FileRecord){
 if(image.size>20*1024*1024)throw Error('This image exceeds the 20 MB upload limit.');
 const url=await new Promise<string>((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(String(reader.result));
  reader.onerror=()=>reject(Error('Could not read the clipboard image.'));
  reader.readAsDataURL(image);
 });
 if(!file.root_id){
  if(url.length>900000)throw Error('Open this document in a writable workspace to paste a large image.');
  return url;
 }
 const dir=(file.relative_path||file.name).split('/').slice(0,-1).join('/');
 const name='image-'+crypto.randomUUID()+'.'+formats[image.type];
 const result=await api('/api/files/upload',{root_id:file.root_id,dir,name,data:url.slice(url.indexOf(',')+1)});
 return result.path.split('/').pop() as string;
}
