import {useState,type DragEvent,type FormEvent,type ReactNode} from 'react';
import {ChevronRight,Folder,GitBranch,ListChecks,Plus} from 'lucide-react';
import {CardList,ThreadMenu,type CanvasProject,type CanvasThread,type CenterSettings} from './CommandCenterViews';
import './project-thread-tree.css';

type ThreadIdentity={project_id:string;thread_id:string};
export type HierarchyCommand={action:'thread_create'|'thread_move'|'thread_merge_many'|'project_place';project_id:string;
 from_project_id?:string;thread_id?:string;parent_id?:string|null;before_thread_id?:string|null;
 before_project_id?:string|null;title?:string;sources?:ThreadIdentity[];target_thread_id?:string};
type Props={projects:CanvasProject[];settings:CenterSettings;save?:(command:HierarchyCommand,message:string)=>Promise<boolean>;
 scopeId?:string;canCreate?:boolean;canArrange?:boolean;busy?:boolean};
type Drag={kind:'project';project:string}|{kind:'thread';project:string;thread:string};
type Placement='before'|'inside'|'after';

function placement(event:DragEvent):Placement{
 const box=event.currentTarget.getBoundingClientRect();
 const fraction=(event.clientY-box.top)/box.height;
 return fraction<0.25?'before':fraction>0.75?'after':'inside';
}

const lowPriorityProject=(project:CanvasProject)=>project.id==='personal-ops'||/^(misc|ops)(\b|\s|[-/])/i.test(project.name.trim());
export function orderCanvasProjects(projects:CanvasProject[]):CanvasProject[]{
 const siblings=new Map<string,CanvasProject[]>();
 for(const project of projects){const parent=project.parentId&&projects.some(row=>row.id===project.parentId)?project.parentId:'',rows=siblings.get(parent)||[];rows.push(project);siblings.set(parent,rows);}
 const ordered:CanvasProject[]=[];const visit=(parent:string,path:Set<string>)=>{
  const rows=[...(siblings.get(parent)||[])].sort((a,b)=>{
   if(a.position!=null||b.position!=null)return (a.position??Infinity)-(b.position??Infinity);
   const priority=Number(lowPriorityProject(a))-Number(lowPriorityProject(b));
   if(priority)return priority;
   return (b.updatedAt||0)-(a.updatedAt||0)||a.name.localeCompare(b.name);
  });
  for(const row of rows){if(path.has(row.id))continue;ordered.push(row);visit(row.id,new Set(path).add(row.id));}
 };
 visit('',new Set());for(const project of projects)if(!ordered.some(row=>row.id===project.id))ordered.push(project);return ordered;
}

export function ProjectThreadTree({projects,settings,save,scopeId,canCreate,canArrange,busy}:Props){
 const key=JSON.stringify(['project-tree',scopeId||'*']);
 const byProject=new Map(projects.map(p=>[p.id,p]));
 const ordered=orderCanvasProjects(projects);
 const project=byProject.get(settings.state.selected[key])||(scopeId?byProject.get(scopeId):undefined)||ordered[0];
 const showNavigation=!scopeId||projects.length>1;
 const [drag,setDrag]=useState<Drag>();
 const [over,setOver]=useState<{id:string;zone:Placement}>();
 const [selecting,setSelecting]=useState(false);
 const [selected,setSelected]=useState<ThreadIdentity[]>([]);
 const [target,setTarget]=useState('');
 const [adding,setAdding]=useState<{project:string;parent:string|null}>();
 if(!project)return null;
 const byId=new Map(project.threads.map(t=>[t.id,t]));
 const children=new Map<string,CanvasThread[]>();
 for(const node of project.threads){
  const parent=node.parentId&&byId.has(node.parentId)?node.parentId:'';
  const list=children.get(parent)||[];list.push(node);children.set(parent,list);
 }
 const groups=new Map<string,CanvasProject[]>();
 for(const row of ordered){
  const parent=row.parentId&&byProject.has(row.parentId)?row.parentId:'';
  const list=groups.get(parent)||[];list.push(row);groups.set(parent,list);
 }
 const active=new Set<string>();
 for(const node of project.threads){
  if(!node.cards.some(c=>c.status==='Running'))continue;
  let next:CanvasThread|undefined=node;
  while(next&&!active.has(next.id)){active.add(next.id);next=byId.get(next.parentId||'');}
 }
 const endDrag=()=>{setDrag(undefined);setOver(undefined);};
 const beginDrag=(event:DragEvent,value:Drag)=>{
  event.dataTransfer.setData('text/x-library-hierarchy',JSON.stringify(value));event.dataTransfer.effectAllowed='move';setDrag(value);
 };
 const dragOver=(event:DragEvent,id:string,zone:Placement)=>{
  event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';
  if(over?.id!==id||over.zone!==zone)setOver({id,zone});
 };
 const drop=(event:DragEvent,command:HierarchyCommand,text:string)=>{
  event.preventDefault();event.stopPropagation();endDrag();void save?.(command,text);
 };
 const projectRows=(parent:string,path:Set<string>):ReactNode=>(groups.get(parent)||[]).filter(row=>!path.has(row.id)).map((row,index,siblings)=>{
  const id='project:'+row.id;
  const targetZone=(event:DragEvent)=>drag?.kind==='thread'||row.id===scopeId?'inside':placement(event);
  const eligible=drag&&drag.project!==row.id&&!path.has(drag.project);
  return <li key={row.id}>
   <button type="button" aria-pressed={row===project} draggable={!!canArrange&&!busy&&row.id!==scopeId} data-placement={over?.id===id?over.zone:undefined}
    onClick={()=>{settings.select(key,row.id);setAdding(undefined);}}
    onDragStart={event=>beginDrag(event,{kind:'project',project:row.id})} onDragEnd={endDrag}
    onDragOver={event=>{if(eligible)dragOver(event,id,targetZone(event));}}
    onDragLeave={event=>{if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setOver(undefined);}}
    onDrop={event=>{
     if(!eligible||!drag)return;
     const zone=targetZone(event);
     if(drag.kind==='thread'){
      drop(event,{action:'thread_move',thread_id:drag.thread,from_project_id:drag.project,project_id:row.id,parent_id:null},'Thread moved.');
      settings.select(key,row.id);
     }else{
      const anchor=zone==='before'?row.id:siblings.slice(index+1).find(item=>item.id!==drag.project)?.id||null;
      drop(event,{action:'project_place',project_id:drag.project,parent_id:zone==='inside'?row.id:parent||null,
       ...(zone==='inside'?{}:{before_project_id:anchor})},'Project moved.');
     }
    }}><Folder size={14}/><span>{row.name}</span></button>
   {groups.has(row.id)&&<ul>{projectRows(row.id,new Set(path).add(row.id))}</ul>}
  </li>;
 });
 const isSelected=(projectId:string,threadId:string)=>selected.some(row=>row.project_id===projectId&&row.thread_id===threadId);
 const inlineAdd=(projectId:string,parentId:string|null)=>adding?.project===projectId&&adding.parent===parentId&&
  <form className="cc-inline-thread" onSubmit={async(event:FormEvent<HTMLFormElement>)=>{
   event.preventDefault();
   const title=String(new FormData(event.currentTarget).get('title')).trim();
   if(title&&await save?.({action:'thread_create',title,project_id:projectId,parent_id:parentId},'Thread created.'))setAdding(undefined);
  }} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setAdding(undefined);}}}>
   <input name="title" autoFocus required maxLength={180} aria-label={parentId?'Subthread name':'Thread name'}/>
   <button type="submit" disabled={busy}>Add</button><button type="button" onClick={()=>setAdding(undefined)}>Cancel</button>
  </form>;
 const branch=(node:CanvasThread,ancestors:Set<string>,siblings:CanvasThread[],index:number):ReactNode=>{
  if(ancestors.has(node.id))return null;
  const branchKey=JSON.stringify(['branch',project.id,node.id]);
  const opened=!!settings.state.expanded[branchKey], nested=children.get(node.id)||[];
  const path=new Set(ancestors).add(node.id);
  const eligible=drag?.kind==='thread'&&drag.project===project.id&&node.edit&&!path.has(drag.thread);
  const id='thread:'+node.id;
  const contentsKey=branchKey+':contents';
  const contentsVisible=!nested.length||!!settings.state.expanded[contentsKey];
  const tasks=node.cards.filter(c=>!c.kind||c.kind==='decision').sort((a,b)=>Number(b.status==='Running')-Number(a.status==='Running'));
  const agents=node.cards.filter(c=>c.kind==='agent'||c.kind==='chat');
  return <li className="cc-branch" key={node.id} data-thread={node.id}>
   <div className="cc-branch-box" data-running={active.has(node.id)||undefined}>
    <div className="cc-branch-head" data-placement={over?.id===id?over.zone:undefined}
     draggable={!!node.edit&&!!canArrange&&!busy&&!selecting}
     onDragStart={event=>beginDrag(event,{kind:'thread',project:project.id,thread:node.id})} onDragEnd={endDrag}
     onDragOver={event=>{if(eligible)dragOver(event,id,placement(event));}}
     onDragLeave={event=>{if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setOver(undefined);}}
     onDrop={event=>{
      if(!eligible||drag?.kind!=='thread')return;
      const zone=placement(event);
      const anchor=zone==='before'?node.id:siblings.slice(index+1).find(item=>item.id!==drag.thread)?.id||null;
      drop(event,{action:'thread_move',thread_id:drag.thread,from_project_id:drag.project,project_id:project.id,
       parent_id:zone==='inside'?node.id:node.parentId||null,...(zone==='inside'?{}:{before_thread_id:anchor})},'Thread moved.');
      if(zone==='inside')settings.toggle(branchKey,true);
     }}>
     {selecting&&node.edit&&<input type="checkbox" checked={isSelected(project.id,node.id)} aria-label={'Select '+node.title}
      onChange={event=>{const checked=event.currentTarget.checked;setSelected(rows=>checked?[...rows,{thread_id:node.id,project_id:project.id}]:rows.filter(row=>row.project_id!==project.id||row.thread_id!==node.id));}}/>}
     <button className="cc-branch-label" type="button" aria-expanded={opened} onClick={()=>settings.toggle(branchKey,!opened)}>
      <ChevronRight size={13}/><span>{node.title}{node.collapsed&&<small> · {node.cards.length}</small>}</span>
      {active.has(node.id)&&<span className="cc-branch-live" role="img" aria-label="Agent running" title="Agent running"/>}
     </button>
     {canCreate&&node.edit&&!selecting&&<button type="button" className="cc-mini cc-add-subthread" title="Add subthread" aria-label={'Add subthread under '+node.title}
      onClick={()=>{settings.toggle(branchKey,true);setAdding({project:project.id,parent:node.id});}}><Plus size={14}/></button>}
     <ThreadMenu title={node.title} edit={selecting?undefined:node.edit}/>
    </div>
    {opened&&inlineAdd(project.id,node.id)}
    {opened&&nested.length>0&&node.cards.length>0&&<button type="button" className="cc-branch-contents" aria-expanded={contentsVisible} onClick={()=>settings.toggle(contentsKey,!contentsVisible)}><ChevronRight size={12}/>{[tasks.length?`${tasks.length} ${tasks.length===1?'task':'tasks'}`:'',agents.length?`${agents.length} ${agents.length===1?'session':'sessions'}`:''].filter(Boolean).join(' · ')}</button>}
    {opened&&contentsVisible&&(tasks.length>0||agents.length>0||!nested.length)&&<div className="cc-leaf">
     {tasks.length>0&&<CardList rows={tasks} limitKey={branchKey+'tasks'} settings={settings} initial={3}/>}
     {agents.length>0&&<div className="cc-leaf-agents">{tasks.length>0&&<h4>Agents and chats</h4>}<CardList rows={agents} limitKey={branchKey+'agents'} settings={settings} initial={4}/></div>}
     {!tasks.length&&!agents.length&&<p>{node.note||'No open tasks.'}</p>}
    </div>}
   </div>
   {opened&&nested.length>0&&<ul className="cc-twigs">{nested.map((child,i)=>branch(child,path,nested,i))}</ul>}
  </li>;
 };
 const roots=children.get('')||[];
 const destinations=selected.flatMap(row=>{
  const p=byProject.get(row.project_id), t=p?.threads.find(item=>item.id===row.thread_id);
  if(!t)return [];
  const seen=new Set([t.id]);
  let parent=t.parentId;
  while(parent&&!seen.has(parent)){
   if(isSelected(row.project_id,parent))return [];
   seen.add(parent);
   parent=p?.threads.find(item=>item.id===parent)?.parentId;
  }
  return [{project:row.project_id,thread:row.thread_id,title:t.title,name:p?.name,key:JSON.stringify([row.project_id,row.thread_id])}];
 });
 const destination=destinations.find(row=>row.key===target)||destinations[0];
 return <div className={'cc-forest'+(showNavigation?'':' cc-forest-pinned')} aria-label="Project thread map">
  {showNavigation&&<nav aria-label="Map projects"><ul>{projectRows('',new Set())}</ul></nav>}
  <section className="cc-forest-plot" aria-label={project.name+' threads'}>
   <header><GitBranch size={15}/><h3>{project.name}</h3>{canCreate&&<button type="button" className="cc-mini" title="New thread" aria-label="New thread" disabled={busy} onClick={()=>setAdding({project:project.id,parent:null})}><Plus size={15}/></button>}
    {canArrange&&<button type="button" className="cc-mini" title="Select threads" aria-label="Select threads" aria-pressed={selecting} onClick={()=>{setSelecting(!selecting);setSelected([]);setTarget('');}}><ListChecks size={15}/></button>}
   </header>
   {selecting&&selected.length>0&&<div className="cc-hierarchy-select"><span>{selected.length} selected</span>
    {selected.length>=2&&<>
     <select aria-label="Keep thread" value={destination?.key||''} onChange={event=>setTarget(event.currentTarget.value)}>
      {destinations.map(row=><option key={row.key} value={row.key}>{row.name} · {row.title}</option>)}
     </select>
     <button type="button" disabled={!destination||busy} onClick={async()=>{
      if(!destination)return;
      const sources=selected.filter(row=>row.project_id!==destination.project||row.thread_id!==destination.thread);
      if(await save?.({action:'thread_merge_many',project_id:destination.project,target_thread_id:destination.thread,sources},'Threads combined.')){
       settings.select(key,destination.project);setSelected([]);setTarget('');setSelecting(false);
      }
     }}>Combine</button>
    </>}
   </div>}
   {inlineAdd(project.id,null)}
   {roots.length?<ul className="cc-twigs">{roots.map((node,i)=>branch(node,new Set(),roots,i))}</ul>:<p>{groups.has(project.id)?'No direct threads.':'No active threads.'}</p>}
  </section>
 </div>;
}
