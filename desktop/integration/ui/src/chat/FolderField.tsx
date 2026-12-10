import {useEffect,useId,useRef,useState} from 'react';
import {FolderOpen} from 'lucide-react';
import {api,query} from '../api/client';

type Check={path:string;exists:boolean|null};

/** A dropped item names a folder only as a file URL or an absolute path; Finder drops carry no path in a web page. */
export function droppedPath(data:Pick<DataTransfer,'getData'>):string{
 const uri=data.getData('text/uri-list').split('\n').map(line=>line.trim()).find(line=>line&&!line.startsWith('#'))||'';
 if(uri.startsWith('file://'))return decodeURIComponent(new URL(uri).pathname);
 const text=data.getData('text/plain').trim();
 return text.startsWith('/')&&!text.includes('\n')?text:'';
}

export function FolderField({hostId,value,recent,disabled,picking,onChange,onPick}:{hostId:string;value:string;recent:string[];disabled:boolean;picking:boolean;onChange:(path:string)=>void;onPick?:()=>void}){
 const listId=useId(),[open,setOpen]=useState(false),[typed,setTyped]=useState(false),[active,setActive]=useState(-1),[check,setCheck]=useState<Check|null>(null),[note,setNote]=useState('');
 const box=useRef<HTMLDivElement>(null);
 const needle=typed?value.trim().toLowerCase():'';
 const choices=recent.filter(path=>path!==value&&path.toLowerCase().includes(needle)).slice(0,8);
 useEffect(()=>{
  setCheck(null);
  if(!value.startsWith('/'))return;
  let cancelled=false;
  const timer=setTimeout(()=>{api(query('/api/conversation/folder/check',{host_id:hostId,path:value})).then(result=>{if(!cancelled)setCheck({path:value,exists:result.exists})}).catch(()=>{})},400);
  return()=>{cancelled=true;clearTimeout(timer)};
 },[hostId,value]);
 function choose(path:string){onChange(path);setOpen(false);setTyped(false);setActive(-1);setNote('');}
 function keyDown(e:React.KeyboardEvent){
  if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();setOpen(false);return;}
  if(!choices.length||!['ArrowDown','ArrowUp','Enter'].includes(e.key))return;
  if(e.key==='Enter'){if(open&&active>=0){e.preventDefault();choose(choices[active]);}return;}
  e.preventDefault();setOpen(true);setActive(i=>e.key==='ArrowDown'?(i+1)%choices.length:i<=0?choices.length-1:i-1);
 }
 function drop(e:React.DragEvent){
  e.preventDefault();
  const path=droppedPath(e.dataTransfer);
  if(path)choose(path);
  else setNote(onPick?'Finder does not share a dropped folder’s path with this page. Use the folder button.':'Type or paste the folder path on this host.');
 }
 const status=check?.path===value&&check.exists===false?'Folder not found on this host':'';
 return <div className="folder-field" ref={box} onBlur={e=>{if(!box.current?.contains(e.relatedTarget as Node))setOpen(false)}}>
  <div className="folder-field-input" onDragOver={e=>{if(!disabled){e.preventDefault();e.dataTransfer.dropEffect='copy'}}} onDrop={e=>{if(!disabled)drop(e)}}>
   <input disabled={disabled} aria-label="Folder path" role="combobox" aria-expanded={open&&choices.length>0} aria-controls={listId} aria-autocomplete="list" aria-invalid={status?true:undefined} aria-activedescendant={open&&active>=0?listId+'-'+active:undefined}
    title={value||undefined} spellCheck={false} placeholder={onPick?'Type, paste or choose a folder':'Type or paste a folder path'} value={value}
    onFocus={()=>{setOpen(true);setTyped(false);setActive(-1)}} onChange={e=>{onChange(e.target.value);setTyped(true);setOpen(true);setActive(-1);setNote('')}} onKeyDown={keyDown}/>
   {onPick&&<button type="button" className="folder-field-pick" aria-label="Choose folder in Finder" title="Choose folder in Finder" disabled={disabled||picking} onClick={onPick}><FolderOpen size={15}/></button>}
  </div>
  {open&&choices.length>0&&<ul className="folder-field-list" id={listId} role="listbox" aria-label="Recent folders">
   <li className="folder-field-heading" role="presentation">Recent folders</li>
   {choices.map((path,i)=><li key={path} id={listId+'-'+i} role="option" aria-selected={i===active} className={i===active?'active':''} title={path} onPointerDown={e=>{e.preventDefault();choose(path)}}>{path}</li>)}
  </ul>}
  {(status||note||picking)&&<small className="folder-field-hint" role="status">{picking?'Choosing in Finder…':note||status}</small>}
 </div>;
}
