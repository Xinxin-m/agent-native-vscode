(function(root){'use strict';
const items=[['transcript_path','Copy chat path'],['chat_link','Copy chat link'],['conversation_text','Copy conversation text'],['reference','Copy reference for an agent'],['session_id','Copy session ID'],['resume_command','Copy resume command']];let dismiss;
async function writeClipboard(value){
 const clipboard=navigator.clipboard;
 if(clipboard?.write&&typeof ClipboardItem==='function'){
  // Start the write during the click. WebKit drops activation while the reference loads.
  try{
   await clipboard.write([new ClipboardItem({'text/plain':value.then(text=>new Blob([text],{type:'text/plain'}))})]);
   return;
  }catch{}
 }
 const text=await value;
 try{
  if(clipboard?.writeText){await clipboard.writeText(text);return;}
 }catch{}
 const box=document.createElement('textarea'),previous=document.activeElement;
 box.value=text;box.readOnly=true;box.style.cssText='position:fixed;opacity:0;pointer-events:none';
 document.body.append(box);
 try{box.select();if(!document.execCommand('copy'))throw Error('Clipboard is unavailable.');}
 finally{box.remove();previous?.focus?.({preventScroll:true});}
}
async function referenceValue(field,label,key,options){
 if(field==='chat_link')return options.chatHref(key);
 const route=field==='conversation_text'?'/api/chat':'/api/session/reference';
 const value=await options.request(route+'?key='+encodeURIComponent(key));
 const text=field==='conversation_text'?value.turns?.map(turn=>'['+turn.role+']\n'+(turn.text||'')).join('\n\n'):value[field];
 if(typeof text!=='string'||!text)throw Error('This session has no '+label.toLowerCase().replace('copy ','')+'.');
 return text;
}
async function copyReference(field,key,options){
 const label=items.find(([name])=>name===field)?.[1]||'Copy reference';
 const value=referenceValue(field,label,key,options);
 try{
  if(options.copy)await options.copy(await value);else await writeClipboard(value);
  options.notify?.('Copied');
 }catch(error){options.notify?.(error.message||'Copy failed');}
}
function open(event,key,options){if(!key)return;event.preventDefault();event.stopPropagation();dismiss?.();const menu=document.createElement('div');menu.className='session-reference-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label','Session reference');const previous=document.activeElement;document.body.append(menu);
 const close=()=>{menu.remove();document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',keydown,true);window.removeEventListener('blur',close);if(dismiss===close)dismiss=undefined};
 const outside=e=>{if(!menu.contains(e.target))close()};const keydown=e=>{if(e.key==='Escape'){e.preventDefault();close();previous?.focus?.({preventScroll:true})}if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();const buttons=[...menu.querySelectorAll('button')],index=buttons.indexOf(document.activeElement);buttons[(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus()}};dismiss=close;
 for(const [field,label]of items){const button=document.createElement('button');button.type='button';button.textContent=label;button.setAttribute('role','menuitem');button.onclick=async()=>{
  try{await copyReference(field,key,options);}finally{close();}
 };menu.append(button)}
 const rect=menu.getBoundingClientRect(),anchor=event.currentTarget?.getBoundingClientRect?.();
 const x=anchor?anchor.right-rect.width:event.clientX;
 const y=anchor?(anchor.bottom+rect.height+12<=innerHeight?anchor.bottom+4:anchor.top-rect.height-4):event.clientY;
 menu.style.left=Math.max(8,Math.min(x,innerWidth-rect.width-8))+'px';
 menu.style.top=Math.max(8,Math.min(y,innerHeight-rect.height-8))+'px';
 document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',keydown,true);window.addEventListener('blur',close);menu.querySelector('button')?.focus({preventScroll:true});
}
root.LibrarySessionReference={open,items,copyReference};if(typeof module!=='undefined')module.exports={open,items};
})(typeof window!=='undefined'?window:globalThis);
