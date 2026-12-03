import {useEffect,useId,useRef,useState} from 'react';
import {ArrowUpRight,ChevronRight,Grid2X2,MoveDiagonal2,X} from 'lucide-react';
import {useWorkbench} from '../state/context';
import {useTaskIndex,useEvidenceRead,recordedTaskStatus,type IndexedTask as Task,type RegisteredThread} from '../chat/taskIndex';
import './command-center.css';

type Decision={key?:string;run_id:string;request_id:string;kind:string;host_id?:string;payload?:any};
type ManagedRun={id:string;key?:string;conversation_key?:string;title?:string;status:string;provider?:string;host_id?:string;stalled?:boolean;recovery_blocked?:boolean};
type OutsideSession={id:string;session_id?:string;chat_key?:string;name?:string;tool?:string;node?:string;alive?:boolean;process_only?:boolean;observed_at?:number;live_status?:string;broker_run_id?:string};
type OwnerRow={id:string;key?:string;title:string;owner?:string;host?:string;status:string;runId?:string};
type ThreadRow={title:string;host?:string;tasks:Task[];owners:OwnerRow[];registry?:RegisteredThread};
type Project={id:string;name:string;threads:Map<string,ThreadRow>};

function arrayField<T>(key:string){
 return (reply:Record<string,T[]>)=>{
  if(!Array.isArray(reply?.[key]))throw Error('Evidence unavailable');
  return reply[key];
 };
}
const decisionRead=arrayField<Decision>('items');
const runRead=arrayField<ManagedRun>('runs');
const liveRead=arrayField<OutsideSession>('sessions');
const order={doing:0,blocked:1,todo:2,done:3,cancelled:4};
const finished=(task:Task)=>task.status==='done'||task.status==='cancelled';
const ownerLabel=(provider?:string)=>provider==='codex'?'Codex':provider==='claude'?'Claude':provider||'Owner unknown';
const ownerOf=(task:Task)=>!task.owner&&!task.provider?'':task.owner&&task.owner!==task.provider?task.owner:ownerLabel(task.provider);
const managedStatus=(run:ManagedRun)=>run.recovery_blocked?'Recovery needed':run.stalled?'Status stale':/wait|await/.test(run.status)?'Waiting for input':run.status==='queued'?'Queued':run.status==='running'?'Running':'Status unknown';
const queuedOrActive=(run:ManagedRun)=>run.recovery_blocked||['running','queued','starting','interrupting','waiting','waiting_for_input'].includes(run.status);

function Row({title,detail,extra,tone,action}:{title:string;detail:string;extra?:string;tone?:string;action?:()=>void}){
 const copy=<><span className={'cc-mark'+(tone==='urgent'?' cc-urgent':tone==='running'?' cc-running':'')} aria-hidden="true"/><span className="cc-task-copy"><strong>{title}</strong><small>{detail}</small>{extra&&<small className="cc-excerpt">{extra}</small>}</span>{action&&<ArrowUpRight size={13} aria-hidden="true"/>}</>;
 return action?<button type="button" onClick={action}>{copy}</button>:<div className="cc-row-static">{copy}</div>;
}

function Thread({data,status,location,open,showFinished}:{data:ThreadRow;showFinished?:boolean;status:(task:Task)=>string;location:(host?:string)=>string;open:(key:string,title:string,runId?:string)=>void}){
 const {title,host,owners,registry}=data;
 const pending=data.tasks.filter(task=>!finished(task));
 const done=data.tasks.filter(finished);
 const live=owners.some(row=>row.status==='Running')||pending.some(task=>status(task)==='Running');
 const current=pending.find(task=>task.status==='doing');
 const taskRow=(task:Task)=>{
  const state=status(task);
  const key=task.session_key||(task.session_keys?.length===1?task.session_keys[0]:undefined);
  return <li key={task.id}><Row title={task.title} detail={[ownerOf(task),state,task.host_id&&task.host_id!==host?location(task.host_id):null].filter(Boolean).join(' · ')}
   extra={[task.dependency,task.evidence].filter(Boolean).join(' · ')} tone={state==='Running'?'running':undefined} action={key?()=>open(key,title):undefined}/></li>;
 };
 const ownerRow=(row:OwnerRow)=><li key={row.id}><Row title={row.title} detail={[ownerLabel(row.owner),row.status,location(row.host),'No current task recorded'].join(' · ')}
    tone={row.status==='Running'?'running':undefined} action={row.key?()=>open(row.key,row.title,row.runId):undefined}/></li>;
 if(!data.tasks.length&&owners.length===1&&owners[0].title===title)return <ul className="cc-thread cc-rows">{ownerRow(owners[0])}</ul>;
 const heading=<><strong>{title}</strong>{current&&<span className="cc-thread-peek">{current.title} · {ownerOf(current)}</span>}</>;
 if(!owners.length&&!data.tasks.length && registry?.session_key)return <ul className="cc-thread cc-rows"><li><Row title={title} detail={[location(host),registry.status].filter(Boolean).join(' · ')} action={()=>open(registry.session_key!,title)}/></li></ul>;
 if(!owners.length&&!data.tasks.length && (registry?.session_keys?.length||registry?.next_action))return <details className="cc-thread"><summary><ChevronRight size={14}/>{heading}<small>{location(host)}</small></summary>
  <ul className="cc-rows">{registry?.next_action&&<li className="cc-next">{registry.next_action}</li>}{registry?.session_keys?.map((key:string)=><li key={key}><Row title={key} detail="Open conversation" action={()=>open(key,title)}/></li>)}</ul></details>;
 if(!owners.length&&!data.tasks.length)return <div className="cc-thread cc-registered">{heading}<small>{[registry?.status,'No linked tasks'].filter(Boolean).join(' · ')}</small></div>;
 const blocked=pending.filter(task=>task.status==='blocked').length;
 const summary=live?'Running':owners[0]?.status|| (blocked?`${blocked} blocked`:pending[0]?`${pending.length} open`:`${done.length} finished`);
 return <details className="cc-thread" open={showFinished||live||owners.length>0||undefined}>
  <summary><ChevronRight size={14}/><span className="cc-thread-text">{heading}</span><small>{location(host)} · {summary}</small></summary>
  <ul className="cc-rows">
   {owners.map(ownerRow)}
   {pending.map(taskRow)}
  </ul>
  {!!done.length&&(showFinished?<ul className="cc-rows">{done.map(taskRow)}</ul>:<details className="cc-done"><summary>{done.every(task=>task.status==='done')?'Done':'Finished'} · {done.length}</summary><ul className="cc-rows">{done.map(taskRow)}</ul></details>)}
 </details>;
}

function decisionExcerpt(payload:any){
 const detail=payload?.params||payload;
 const candidates=[payload?.questions?.[0]?.question,detail?.questions?.[0]?.question,
  detail?.input?.questions?.[0]?.question,detail?.reason,detail?.description,detail?.question,
  detail?.prompt,detail?.command,detail?.input?.command,detail?.toolName];
 const excerpt=candidates.find(value=>typeof value==='string'&&value.trim());
 return typeof excerpt==='string'?excerpt.replace(/\s+/g,' ').trim().slice(0,300):undefined;
}

export function CommandCenter({onClose}:{onClose?:()=>void}){
 const heading=useId();
 const wb=useWorkbench();
 const tasks=useTaskIndex(true);
 const decisions=useEvidenceRead('/api/attention',decisionRead);
 const managed=useEvidenceRead('/api/runs',runRead);
 const external=useEvidenceRead('/api/live',liveRead);
 const chats=new Map<string,any>((wb.data?.chats||[]).map((chat:any)=>[chat.key,chat]));
 const assignments=wb.data?.projects?.assignments||{};
 const runs=new Map((managed.data||[]).map(run=>[run.id,run]));
 const hosts=new Map((wb.hosts||[]).map(host=>[host.id,host]));
 const projectNames=new Map<string,string>((wb.data?.projects?.projects||[]).map((project:any)=>[project.id,project.name]));
 const location=(host?:string)=>!host?'Location unknown':host==='sc'?'SC':['local','mac'].includes(host)?'This Mac':hosts.get(host)?.label||hosts.get(host)?.name||host;
 const status=(task:Task)=>{
  if(task.status==='doing'&&!tasks.failed){
   const run=runs.get(task.run_id),host=hosts.get(task.host_id);
   if(task.availability==='offline'||host?.online===false||host?.state==='offline')return 'Host offline';
   if(task.live&&run)return managed.failed||!queuedOrActive(run)?'Last reported in progress':managedStatus(run);
  }
  return recordedTaskStatus(task,tasks.failed);
 };
 const open=(key:string,title:string,runId?:string)=>{
  onClose?.();
  wb.open({kind:'chat',key,title:chats.get(key)?.title||title,runId},'tab');
 };
 const projects=new Map<string,Project>();
 const ensure=(projectId:string|undefined,threadId:string,title:string,host?:string,projectLabel?:string)=>{
  const id=projectId||'';
  const project=projects.get(id)||{id,name:projectLabel||projectNames.get(id)||(id?id:'Unassigned'),threads:new Map()};
  projects.set(id,project);
  const thread=project.threads.get(threadId)||{title,host,tasks:[],owners:[]};
  project.threads.set(threadId,thread);
  return thread;
 };
 const bySession=new Map<string,{thread:ThreadRow;task:Task}[]>();
 for(const entry of tasks.data?.registered_threads||[]){
  ensure(entry.project_id,entry.id,entry.title,entry.host_id).registry=entry;
 }
 for(const task of [...(tasks.data?.tasks||[])].sort((a,b)=>order[a.status]-order[b.status])){
  const chat=chats.get(task.session_key);
  const root=task.thread_id||chat?.root_key||task.session_key||task.id;
  const title=task.thread_label||chats.get(root)?.title||chat?.title||'Session';
  const thread=ensure(task.project_id,root,title,task.host_id,task.project_label);
  thread.tasks.push(task);
  const keys=new Set([task.session_key,...task.session_keys||[]].filter(Boolean));
  for(const key of keys)bySession.set(key,[...bySession.get(key)||[],{thread,task}]);
 }
 const addOwner=(row:OwnerRow)=>{
  const key=row.key;
  const links=bySession.get(key)||[];
  if(links.some(({task})=>!tasks.failed&&task.status==='doing'&&row.runId&&task.run_id===row.runId&&task.live))return;
  const threadLinks=new Set(links.map(({thread})=>thread));
  const chat=chats.get(key);
  const root=chat?.root_key||key;
  const mapped=threadLinks.size===1?[...threadLinks][0]:undefined;
  const thread=mapped||ensure(assignments[key]||assignments[root],root||row.id,chats.get(root)?.title||row.title,row.host);
  if(!thread.owners.some(owner=>owner.key&&owner.key===row.key&&owner.host===row.host))thread.owners.push(row);
 };
 const managedKeys=new Set<string>();
 for(const run of managed.data||[]){
  if(!queuedOrActive(run))continue;
  const key=run.key||run.conversation_key;
  if(key&&!managed.failed)managedKeys.add(key);
  addOwner({id:run.id,key,title:chats.get(key)?.title||run.title||'Agent conversation',owner:run.provider,host:run.host_id,
   status:managed.failed?'Live status unavailable':managedStatus(run),runId:run.id});
 }
 for(const session of external.data||[]){
  if(session.alive!==true||session.process_only||!session.session_id||managedKeys.has(session.chat_key)||(!managed.failed&&session.broker_run_id&&runs.has(session.broker_run_id)))continue;
  if(session.live_status!=='working'&&session.live_status!=='waiting')continue;
  const age=Date.now()/1000-(session.observed_at??0);
  const key=session.chat_key||(session.tool&&chats.has(session.tool+'-'+session.session_id)?session.tool+'-'+session.session_id:undefined);
  addOwner({id:session.id,key,title:chats.get(key)?.title||session.name||'Agent session',owner:session.tool,host:session.node,
   status:external.failed||age<0||age>150?'Status stale':session.live_status==='waiting'?'Waiting for input':'Running'});
 }

 const knownOwners=new Set([...managedKeys,...Array.from(projects.values()).flatMap(p=>Array.from(p.threads.values()).flatMap(t=>t.owners.map(row=>row.key)))]);
 for(const row of tasks.data?.observed_sessions||[]){
  if(!row.session_key||knownOwners.has(row.session_key))continue;
  const chat=chats.get(row.session_key),title=chat?.title||row.session_title||row.thread_label||'Agent conversation';
  const thread=ensure(row.project_id||assignments[row.session_key],row.thread_id||chat?.root_key||row.session_key,row.thread_label||title,row.host_id);
  thread.owners.push({id:row.session_key,key:row.session_key,title,host:row.host_id,owner:row.provider,status:row.status==='stale'||tasks.failed?'Status stale':'Turn started'});
 }
 const attention=decisions.data||[];
 const activeGroups:Project[]=[];
 const finishedGroups:Project[]=[];
 const priority=(thread:ThreadRow)=>thread.owners.some(row=>row.status==='Running')||thread.tasks.some(task=>status(task)==='Running')?0:thread.owners.length||thread.tasks.some(task=>task.status==='blocked')?1:2;
 for(const project of projects.values()){
  const ongoing=new Map<string,ThreadRow>(),done=new Map<string,ThreadRow>();
  for(const [key,thread] of [...project.threads].sort((a,b)=>priority(a[1])-priority(b[1]))){
   (!thread.owners.length&&(thread.tasks.length?thread.tasks.every(finished):thread.registry?.historical)?done:ongoing).set(key,thread);
  }
  if(ongoing.size)activeGroups.push({...project,threads:ongoing});
  if(done.size)finishedGroups.push({...project,threads:done});
 }
 const groupPriority=(project:Project)=>Math.min(...Array.from(project.threads.values(),priority));
 activeGroups.sort((a,b)=>groupPriority(a)-groupPriority(b));
 const render=(project:Project,showFinished=false)=>{
  const threads=Array.from(project.threads);
  const urgent=threads.filter(([,thread])=>priority(thread)<2).length;
  const visible=Math.max(urgent,6);
  const list=(rows:typeof threads)=>rows.map(([key,thread])=><Thread key={key} data={thread} status={status} open={open} location={location} showFinished={showFinished}/>);
  return <section className="cc-project" key={project.id}><h3>{project.name}</h3>{list(threads.slice(0,visible))}
   {threads.length>visible&&<details className="cc-done"><summary>More threads · {threads.length-visible}</summary>{list(threads.slice(visible))}</details>}
  </section>;
 };
 const cutoff=Math.max(8,activeGroups.filter(project=>groupPriority(project)<2).length);
 const remote=tasks.data?.coverage?.remote_sources||[];
 return <section className="cc-surface" aria-label={onClose?undefined:"Command center"} aria-labelledby={onClose?heading:undefined}>
  {onClose&&<header className="cc-head"><h1 id={heading}>Command center</h1>{onClose&&<button type="button" title="Close Command center" aria-label="Close Command center" onClick={onClose}><X size={18}/></button>}</header>}
  <div className="cc-body">
   {(attention.length>0||decisions.failed)&&<section className="cc-attention"><h2>Needs your input</h2>
    {decisions.failed&&<p role="status">{attention.length?'Last recorded requests. Current status unavailable.':'Request status unavailable.'}</p>}
    <ul className="cc-rows">{attention.map(item=>{
     const run=runs.get(item.run_id),key=item.key||run?.key||run?.conversation_key;
     const title=chats.get(key)?.title||run?.title||'Agent conversation';
     return <li key={item.run_id+':'+item.request_id}><Row title={title} detail={(item.kind==='approval'?'Permission requested':'Answer requested')+' · '+location(item.host_id||run?.host_id)}
      extra={decisionExcerpt(item.payload)} tone={decisions.failed?undefined:'urgent'} action={key?()=>open(key,title,item.run_id):undefined}/></li>;
    })}</ul>
   </section>}
   <section className="cc-work"><h2>Workspace work</h2>
    {tasks.failed?<p role="status">{tasks.data?`Task index unavailable. Showing the last successful read at ${new Date(tasks.at!).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}.`:'Task index unavailable.'}</p>:!tasks.data?<p role="status">Loading tasks…</p>:projects.size===0?<p>No provider tasks have been recorded yet.</p>:null}
    {(managed.failed||external.failed)&&<p role="status">{managed.failed&&external.failed?'Live status unavailable.':managed.failed?'Managed live status unavailable.':'External live status unavailable.'}</p>}
    {activeGroups.slice(0,cutoff).map(project=>render(project))}
    {activeGroups.length>cutoff&&<details className="cc-done"><summary>More projects · {activeGroups.length-cutoff}</summary>{activeGroups.slice(cutoff).map(project=>render(project))}</details>}
    {!!finishedGroups.length&&<details className="cc-done"><summary>Completed and historical · {finishedGroups.reduce((n,p)=>n+p.threads.size,0)}</summary>{finishedGroups.map(project=>render(project,true))}</details>}
   </section>
   {remote.map(host=><details key={host.host_id} className="cc-source cc-done"><summary>{location(host.host_id)} source coverage · {Object.values(host.sources).some(s=>s.state!=='current')?'Check freshness':'Current'}</summary><ul>
    {Object.entries(host.sources).map(([label,source])=><li key={label}><strong>{label}</strong> · {source.state.replace('-',' ')}{source.last_ok?` · Last read ${new Date(source.last_ok*1000).toLocaleString()}`:''}{source.error&&` · ${source.error}`}</li>)}
   </ul></details>)}
  </div>
  {tasks.data&&<footer className="cc-foot">{(tasks.data.tasks||[]).length} tasks · {(tasks.data.registered_threads||[]).length} registered threads</footer>}
 </section>;
}

export function CommandCenterButton({hideTrigger=false}:{hideTrigger?:boolean}){
 const [shown,setShown]=useState(()=>new URLSearchParams(window.location.search).get('view')==='command-center');
 const [size,setSize]=useState<{width:number;height:number}>();
 const dialog=useRef<HTMLDialogElement>(null);
 const trigger=useRef<HTMLButtonElement>(null);
 const drag=useRef<{x:number;y:number;width:number;height:number}|undefined>(undefined);
 const setBounds=(width:number,height:number)=>setSize({
  width:Math.min(window.innerWidth-24,Math.max(420,width)),
  height:Math.min(window.innerHeight-24,Math.max(280,height)),
 });
 const close=()=>setShown(false);
 useEffect(()=>{
  if(!shown)return;
  const node=dialog.current;
  node?.showModal();
  return()=>{node?.close();trigger.current?.focus();};
 },[shown]);
 return <>
  {!hideTrigger&&<button ref={trigger} aria-label="Command center" title="Command center" aria-haspopup="dialog" aria-expanded={shown} onClick={()=>setShown(true)}><Grid2X2 size={18}/></button>}
  {shown&&<dialog className="cc-dialog" aria-label="Command center" ref={dialog} style={size} onCancel={event=>{event.preventDefault();close();}} onClick={event=>{if(event.target===event.currentTarget)close();}}>
   <CommandCenter onClose={close}/>
   <button className="cc-resize" type="button" title="Resize Command center with arrow keys" aria-label="Resize Command center with arrow keys"
    onPointerDown={event=>{const box=dialog.current?.getBoundingClientRect();if(!box)return;event.currentTarget.setPointerCapture(event.pointerId);drag.current={x:event.clientX,y:event.clientY,width:box.width,height:box.height};}}
    onPointerMove={event=>{const start=drag.current;if(start)setBounds(start.width+2*(event.clientX-start.x),start.height+2*(event.clientY-start.y));}}
    onLostPointerCapture={()=>{drag.current=undefined;}}
    onKeyDown={event=>{
     const box=dialog.current?.getBoundingClientRect();
     const keys=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'];
     if(!box||!keys.includes(event.key))return;
     event.preventDefault();
     if(event.key==='Home'){setSize(undefined);return;}
     const step=event.shiftKey?64:20;
     setBounds(box.width+(event.key==='ArrowRight'?step:event.key==='ArrowLeft'?-step:0),box.height+(event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:0));
    }}><MoveDiagonal2 size={15}/></button>
  </dialog>}
 </>;
}
