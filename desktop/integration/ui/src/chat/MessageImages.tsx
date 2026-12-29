import {useEffect,useRef,useState} from 'react';
import {X} from 'lucide-react';
import {query} from '../api/client';
import {ResourceImage} from '../ui/ResourceImage';

// An image in a message: a reference into the chat's transcript, or a file attached in Library.
export interface MessageFile {name?:string;mime?:string;id?:string;path?:string;image?:string;n?:number;width?:number;height?:number}
export const isImage=(file:MessageFile)=>/^image\/(png|jpeg|gif|webp|avif)$/.test(file.mime||'')&&Boolean(file.image||file.id);
export const imagePath=(file:MessageFile,chatKey?:string)=>file.image?query('/api/chat/image',{key:chatKey||'',id:file.image,n:file.n||0}):query('/api/attachment',{id:file.id!});
// One image gets room to be read; several share the line. Known sizes hold their place before the image loads.
export function displaySize({width,height}:MessageFile,count=1){
 if(!width||!height)return undefined;
 const [maxWidth,maxHeight]=count>1?[260,220]:[480,360],scale=Math.min(1,maxWidth/width,maxHeight/height);
 return {width:Math.max(1,Math.round(width*scale)),aspectRatio:`${width} / ${height}`};
}

export type OpenImage={src:string;name:string};
/** One image at full size, over the chat. The chat holds it, so it stays open while its message moves from sent to saved. */
export function Lightbox({src,name,onClose}:{src:string;name:string;onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{dialog.current?.showModal()},[]);
 return <dialog ref={dialog} className="chat-lightbox" aria-label={name} onClose={onClose} onKeyDown={event=>event.stopPropagation()} onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();dialog.current?.close()}}>
  <img src={src} alt={name}/><button type="button" className="chat-lightbox-close" aria-label="Close image"><X size={18}/></button>
 </dialog>;
}
function MessageImage({file,src,count,onOpen}:{file:MessageFile;src:string;count:number;onOpen:(image:OpenImage)=>void}){
 const [near,setNear]=useState(false),box=useRef<HTMLButtonElement>(null),name=file.name||'Image',size=displaySize(file,count);
 // A long chat can hold many screenshots; each loads when it is about to show.
 useEffect(()=>{const el=box.current;if(!el||near)return;const seen=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))setNear(true)},{root:el.closest('.chat-scroll'),rootMargin:'600px'});seen.observe(el);return()=>seen.disconnect()},[near]);
 return <button type="button" ref={box} className={'chat-image'+(size?'':' is-unsized')} style={size} title="Open image" aria-label={'Open image: '+name} onClick={()=>{const shown=box.current?.querySelector('img')?.src;if(shown)onOpen({src:shown,name})}}>{near&&<ResourceImage src={src} alt={name}/>}</button>;
}
/** The images of one message, above its text. */
export function MessageImages({files,chatKey,onOpen}:{files?:MessageFile[];chatKey?:string;onOpen:(image:OpenImage)=>void}){
 const images=(files||[]).filter(isImage);
 return images.length?<div className="chat-images">{images.map(file=>{const src=imagePath(file,chatKey);return <MessageImage key={src} file={file} src={src} count={images.length} onOpen={onOpen}/>})}</div>:null;
}
