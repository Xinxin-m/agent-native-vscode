import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Columns3,MoveDiagonal2} from 'lucide-react';
import {CommandCenter} from './CommandCenter';
import './floating-command-center.css';

type Size={width:number;height:number};
function readSize():Size|undefined{
 try{
  const size=JSON.parse(localStorage.getItem('library.commandCenter.size')||'null');
  return size&&Number.isFinite(size.width)&&Number.isFinite(size.height)&&size.width>=420&&size.height>=280?size:undefined;
 }catch{return undefined;}
}

export function FloatingCommandCenter(){
 const [shown,setShown]=useState(()=>new URLSearchParams(location.search).get('view')==='command-center');
 const [linkedView,setLinkedView]=useState<'daily'|'calendar'|undefined>(()=>{
  const query=new URLSearchParams(location.search);
  const tab=query.get('tab');
  return query.get('view')==='command-center'&&(tab==='daily'||tab==='calendar')?tab:undefined;
 });
 const [size,setSize]=useState<Size|undefined>(readSize);
 const [portal,setPortal]=useState<Element>(document.body);
 const dialog=useRef<HTMLDialogElement>(null);
 const trigger=useRef<HTMLButtonElement>(null);
 const drag=useRef<{x:number;y:number;width:number;height:number}|undefined>(undefined);
 const resize=(width:number,height:number)=>setSize({
  width:Math.min(innerWidth-24,Math.max(420,width)),
  height:Math.min(innerHeight-24,Math.max(280,height)),
 });
 useEffect(()=>{
  try{
   if(size)localStorage.setItem('library.commandCenter.size',JSON.stringify(size));
   else localStorage.removeItem('library.commandCenter.size');
  }catch{}
 },[size]);
 useEffect(()=>{
  // A native HTML modal makes the rest of the document inert. Keep the
  // workspace launcher reachable when another utility is in the top layer.
  const update=()=>{
   const modals=Array.from(document.querySelectorAll('dialog:modal')).filter(node=>node!==dialog.current&&!node.classList.contains('chat-lightbox'));
   setPortal(modals.at(-1)||document.body);
  };
  const toggle=(event:Event)=>{if(event.target instanceof HTMLDialogElement)update();};
  document.addEventListener('toggle',toggle,true);update();
  return()=>document.removeEventListener('toggle',toggle,true);
 },[]);
 useEffect(()=>{
  if(!shown)return;
  const node=dialog.current;node?.showModal();
  return()=>{node?.close();trigger.current?.focus({preventScroll:true});};
 },[shown]);
 useEffect(()=>{
  if(shown)return;
  const button=trigger.current;
  if(!button)return;
  let frame=0;
  const headers=new Set<Element>();
  const measure=()=>{
   frame=0;
   const b=button.getBoundingClientRect();
   for(const header of headers){
    const r=header.getBoundingClientRect();
    const overlap=b.width>0&&r.right>b.left&&r.left<b.right&&r.top<b.bottom&&r.bottom>b.top;
    header.classList.toggle('cc-float-clearance',overlap);
   }
  };
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(measure);};
  const resize=new ResizeObserver(schedule);
  const sync=()=>{
   for(const header of headers)if(!header.isConnected){resize.unobserve(header);headers.delete(header);}
   for(const header of document.querySelectorAll('.chat-quiet-tools')){
    if(!headers.has(header)){headers.add(header);resize.observe(header);}
   }
   schedule();
  };
  const changes=new MutationObserver(records=>{
   if(records.some(record=>[...record.addedNodes,...record.removedNodes].some(node=>
    node instanceof Element&&(node.matches('.chat-quiet-tools')||node.querySelector('.chat-quiet-tools')))))sync();
  });
  changes.observe(document.body,{childList:true,subtree:true});
  window.addEventListener('resize',schedule);sync();
  return()=>{
   changes.disconnect();resize.disconnect();window.removeEventListener('resize',schedule);
   cancelAnimationFrame(frame);for(const header of headers)header.classList.remove('cc-float-clearance');
  };
 },[shown,portal]);
 const close=()=>{setShown(false);setLinkedView(undefined);};
 return <>
  {createPortal(<button type="button" className="cc-float" ref={trigger} hidden={shown}
   aria-label="Command center" title="Command center" aria-haspopup="dialog" aria-expanded={shown}
   onClick={()=>setShown(true)}><Columns3 size={18} strokeWidth={1.8} aria-hidden="true"/></button>,portal)}
  {shown&&createPortal(<dialog className="cc-dialog cc-workspace-dialog" aria-label="Command center" ref={dialog} style={size}
   onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===e.currentTarget)close();}}>
   <CommandCenter onClose={close} initialView={linkedView}/>
   <button className="cc-resize" type="button" title="Resize Command center" aria-label="Resize Command center with arrow keys"
    onPointerDown={e=>{const box=dialog.current?.getBoundingClientRect();if(!box)return;e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX,y:e.clientY,width:box.width,height:box.height};}}
    onPointerMove={e=>{const start=drag.current;if(start)resize(start.width+2*(e.clientX-start.x),start.height+2*(e.clientY-start.y));}}
    onLostPointerCapture={()=>{drag.current=undefined;}}
    onKeyDown={e=>{
     const box=dialog.current?.getBoundingClientRect();
     if(!box||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'].includes(e.key))return;
     e.preventDefault();
     if(e.key==='Home'){setSize(undefined);return;}
     const step=e.shiftKey?64:20;
     resize(box.width+(e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0),box.height+(e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0));
    }}><MoveDiagonal2 size={15}/></button>
  </dialog>,document.body)}
 </>;
}
