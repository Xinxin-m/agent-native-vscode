import {useState} from 'react';
import {Archive,ArrowUpRight,Check,Clock3,Moon,RotateCcw,X} from 'lucide-react';
import type {IndexedTask,RegisteredThread,TaskIndex} from '../chat/taskIndex';
import './command-center-history.css';

const groups={completed:{name:'Completed',icon:Check},dropped:{name:'Dropped',icon:X},cancelled:{name:'Cancelled',icon:X},archived:{name:'Archived',icon:Archive}};
type Group=keyof typeof groups|'older';
export type HistoryRow={id:string;title:string;group:Group;at?:number;status?:string;project?:string;thread?:string;key?:string;evidence?:string;task?:IndexedTask;entry?:RegisteredThread};
const WINDOW=3*24*60*60*1000;
const stamp=(...values:(string|undefined)[])=>{for(const value of values){const at=Date.parse(value||'');if(Number.isFinite(at))return at;}return undefined;};
export const taskIsTerminal=(task:IndexedTask)=>task.triage==='dropped'||task.triage==='completed'||task.status==='done'||task.status==='cancelled';
export const taskIsCurrent=(task:IndexedTask,now=Date.now())=>!taskIsTerminal(task)&&(task.live&&(!task.availability||task.availability==='live')||task.activity==='scheduled'||(stamp(task.updated_at)!==undefined&&stamp(task.updated_at)!>now-WINDOW&&stamp(task.updated_at)!<=now+300000));

export function historyRows(index:TaskIndex,projects:Map<string,string>,inScope:(id:string|undefined)=>boolean,now=Date.now()):HistoryRow[]{
 const rows:HistoryRow[]=[];
 const seen=new Set<string>();
 for(const task of [...index.tasks,...index.dropped_tasks||[]]){
  if(!inScope(task.project_id)||seen.has(task.id))continue;seen.add(task.id);
  if(task.session_stale&&!taskIsTerminal(task))continue;
  const at=stamp(task.triaged_at,task.closed_at,task.updated_at);
  const group:Group|undefined=task.triage==='dropped'?'dropped':task.status==='done'||task.triage==='completed'?'completed':task.status==='cancelled'?'cancelled':undefined;
  if(!group&&!taskIsTerminal(task)&&taskIsCurrent(task,now))continue;
  const actualGroup=group||(taskIsTerminal(task)?'completed':'older');
  const keys=[task.session_key,...task.session_keys||[],task.source_session_key];
  rows.push({id:'task:'+task.id,title:task.title,group:actualGroup,at,status:task.status==='doing'?'In progress':task.status==='todo'?'To do':task.status==='blocked'?'Blocked':task.status==='done'?'Done':'Cancelled',project:projects.get(task.project_id||'')||task.project_label,
   thread:task.thread_label!==task.title?task.thread_label:undefined,key:keys.find(Boolean),evidence:task.evidence,task});
 }
 for(const entry of index.registered_threads||[]){
  if(!inScope(entry.project_id))continue;
  const terminalEntry=entry.archived||entry.historical||entry.cancelled||entry.effective_archived;
  const at=stamp(entry.closed_at,entry.touched_at);
  const isCurrent=entry.activity==='scheduled'||(at!==undefined&&at>now-WINDOW&&at<=now+300000);
  if(!terminalEntry&&isCurrent)continue;
  const state=entry.status?.toLowerCase();
  const group:Group=terminalEntry?(entry.cancelled||state==='cancelled'?'cancelled':entry.archived||entry.effective_archived?'archived':state==='completed'||state==='done'?'completed':'archived'):'older';
  rows.push({id:`thread:${entry.project_id}:${entry.id}`,title:entry.title,group,at,status:entry.status||'Status unknown',project:projects.get(entry.project_id||''),
   key:entry.session_key||entry.session_keys?.[0],entry});
 }
 return rows.sort((a,b)=>(b.at||0)-(a.at||0)||a.title.localeCompare(b.title));
}

// Sessions idle three days with open rows: listed once here instead of row by row.
export type StaleRow={key:string;title:string;project?:string;at?:number;count:number};
export function staleSessionRows(index:TaskIndex,projects:Map<string,string>,inScope:(id:string|undefined)=>boolean):StaleRow[]{
 return (index.stale_sessions||[]).filter(entry=>inScope(entry.project_id)).map(entry=>({key:entry.session_key,title:entry.session_title||'Untitled session',
  project:projects.get(entry.project_id||'')||entry.project_label,at:stamp(entry.idle_since),count:entry.task_ids.length}));
}

const shortDate=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric'});
export function CommandCenterHistory({rows,stale=[],open,revive,closeStale,busy}:{rows:HistoryRow[];stale?:StaleRow[];open:(key:string,title:string)=>void;revive?:(row:HistoryRow)=>void;closeStale?:()=>void;busy:boolean}){
 const [shown,setShown]=useState<Partial<Record<Group,number>>>({});
 return <section className="cc-history" aria-label="History">
  <div className="cc-history-heading"><h2>History</h2><span>Completed and older work</span></div>
  {!rows.length&&!stale.length&&<p>No history yet.</p>}
  <div className="cc-history-groups">{stale.length>0&&<section className="cc-history-group" data-history="stale" aria-label="Stale sessions">
   <h3><Moon size={14} aria-hidden="true"/>Stale sessions<span>{stale.length}</span>{closeStale&&<button type="button" className="cc-history-close-stale" disabled={busy} onClick={closeStale}>Close all stale</button>}</h3>
   <ul>{stale.map(row=><li className="cc-history-row" key={row.key}>
    <div className="cc-history-top"><button type="button" className="cc-history-open" onClick={()=>open(row.key,row.title)}><strong>{row.title}</strong><ArrowUpRight size={13} aria-hidden="true"/></button></div>
    <small>{[row.project,row.at?'Idle since '+shortDate.format(row.at):undefined,row.count+(row.count===1?' open task':' open tasks')].filter(Boolean).join(' · ')}</small>
   </li>)}</ul>
  </section>}{[...Object.entries(groups),['older',{name:'Older or inactive',icon:Clock3}] as const].map(([id,{name,icon:Icon}])=>{
   const items=rows.filter(row=>row.group===id);
   if(!items.length)return null;
   const limit=shown[id as Group]||8;
   return <section className="cc-history-group" data-history={id} aria-label={name} key={id}>
    <h3><Icon size={14} aria-hidden="true"/>{name}<span>{items.length}</span></h3>
    <ul>{items.slice(0,limit).map(row=><li className="cc-history-row" key={row.id} data-task-id={row.task?.id}>
     <div className="cc-history-top">
      {row.key?<button type="button" className="cc-history-open" onClick={()=>open(row.key!,row.title)}>
       <strong>{row.title}</strong><ArrowUpRight size={13} aria-hidden="true"/>
      </button>:<strong>{row.title}</strong>}
      {revive&&row.group!=='older'&&<button type="button" className="cc-history-revive" disabled={busy} aria-label={`Revive ${row.title}`} title="Revive" onClick={()=>revive(row)}><RotateCcw size={14} aria-hidden="true"/></button>}
     </div>
     <small>{[row.project,row.thread,row.at?shortDate.format(row.at):'Date unknown',row.status].filter(Boolean).join(' · ')}</small>
     {row.evidence&&<details><summary>Evidence</summary><p>{row.evidence}</p></details>}
    </li>)}</ul>
    {items.length>limit&&<button type="button" className="cc-more cc-history-more" onClick={()=>setShown({...shown,[id]:limit+8})}>Show {Math.min(8,items.length-limit)} more</button>}
   </section>;
  })}</div>
 </section>;
}
