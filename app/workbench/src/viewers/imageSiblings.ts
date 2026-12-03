import {api,query} from '../api/client';
import type {Resource} from '../state/types';
import type {FileRecord} from './helpers';

export const IMAGE_EXTENSIONS=['jpg','jpe','jpeg','png','bmp','gif','ico','webp','avif','svg'];
const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
const byName=(a:string,b:string)=>collator.compare(a,b)||(a<b?-1:a>b?1:0);
const isImageName=(name:string)=>IMAGE_EXTENSIONS.includes(name.split('.').pop()?.toLowerCase()||'');

export function sortedImageNames(names:string[]):string[]{return names.filter(isImageName).sort(byName);}

export function neighbouringImage(images:string[],current:string,direction:-1|1):string|undefined{
 const index=images.indexOf(current);
 return index<0?undefined:images[index+direction];
}

interface Stage {scrollLeft:number;clientWidth:number;scrollWidth:number}
interface StepKey {key:string;altKey:boolean;metaKey:boolean;ctrlKey:boolean;shiftKey:boolean;isComposing:boolean;onStage:boolean}
/** Left or Right on the focused image steps; on a zoomed image that overflows, the key pans until the edge in that direction. */
export function stepDirection(e:StepKey,stage:Stage):-1|1|undefined{
 if(!e.onStage||e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||e.isComposing||!['ArrowLeft','ArrowRight'].includes(e.key))return undefined;
 const left=e.key==='ArrowLeft';
 const canPan=stage.scrollWidth>stage.clientWidth&&(left?stage.scrollLeft>0:stage.scrollLeft+stage.clientWidth<stage.scrollWidth-1);
 return canPan?undefined:left?-1:1;
}

/** Steps through the images of one folder. It lists the folder once, drops a press while another is pending, and never caches a failure. */
export function createImageStepper(){
 let busy=false,cached:{key:string;images:string[]}|undefined;
 async function listImages(file:FileRecord,folder:string){
  const names:string[]=[];
  let cursor='';
  do{
   const page=await api(query('/api/files/list',{root_id:file.root_id,path:folder,cursor}));
   if(page.truncated)throw new Error('Folder too large to step through');
   for(const entry of page.entries)if(entry.type==='file')names.push(entry.name);
   cursor=page.next_cursor??'';
  }while(cursor);
  return sortedImageNames(names);
 }
 return async function step(file:FileRecord,resource:Resource,direction:-1|1):Promise<Resource|undefined>{
  if(busy||!file.root_id||file.relative_path===undefined)return undefined;
  busy=true;
  try{
   const slash=file.relative_path.lastIndexOf('/'),folder=slash<0?'':file.relative_path.slice(0,slash),key=file.root_id+'\n'+folder;
   if(cached?.key!==key||!cached.images.includes(file.name))cached={key,images:await listImages(file,folder)};
   const name=neighbouringImage(cached.images,file.name,direction);
   if(!name)return undefined;
   const parent=file.path.slice(0,file.path.lastIndexOf('/'));
   return {kind:'file',host_id:file.host_id,root_id:file.root_id,path:parent+'/'+name,title:name,meta:{backTo:resource.meta?.backTo,focusImage:Math.random().toString(36).slice(2)}};
  }catch(error){
   cached=undefined;
   throw error;
  }finally{busy=false;}
 };
}
