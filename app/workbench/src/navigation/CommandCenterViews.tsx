import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowUpRight,Check,ChevronRight,Circle,CircleAlert,CircleDot,Folder,GitBranch,MessageSquare,UserRound,X,Clock3,MoreHorizontal,Plus,RotateCcw,Archive} from 'lucide-react';
import type {IndexedTask,RegisteredThread} from '../chat/taskIndex';

export type CenterView='board'|'canvas'|'tree'|'daily'|'calendar'|'ledger'|'harness';
export type OwnerRow={id:string;key?:string;title:string;owner?:string;host?:string;status:string;runId?:string};
export type ThreadRow={title:string;host?:string;tasks:IndexedTask[];owners:OwnerRow[];registry?:RegisteredThread;decisions?:CenterCard[]};
export type CenterProject={id:string;name:string;threads:Map<string,ThreadRow>};
export type CenterCard={id:string;title:string;status:string;stage:IndexedTask['status'];meta:string;context?:string;detail?:string;updatedAt?:number;taskId?:string;action?:()=>void;actionLabel?:string;kind?:'agent'|'chat'|'decision';check?:()=>void;drop?:()=>void;undo?:()=>void;busy?:boolean};

type Saved={view:CenterView;scope:string;scroll:Record<string,number>;shown:Record<string,number>;expanded:Record<string,boolean>;selected:Record<string,string>};
export type CenterSettings={
 state:Saved;setView:(view:CenterView)=>void;setScope:(value:string)=>void;
 reveal:(key:string,count:number)=>void;toggle:(key:string,value:boolean)=>void;select:(key:string,value:string)=>void;
 scrollRef:React.RefObject<HTMLDivElement|null>;recordScroll:()=>void;flush:()=>void;
};
const storageKey='library-command-center-layout-v1';
const defaults:Saved={view:'board',scope:'*',scroll:{},shown:{},expanded:{},selected:{}};

function readSaved(localKey:string,nativeKey:string,mapProject?:string):Saved{
 const win=window as any;
 let saved=win.__LIBRARY_BOOT__?.storage?.[nativeKey];
 try{saved||=JSON.parse(localStorage.getItem(localKey)||'null');}catch{}
 const current=saved&&['board','canvas','tree','daily','calendar','ledger','harness'].includes(saved.view)?{...defaults,...saved}:defaults;
 return mapProject?{...current,view:current.view==='tree'?'tree':'canvas',scope:mapProject}:current;
}
function keep<T>(items:Record<string,T>,key:string,value:T){
 const previous=Object.entries(items).filter(([name])=>name!==key).slice(-63);
 return Object.fromEntries([...previous,[key,value]]);
}
export function useCenterSettings(ready:boolean,mapProject?:string,initialView?:CenterView):CenterSettings{
 const localKey=mapProject?storageKey+':project:'+mapProject:initialView?storageKey+':link:'+initialView:storageKey;
 const nativeKey=mapProject?'commandCenterMap:'+mapProject:'commandCenterLayout';
 const [state,setState]=useState(()=>{const saved=readSaved(localKey,nativeKey,mapProject);return initialView?{...saved,view:initialView}:saved;});
 const scrollRef=useRef<HTMLDivElement>(null);
 const saved=useRef(state);
 const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const pendingRestore=useRef(false);
 useEffect(()=>{window.dispatchEvent(new CustomEvent('library-usage',{detail:{type:'view',surface:mapProject?'project-canvas':'command-center',control:state.view}}));},[state.view,mapProject]);
 const navigationKey=JSON.stringify([state.view,state.scope]);
 const flush=()=>{
  clearTimeout(timer.current);
  try{localStorage.setItem(localKey,JSON.stringify(saved.current));}catch{}
  const native=(window as any).libraryRpc;
  if(native)void native('storage',{values:{[nativeKey]:saved.current}}).catch(()=>{});
 };
 const update=(next:Saved)=>{
  saved.current=next;
  setState(next);
  flush();
 };
 const recordScroll=()=>{
  const node=scrollRef.current;
  if(!node||pendingRestore.current)return;
  saved.current={...saved.current,scroll:keep(saved.current.scroll,navigationKey,node.scrollTop)};
  clearTimeout(timer.current);
  timer.current=setTimeout(flush,130);
 };
 useLayoutEffect(()=>{
  const node=scrollRef.current;
  if(!node)return;
  const top=saved.current.scroll[navigationKey]||0;
  pendingRestore.current=!ready&&top>0;
  node.scrollTop=top;
 },[navigationKey,ready]);
 useEffect(()=>{
  const saveHidden=()=>{if(document.hidden)flush();};
  window.addEventListener('pagehide',flush);
  document.addEventListener('visibilitychange',saveHidden);
  return()=>{
   window.removeEventListener('pagehide',flush);
   document.removeEventListener('visibilitychange',saveHidden);
   flush();
  };
 },[]);
 return {state,scrollRef,recordScroll,flush,
  setView:view=>{if((!mapProject||view==='canvas'||view==='tree')&&saved.current.view!==view)update({...saved.current,view});},
  setScope:scope=>{if(!mapProject&&saved.current.scope!==scope)update({...saved.current,scope});},
  reveal:(key,count)=>update({...saved.current,shown:keep(saved.current.shown,key,count)}),
  toggle:(key,value)=>{if(saved.current.expanded[key]!==value)update({...saved.current,expanded:keep(saved.current.expanded,key,value)});},
  select:(key,value)=>{if(saved.current.selected[key]!==value)update({...saved.current,selected:keep(saved.current.selected,key,value)});},
 };
}

const states={
 board:'Board',canvas:'Canvas',tree:'Tree',daily:'Daily',calendar:'Calendar',ledger:'History',
} as const;
export function CenterControls({settings,projects,onCreate,pinned}:{settings:CenterSettings;projects:CenterProject[];onCreate?:()=>void;pinned?:boolean}){
 const {view,scope}=settings.state;
 return <div className="cc-controls">
  <div role="group" aria-label="Command center view" className="cc-view-picker">
   {Object.entries(states).filter(([id])=>!pinned||id==='canvas'||id==='tree').map(([id,label])=><button type="button" key={id} title={id==='canvas'?'Project graph':id==='board'?'Kanban board':undefined} aria-pressed={view===id} onClick={()=>settings.setView(id as CenterView)}>{label}</button>)}
  </div>
  <div className="cc-toolbar-actions">{!pinned&&view!=='harness'&&projects.length>0&&<label className="cc-scope"><span>Project</span>
   <select aria-label="Project scope" value={projects.some(p=>p.id===scope)?scope:'*'} onChange={event=>settings.setScope(event.target.value)}>
    <option value="*">All projects</option>
    {projects.map(project=><option key={project.id} value={project.id}>{project.name}</option>)}
   </select></label>}
   {onCreate&&<button type="button" className="cc-mini" title="New thread" aria-label="New thread" onClick={onCreate}><Plus size={16}/></button>}
  </div>
 </div>;
}

function Card({card,settings,detailKey}:{card:CenterCard;settings:CenterSettings;detailKey:string}){
 const {action,status,stage}=card;
 const Icon=card.kind==='chat'?MessageSquare:card.kind==='agent'&&status!=='Running'?UserRound:stage==='blocked'?CircleAlert:stage==='done'?Check:stage==='cancelled'?X:status==='Running'?CircleDot:Circle;
 const content=<><Icon className="cc-card-state" size={15} aria-hidden="true"/><span className="cc-card-copy">
  {card.context&&<span className="cc-card-context">{card.context}</span>}
  <strong>{card.title}</strong>
  {(card.meta||status)&&<small>{[card.meta,status].filter(Boolean).join(' · ')}</small>}
  {(card.kind==='agent'||card.kind==='decision')&&card.detail&&<small className="cc-card-detail">{card.detail}</small>}
 </span>{action&&<ArrowUpRight size={13} className="cc-card-open" aria-hidden="true"/>}</>;
 const tone=stage==='blocked'?'blocked':status==='Running'?'running':stage==='done'?'done':'neutral';
 const label=card.actionLabel||'Open chat';
 return <li className="cc-card" data-tone={tone} data-task-id={card.taskId}>
  {action?<button type="button" title={label} aria-label={`${label}: ${card.title} · ${[card.meta,status].filter(Boolean).join(' · ')}`} onClick={action}>{content}</button>:<div>{content}</div>}
  {(card.check||card.drop||card.undo)&&<span className="cc-task-actions">
   {card.check&&<button type="button" aria-label={'Complete '+card.title} title="Complete task" disabled={card.busy} onClick={card.check}><Check size={14}/></button>}
   {card.drop&&<button type="button" aria-label={'Drop '+card.title} title="Drop task" disabled={card.busy} onClick={card.drop}><Archive size={14}/></button>}
   {card.undo&&<button type="button" aria-label={'Undo '+card.title} title="Undo task change" disabled={card.busy} onClick={card.undo}><RotateCcw size={14}/></button>}
  </span>}
  {(!card.kind||card.kind==='chat')&&card.detail&&<details className="cc-card-evidence" open={settings.state.expanded[detailKey]||false}
   onToggle={event=>settings.toggle(detailKey,event.currentTarget.open)}>
   <summary>{stage==='blocked'?'Blocker details':'Task evidence'}</summary><p>{card.detail}</p>
  </details>}
 </li>;
}

function More({count,total,action}:{count:number;total:number;action:()=>void}){
 if(count>=total)return null;
 return <button type="button" className="cc-more" onClick={action}>Show {Math.min(total-count,8)} more</button>;
}
export function CardList({rows,limitKey,settings,initial=8}:{rows:CenterCard[];limitKey:string;settings:CenterSettings;initial?:number}){
 const count=settings.state.shown[limitKey]||initial;
 return <><ul className="cc-cards">{rows.slice(0,count).map(card=><Card key={card.id} card={card} settings={settings} detailKey={JSON.stringify([limitKey,card.id])}/>)}</ul>
  <More count={count} total={rows.length} action={()=>settings.reveal(limitKey,count+8)}/></>;
}

export type ThreadLane='doing'|'waiting'|'blocked';
export type ThreadChange='rename'|'move'|'merge'|'cancel'|'archive';
export type CanvasThread={id:string;updatedAt?:number;title:string;locality:string;cards:CenterCard[];note?:string;parentId?:string;section?:string;collapsed?:boolean;edit?:(mode:ThreadChange)=>void};
export type BoardThread=CanvasThread&{context?:string;lane:ThreadLane;state:string;live?:boolean;scheduled?:boolean;request?:CenterCard};

export function ThreadMenu({title,edit}:{title:string;edit?:CanvasThread['edit']}){
 if(!edit)return null;
 return <details className="cc-thread-menu">
  <summary title="Thread actions" aria-label={'Actions for '+title}><MoreHorizontal size={16}/></summary>
  <div>{(['rename','move','merge','archive','cancel'] as const).map(mode=><button key={mode} type="button" onClick={event=>{
   event.currentTarget.closest('details')?.removeAttribute('open');
   edit(mode);
  }}>{mode==='rename'?'Rename':mode==='move'?'Move':mode==='merge'?'Combine with…':mode==='cancel'?'Cancel thread':'Archive'}</button>)}</div>
 </details>;
}

const laneTitles:Record<ThreadLane,string>={doing:'Doing',waiting:'To do',blocked:'Stalled / blocked'};

export function CenterBoard({threads,settings}:{threads:BoardThread[];settings:CenterSettings}){
 const scopeKey=JSON.stringify(['board-threads',settings.state.scope]);
 return <div className="cc-board cc-thread-board" aria-label="Thread board">
  {Object.entries(laneTitles).map(([key,label])=>{
   const results=threads.filter(thread=>thread.lane===key);
   const laneKey=scopeKey+key;
   const count=settings.state.shown[laneKey]||8;
   return <section key={key} className="cc-lane" aria-label={label}>
    <h3>{label} <small>{results.length}</small></h3>
    {!results.length&&<p>{key==='doing'?'No verified or scheduled work.':key==='waiting'?'Nothing waiting on you.':'No stalled or blocked threads.'}</p>}
    <ul className="cc-thread-cards">{results.slice(0,count).map(thread=>{
     const stateKey=JSON.stringify([laneKey,thread.id]);
     const show=Boolean(settings.state.expanded[stateKey]);
     const Icon=thread.live?CircleDot:thread.scheduled?Clock3:key==='blocked'?CircleAlert:key==='waiting'?MessageSquare:GitBranch;
     const visibleCards=thread.request?[...thread.cards.filter(card=>card.id!==thread.request?.id)]:thread.cards;
     return <li key={thread.id} className="cc-board-thread" data-tone={thread.live?'running':key==='blocked'?'blocked':key==='waiting'?'waiting':'neutral'}>
      <div className="cc-board-thread-head">
       <button type="button" className="cc-thread-toggle" aria-expanded={show} disabled={!visibleCards.length&&!thread.note} onClick={()=>settings.toggle(stateKey,!show)}>
        <Icon size={15} className="cc-thread-state" aria-hidden="true"/>
        <span><strong>{thread.title}</strong><small>{[thread.collapsed&&`${thread.cards.length} requests`,thread.context,thread.state,thread.locality].filter(Boolean).join(' · ')}</small></span>
        {(visibleCards.length>0||thread.note)&&<ChevronRight size={13} aria-hidden="true"/>}
       </button>
       {thread.request?.action&&<button type="button" className="cc-mini" title="Open decision chat" aria-label={'Open decision chat for '+thread.title} onClick={thread.request.action}><ArrowUpRight size={14}/></button>}
       <ThreadMenu title={thread.title} edit={thread.edit}/>
      </div>
      {thread.request?.detail&&<p className="cc-decision-excerpt">{thread.request.detail}</p>}
      {show&&<div className="cc-board-thread-tasks">{thread.note&&<p>{thread.note}</p>}<CardList rows={visibleCards} limitKey={stateKey} settings={settings}/></div>}
     </li>;
    })}</ul>
    <More count={count} total={results.length} action={()=>settings.reveal(laneKey,count+8)}/>
   </section>;
  })}
 </div>;
}

export type CanvasProject={id:string;name:string;threads:CanvasThread[];parentId?:string|null;position?:number|null;updatedAt?:number};
export type ThreadEdit={mode:'create'|ThreadChange;projectId:string;thread?:CanvasThread;target?:string;destination?:string};
export type ThreadEditValues={title:string;projectId:string;parentId:string};
export function ThreadEditor({edit,projects,close,save,busy}:{edit:ThreadEdit;projects:CanvasProject[];close:()=>void;save:(values:ThreadEditValues)=>void;busy:boolean}){
 const [title,setTitle]=useState(edit.thread?.title||'');
 const [projectId,setProject]=useState(edit.destination||edit.projectId||projects[0]?.id||'');
 const [parentId,setParent]=useState(edit.target||(edit.mode==='merge'?'':edit.thread?.parentId)||'');
 const threads=projects.find(project=>project.id===projectId)?.threads||[];
 const ownTree=edit.projectId===projectId?edit.thread:undefined;
 const excluded=new Set<string>(ownTree?[ownTree.id]:[]);
 let changed=true;
 while(changed){
  changed=false;
  for(const thread of threads)if(thread.parentId&&excluded.has(thread.parentId)&&!excluded.has(thread.id)){excluded.add(thread.id);changed=true;}
 }
 const creating=edit.mode==='create';
 const moving=edit.mode==='move';
 const archiving=edit.mode==='archive', merging=edit.mode==='merge', cancelling=edit.mode==='cancel';
 const heading=creating?'New thread':moving?'Move thread':merging?'Combine threads':cancelling?'Cancel thread':archiving?'Archive thread':'Rename thread';
 const canSubmit=merging?Boolean(parentId&&threads.some(t=>t.id===parentId)&&!excluded.has(parentId)):archiving||cancelling||moving&&Boolean(projectId)||Boolean(title.trim()&&(creating?projectId:true));
 return <form className="cc-thread-editor" aria-label={heading} onSubmit={event=>{event.preventDefault();if(canSubmit&&!busy)save({title:title.trim(),projectId,parentId});}}>
  <h2>{heading}</h2>
  {(archiving||cancelling||merging)&&<p>{cancelling?'Discontinue open work in ':merging?'Combine the tasks and subthreads of ':''}<strong>{edit.thread?.title}</strong>{cancelling?'. Running sessions continue.':merging?' with the selected thread.':''}</p>}
  {(creating||edit.mode==='rename')&&<label>Thread name<input autoFocus maxLength={160} required value={title} onChange={event=>setTitle(event.target.value)}/></label>}
  {(creating||moving||merging)&&<>
   <label>Project<select aria-label="Project" autoFocus={moving} value={projectId} required onChange={event=>{setProject(event.target.value);setParent('');}}>
    {projects.map(project=><option key={project.id} value={project.id}>{project.name}</option>)}
   </select></label>
   <label>{merging?'Combine into':'Parent thread'}<select aria-label={merging?'Combine into':'Parent thread'} value={parentId} onChange={event=>setParent(event.target.value)}>
    <option value="">{merging?'Select a thread':'At project level'}</option>
    {threads.filter(thread=>!excluded.has(thread.id)).map(thread=><option key={thread.id} value={thread.id}>{thread.title}</option>)}
   </select></label>
  </>}
  <div className="cc-edit-actions"><button type="button" onClick={close} disabled={busy}>Cancel</button>
   <button type="submit" disabled={busy||!canSubmit}>{busy?'Saving…':creating?'Create':moving?'Move':merging?'Combine':cancelling?'Cancel thread':archiving?'Archive':'Save name'}</button></div>
 </form>;
}
