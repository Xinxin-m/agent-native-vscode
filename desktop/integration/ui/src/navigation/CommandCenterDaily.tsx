import {useState,type FormEvent} from 'react';
import {ChevronLeft,ChevronRight,ExternalLink,FileText,Mail,MessageSquare,Plus} from 'lucide-react';
import type {DailyItem,DailyPlan,RegisteredThread} from '../chat/taskIndex';
import './command-center-daily.css';

type Project={id:string;name:string;breadcrumb:string;depth:number};
type Links={notes?:string;session_key?:string;url?:string;path?:string;thread_id?:string};
export type DailyMutation=
 |({action:'daily_add';item_id:string;date:string;title:string;project_id:string}&Links)
 |{action:'daily_check';item_id:string;done:boolean}
 |{action:'daily_carry';item_id:string;date:string;from_date:string};

type Props={plan?:DailyPlan;error?:string;projects:Project[];scope:string;threads:RegisteredThread[];
 sessions:{key:string;title:string;project_id:string}[];available:boolean;busy:boolean;
 save:(command:DailyMutation,message:string)=>Promise<boolean>;
 openSession:(key:string,title:string)=>void;openLink:(kind:'url'|'file',value:string)=>void};

const dayFormat=new Intl.DateTimeFormat(undefined,{weekday:'short',timeZone:'UTC'});
const fullDate=new Intl.DateTimeFormat(undefined,{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'});
const dateFormat=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const fromDay=(stamp:string)=>new Date(stamp+'T00:00:00Z');
function shift(stamp:string,offset:number){
 const day=fromDay(stamp);day.setUTCDate(day.getUTCDate()+offset);return day.toISOString().slice(0,10);
}
function localToday(){
 const now=new Date();
 return [now.getFullYear(),now.getMonth()+1,now.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
}

export function CommandCenterDaily({plan,error,projects,scope,threads,sessions,available,busy,save,openSession,openLink}:Props){
 const today=localToday();
 const [selected,setSelected]=useState(today);
 const [adding,setAdding]=useState(false);
 const [details,setDetails]=useState(false);
 const [earlier,setEarlier]=useState(false);
 const [project,setProject]=useState('');
 const [savingId,setSavingId]=useState('');
 const monday=shift(selected,-(fromDay(selected).getUTCDay()+6)%7);
 const days=Array.from({length:7},(_,index)=>shift(monday,index));
 const labels=new Map(projects.map(p=>[p.id,p.breadcrumb]));
 const rows=(plan?.items||[]).filter(row=>scope==='*'||labels.has(row.project_id));
 const dated=rows.filter(row=>row.date===selected);
 const carried=rows.filter(row=>row.status==='open'&&row.date<selected).sort((a,b)=>b.date.localeCompare(a.date));
 const dayRows=(done:boolean)=>dated.filter(row=>(row.status==='done')===done);
 const projectId=labels.has(project)?project:labels.has(scope)?scope:projects[0]?.id||'';
 const ready=available&&!!plan&&!error;
 const begin=()=>{setSavingId(globalThis.crypto.randomUUID());setAdding(true);};
 const submit=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();
  const values=new FormData(event.currentTarget);
  const title=String(values.get('title')||'').trim();
  if(!title||!projectId)return;
  const links=Object.fromEntries(['notes','session_key','path','url','thread_id'].flatMap(name=>{
   const value=String(values.get(name)||'').trim();return value?[[name,value]]:[];
  }));
  if(await save({action:'daily_add',item_id:savingId,date:selected,title,project_id:projectId,...links},'Checklist item added.')){
   setAdding(false);setDetails(false);
  }
 };
 const render=(row:DailyItem,prior=false)=><li className="cc-daily-item" key={row.id} data-item={row.id}>
  {!prior&&<input type="checkbox" checked={row.status==='done'} aria-label={'Complete '+row.title} disabled={!ready||busy}
   onChange={event=>void save({action:'daily_check',item_id:row.id,done:event.currentTarget.checked},event.currentTarget.checked?'Checklist item completed.':'Checklist item reopened.')}/>}
  <div className="cc-daily-copy">
   <span className="cc-daily-title">{row.title}</span>
   <small>{[labels.get(row.project_id)||row.project_id,prior?dateFormat.format(fromDay(row.date)):null].filter(Boolean).join(' · ')}</small>
   {row.notes&&<details><summary>Notes</summary><p>{row.notes}</p></details>}
  </div>
  <div className="cc-daily-links">
   {prior?<button type="button" disabled={!ready||busy}
    aria-label={'Carry '+row.title} onClick={()=>void save({action:'daily_carry',item_id:row.id,date:selected,from_date:row.date},'Checklist item carried forward.')}>Carry forward</button>:<>
    {row.session_key&&<button type="button" title="Open session" aria-label={'Open session for '+row.title}
     onClick={()=>openSession(row.session_key!,row.title)} className="cc-daily-icon"><MessageSquare size={15} aria-hidden="true"/></button>}
    {row.path&&<button type="button" title={row.path} aria-label={'Open file for '+row.title}
     onClick={()=>openLink('file',row.path!)} className="cc-daily-icon"><FileText size={15} aria-hidden="true"/></button>}
    {row.url&&(/^message:\/\/%3C[\w.+%-]+%40[\w.-]+%3E$/i.test(row.url)?
     <a href={row.url} title="Open in Apple Mail" aria-label={'Open invitation for '+row.title} onClick={event=>{
      if((window as any).libraryRpc){event.preventDefault();openLink('url',row.url!);}
     }} className="cc-daily-icon"><Mail size={15} aria-hidden="true"/></a>:
     <button type="button" title={row.url} aria-label={'Open link for '+row.title}
     onClick={()=>openLink('url',row.url!)} className="cc-daily-icon"><ExternalLink size={15} aria-hidden="true"/></button>)}
   </>}
  </div>
 </li>;
 const done=dayRows(true);
 return <section className="cc-daily" aria-label="Daily checklist">
  <header className="cc-daily-calendar">
   <div className="cc-daily-period">
    <strong>{dateFormat.formatRange(fromDay(days[0]),fromDay(days[6]))}</strong>
    <div><button type="button" className="cc-mini" aria-label="Previous week" title="Previous week" onClick={()=>setSelected(shift(selected,-7))}><ChevronLeft size={16}/></button>
     <button type="button" className="cc-daily-today" onClick={()=>setSelected(today)}>Today</button>
     <button type="button" className="cc-mini" aria-label="Next week" title="Next week" onClick={()=>setSelected(shift(selected,7))}><ChevronRight size={16}/></button></div>
   </div>
   <div className="cc-daily-days" role="group" aria-label="Days this week">
    {days.map(stamp=><button type="button" key={stamp} aria-label={fullDate.format(fromDay(stamp))} aria-pressed={stamp===selected}
     aria-current={stamp===today?'date':undefined} onClick={()=>setSelected(stamp)}>
     <small>{dayFormat.format(fromDay(stamp))}</small><strong>{fromDay(stamp).getUTCDate()}</strong>
    </button>)}
   </div>
  </header>
  <div className="cc-daily-heading"><h2>{fullDate.format(fromDay(selected))}</h2>
   {ready&&projects.length>0&&!adding&&<button type="button" aria-label="Add checklist item" title="Add checklist item" className="cc-mini" onClick={begin}><Plus size={16}/></button>}
  </div>
  {error?<p role="alert">{error}</p>:!available?<p role="status">Daily checklist unavailable on this server.</p>:!plan?<p role="status">Loading checklist…</p>:<>
   {adding&&<form className="cc-daily-form" onSubmit={event=>void submit(event)} onKeyDown={event=>{
    if(event.key==='Escape'){event.stopPropagation();setAdding(false);setDetails(false);}
   }}>
    <div><input autoFocus required name="title" maxLength={180} placeholder="What needs doing?" aria-label="Checklist item"/>
     <select aria-label="Checklist project" value={projectId} onChange={event=>setProject(event.currentTarget.value)}>
      {projects.map(row=><option key={row.id} value={row.id}>{' '.repeat(row.depth*2)+row.name}</option>)}
     </select>
     <button type="submit" disabled={busy}>Add</button><button type="button" onClick={()=>{setAdding(false);setDetails(false);}}>Cancel</button>
    </div>
    <details open={details} onToggle={event=>setDetails(event.currentTarget.open)}><summary>Notes and links</summary>
     <div><textarea name="notes" aria-label="Checklist notes" placeholder="Notes" maxLength={2048}/>
      <select key={'session-'+projectId} name="session_key" aria-label="Link a session">
       <option value="">Link a session</option>
       {sessions.filter(row=>row.project_id===projectId).slice(0,50).map(row=><option key={row.key} value={row.key}>{row.title}</option>)}
      </select>
      <select key={'thread-'+projectId} name="thread_id" aria-label="Link a thread">
       <option value="">Link a thread</option>
       {threads.filter(row=>row.project_id===projectId&&!row.archived&&!row.effective_archived).map(row=><option key={row.id} value={row.id}>{row.title}</option>)}
      </select>
      <input type="url" name="url" placeholder="https://" aria-label="External link"/>
      <input name="path" placeholder="/path/to/file" aria-label="Local file"/>
     </div>
    </details>
   </form>}
   {!dated.length&&!adding&&<p className="cc-daily-empty">Nothing planned for this day.</p>}
   <ul className="cc-daily-list">{dayRows(false).map(row=>render(row))}</ul>
   {done.length>0&&<details className="cc-daily-disclosure"><summary>Completed · {done.length}</summary>
    <ul className="cc-daily-list">{done.map(row=>render(row))}</ul>
   </details>}
   {carried.length>0&&<details className="cc-daily-disclosure" open={earlier} onToggle={event=>setEarlier(event.currentTarget.open)}>
    <summary>Unfinished from earlier · {carried.length}</summary><ul className="cc-daily-list">{carried.map(row=>render(row,true))}</ul>
   </details>}
  </>}
 </section>;
}
