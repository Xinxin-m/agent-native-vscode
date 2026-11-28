import React,{useEffect,useMemo,useRef,useState} from 'react';
import {createProject} from './projectCreate';
import {providerLabel,relativeTime} from './chats';
import './create-project.css';

export function CreateProject({chats,projects,initialKey,onClose,refresh,notify}:any){
 const [step,setStep]=useState<'chats'|'name'>('chats'),[selected,setSelected]=useState<Set<string>>(()=>new Set(initialKey?[initialKey]:[]));
 const returnFocus=useRef(document.activeElement as HTMLElement|null),dialog=useRef<HTMLElement>(null),[limit,setLimit]=useState(50);
 const [query,setQuery]=useState(''),[name,setName]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const recent=useMemo(()=>chats.filter((c:any)=>!c.archived||selected.has(c.key)).filter((c:any)=>String(c.title||'').toLowerCase().includes(query.toLowerCase())),[chats,query,selected]);
 useEffect(()=>{return()=>{const previous=returnFocus.current;if(previous?.isConnected)previous.focus();else (document.querySelector('[aria-label="Projects, open all projects"]') as HTMLElement|null)?.focus();};},[]);
 useEffect(()=>{setLimit(50);},[query]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==='Tab'){const items=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)')||[]);if(items.length){const first=items[0],last=items[items.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}}if(e.key==='Escape'&&!busy){e.preventDefault();e.stopPropagation();if(step==='name')setStep('chats');else onClose();}};window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);},[step,busy,onClose]);
 async function create(){if(!name.trim()||busy)return;setBusy(true);setError('');try{
  const warning=await createProject(name.trim(),[...selected],projects);
  try{await refresh();}catch{}onClose();notify(warning||'Project created.');
 }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
 return <div className="create-project-overlay" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)onClose();}}><section ref={dialog} className="create-project-dialog" role="dialog" aria-modal="true" aria-labelledby="create-project-title">
  <h2 id="create-project-title">{step==='chats'?'Choose conversations':'Name project'}</h2>
  {step==='chats'?<><p>Select recent conversations to add, or continue with none.</p><input autoFocus aria-label="Search recent conversations" placeholder="Search conversations" value={query} onChange={e=>setQuery(e.target.value)}/><div className="create-project-list">{recent.slice(0,limit).map((chat:any)=><label key={chat.key}><input type="checkbox" checked={selected.has(chat.key)} onChange={()=>setSelected(current=>{const next=new Set(current);next.has(chat.key)?next.delete(chat.key):next.add(chat.key);return next;})}/><span><strong>{chat.title}</strong><small>{providerLabel(chat)} · {relativeTime(chat.ts_last)}</small></span></label>)}{recent.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+50)}>Show more conversations</button>}{!recent.length&&<p>No matching conversations.</p>}</div><footer><button onClick={onClose}>Cancel</button><button className="primary" onClick={()=>setStep('name')}>Next</button></footer></>:<form onSubmit={e=>{e.preventDefault();void create();}}><input autoFocus aria-label="Project name" placeholder="Project name" value={name} onChange={e=>setName(e.target.value)}/>{error&&<p role="alert">{error}</p>}<footer><button type="button" disabled={busy} onClick={()=>setStep('chats')}>Back</button><button className="primary" disabled={!name.trim()||busy}>{busy?'Creating…':'Create project'}</button></footer></form>}
 </section></div>;
}
