import {useEffect,useRef,useState} from 'react';
import {query} from '../api/client';
import {ResourceImage} from '../ui/ResourceImage';
// An image in a message: a reference into the chat's transcript, or a file attached in Library.
export interface MessageFile {name?:string;mime?:string;id?:string;path?:string;image?:string;n?:number}
export const isImage=(file:MessageFile)=>/^image\/(png|jpeg|gif|webp|avif)$/.test(file.mime||'')&&Boolean(file.image||file.id);
export const imagePath=(file:MessageFile,chatKey?:string)=>file.image?query('/api/chat/image',{key:chatKey||'',id:file.image,n:file.n||0}):query('/api/attachment',{id:file.id!});

function MessageImage({src,name}:{src:string;name:string}){
 const [large,setLarge]=useState(false),[near,setNear]=useState(false),box=useRef<HTMLButtonElement>(null);
 // A long chat can hold many screenshots; each loads when it is about to show. The box keeps its height, so nothing jumps.
 useEffect(()=>{const el=box.current;if(!el||near)return;const seen=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))setNear(true)},{rootMargin:'600px'});seen.observe(el);return()=>seen.disconnect()},[near]);
 return <button type="button" ref={box} className={'chat-image'+(large?' is-large':'')} aria-expanded={large} title={large?'Show smaller':'Show full size'} aria-label={(large?'Show smaller: ':'Show full size: ')+name} onClick={()=>setLarge(value=>!value)}>{near&&<ResourceImage src={src} alt={name}/>}</button>;
}
/** The images of one message, below its text. */
export function MessageImages({files,chatKey}:{files?:MessageFile[];chatKey?:string}){
 const images=(files||[]).filter(isImage);
 return images.length?<div className="chat-images">{images.map(file=>{const src=imagePath(file,chatKey);return <MessageImage key={src} src={src} name={file.name||'Image'}/>})}</div>:null;
}
