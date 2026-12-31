import {HarnessMap} from './HarnessMap';
import {CommandCenterHistory,historyRows,staleSessionRows,taskIsCurrent,taskIsTerminal,type HistoryRow} from './CommandCenterHistory';
import type {DailyPlan} from '../chat/taskIndex';
import {CommandCenterDaily,type DailyMutation} from './CommandCenterDaily';
import {CommandCenterCalendar} from './CommandCenterCalendar';
import {ProjectThreadTree,type HierarchyCommand} from './ProjectThreadTree';
import {CommandCanvas} from './CommandCanvas';
import {useEffect,useId,useRef,useState} from 'react';
import {Activity,ArrowUpRight,ChevronRight,Grid2X2,MoveDiagonal2,X} from 'lucide-react';
import {useWorkbench} from '../state/context';
import {useTaskIndex,useEvidenceRead,recordedTaskStatus,type IndexedTask as Task} from '../chat/taskIndex';
import {CenterControls,CenterBoard,ThreadEditor,useCenterSettings,type CanvasProject,type CanvasThread,type BoardThread,type ThreadEdit,type ThreadEditValues,type CenterCard,type CenterProject as Project,type ThreadRow,type OwnerRow} from './CommandCenterViews';
import {api} from '../api/client';
import './command-center.css';

type Decision={key?:string;run_id:string;request_id:string;kind:string;host_id?:string;payload?:any;actionable?:boolean};
type Mutation={action:string;session_key?:string;task_id?:string;thread_id?:string;project_id?:string;from_project_id?:string;target_thread_id?:string;parent_id?:string|null;title?:string};
type Notice={text:string;undo?:Mutation;error?:boolean};
type ManagedRun={id:string;key?:string;conversation_key?:string;title?:string;status:string;provider?:string;host_id?:string;stalled?:boolean;recovery_blocked?:boolean};
type OutsideSession={id:string;session_id?:string;chat_key?:string;name?:string;tool?:string;node?:string;alive?:boolean;process_only?:boolean;observed_at?:number;live_status?:string;broker_run_id?:string};

function arrayField<T>(key:string){
 return (reply:Record<string,T[]>)=>{
  if(!Array.isArray(reply?.[key]))throw Error('Evidence unavailable');
  return reply[key];
 };
}
const decisionRead=arrayField<Decision>('items');
const readDaily=(value:{daily_plan?:DailyPlan;daily_error?:string;management?:{daily?:boolean}})=>value;
const runRead=arrayField<ManagedRun>('runs');
const liveRead=arrayField<OutsideSession>('sessions');
const order={doing:0,blocked:1,todo:2,done:3,cancelled:4};
const finished=taskIsTerminal;
const ownerLabel=(provider?:string)=>provider==='codex'?'Codex':provider==='claude'?'Claude':provider||'Owner unknown';
const ownerOf=(task:Task)=>!task.owner&&!task.provider?'':task.owner&&task.owner!==task.provider?task.owner:ownerLabel(task.provider);
const managedStatus=(run:ManagedRun)=>run.recovery_blocked?'Recovery needed':run.stalled?'Stalled':/wait|await/.test(run.status)?'Waiting for input':run.status==='queued'?'Queued':run.status==='scheduled'?'Scheduled':run.status==='running'?'Running':'Status unknown';
const queuedOrActive=(run:ManagedRun)=>run.recovery_blocked||['running','queued','scheduled','starting','interrupting','waiting','waiting_for_input'].includes(run.status);

function decisionExcerpt(payload:any){
 const detail=payload?.params||payload;
 const candidates=[payload?.questions?.[0]?.question,detail?.questions?.[0]?.question,
  detail?.input?.questions?.[0]?.question,detail?.reason,detail?.description,detail?.question,
  detail?.prompt,detail?.command,detail?.input?.command,detail?.toolName];
 const excerpt=candidates.find(value=>typeof value==='string'&&value.trim());
 return typeof excerpt==='string'?excerpt.replace(/\s+/g,' ').trim().slice(0,300):undefined;
}

type CenterProps={onClose?:()=>void;mapProject?:string};
export function CommandCenter(props:CenterProps){
 return <CommandCenterSurface key={props.mapProject||'*'} {...props}/>;
}

function CommandCenterSurface({onClose,mapProject}:CenterProps){
 const heading=useId();
 const [coverageOpen,setCoverageOpen]=useState(false);
 const coverageToggle=useRef<HTMLButtonElement>(null);
 function closeCoverage(){setCoverageOpen(false);coverageToggle.current?.focus();}
 const wb=useWorkbench();
 const tasks=useTaskIndex(true);
 const decisions=useEvidenceRead('/api/attention',decisionRead);
 const managed=useEvidenceRead('/api/runs',runRead);
 const external=useEvidenceRead('/api/live',liveRead);
 const ready=[tasks,managed,external].every(read=>Boolean(read.data||read.failed));
 const settings=useCenterSettings(ready,mapProject);
 const [edit,setEdit]=useState<ThreadEdit>();
 const [notice,setNotice]=useState<Notice>();
 const [busy,setBusy]=useState(false);
 const mutationLock=useRef(false);
 const management=tasks.data?.management;
 const mutate=async(command:Mutation|HierarchyCommand|DailyMutation,message:string,undo?:Mutation)=>{
  if(mutationLock.current)return false;
  mutationLock.current=true;setBusy(true);setNotice(undefined);
  try{
   await api('/api/tasks',{...command,mutation_id:globalThis.crypto?.randomUUID?.()});
   window.dispatchEvent(new Event('library-task-changed'));
   if(command.action.startsWith('daily_'))await dailyRead.refresh();
   else await tasks.refresh();
   setNotice({text:message,undo});
   return true;
  }catch(error){
   setNotice({text:error instanceof Error?error.message:'Could not save change.',error:true});
   return false;
  }finally{mutationLock.current=false;setBusy(false);}
 };
 const startEdit=(next:ThreadEdit)=>{
  setNotice(undefined);setEdit(next);settings.scrollRef.current?.scrollTo({top:0});
 };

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
   if(!managed.failed&&run?.status==='completed')return 'Reply finished · Task open';
   if(task.live&&run)return managed.failed||!queuedOrActive(run)?'Last reported in progress':managedStatus(run);
  }
  return recordedTaskStatus(task,tasks.failed);
 };
 const open=(key:string,title:string,runId?:string)=>{
  settings.flush();
  wb.open({kind:'chat',key,title:chats.get(key)?.title||title,runId},'background');

 };
 const projects=new Map<string,Project>();
 const ensure=(projectId:string|undefined,threadId:string,title:string,host?:string,projectLabel?:string)=>{
  const id=(projectId&&tasks.data?.project_aliases?.[projectId])||projectId||'';
  const project=projects.get(id)||{id,name:projectLabel||projectNames.get(id)||(id?id:'Unassigned'),threads:new Map()};
  projects.set(id,project);
  const thread=project.threads.get(threadId)||{title,host,tasks:[],owners:[]};
  project.threads.set(threadId,thread);
  return thread;
 };
 const bySession=new Map<string,{thread:ThreadRow;task:Task}[]>();
 const registered=tasks.data?.registered_threads||[];
 const curated=tasks.data?.active_threads||[];
 const activeRegistry=management?.curated?curated:registered;
 for(const entry of registered){
  ensure(entry.project_id,entry.id,entry.title,entry.host_id).registry=entry;
 }
 for(const entry of activeRegistry){
  const thread=ensure(entry.project_id,entry.id,entry.title,entry.host_id);
  thread.title=entry.title;
  thread.registry=entry;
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
  const matches=Array.from(projects.values()).flatMap(project=>Array.from(project.threads.values())).filter(thread=>key&&(thread.registry?.session_key===key||thread.registry?.session_keys?.includes(key)));
  const mapped=threadLinks.size===1?[...threadLinks][0]:matches.length===1?matches[0]:undefined;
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
  if(!row.session_key||knownOwners.has(row.session_key)||row.status==='stale')continue;
  const chat=chats.get(row.session_key),title=chat?.title||row.session_title||row.thread_label||'Agent conversation';
  const thread=ensure(row.project_id||assignments[row.session_key],row.thread_id||chat?.root_key||row.session_key,row.thread_label||title,row.host_id);
  thread.owners.push({id:row.session_key,key:row.session_key,title,host:row.host_id,owner:row.provider,status:tasks.failed?'Status unknown':'Turn started'});
 }
 const attention=decisions.failed?[]:(decisions.data||[]).filter(item=>item.actionable!==false);
 for(const item of attention){
  const run=runs.get(item.run_id),key=item.key||run?.key||run?.conversation_key;
  const chat=chats.get(key);
  const title=chat?.title||run?.title||'Agent conversation';
  const root=chat?.root_key||key;
  const linked=new Set((bySession.get(key)||[]).map(link=>link.thread));
  const exact=Array.from(projects.values()).flatMap(project=>Array.from(project.threads.values())).filter(thread=>key&&(thread.registry?.session_key===key||thread.registry?.session_keys?.includes(key)));
  const thread=linked.size===1?[...linked][0]:exact.length===1?exact[0]:ensure(assignments[key]||assignments[root],root||item.run_id,title,item.host_id||run?.host_id);
  const decision:CenterCard={id:item.run_id+':'+item.request_id,kind:'decision',title:item.kind==='approval'?'Permission requested':'Answer requested',
   stage:'todo',status:'Awaiting you',meta:'',detail:decisionExcerpt(item.payload),
   action:key?()=>open(key,title,item.run_id):undefined,actionLabel:'Open decision chat'};
  (thread.decisions??=[]).push(decision);
 }
 const managedProjects=management?.curated?(tasks.data?.managed_projects||[]):(tasks.data?.managed_projects||[...projectNames].map(([id,name])=>({id,name})));
 const labelProjects=new Map([...projects.values()].map(project=>[project.id,project]));
 for(const project of managedProjects){
  const grouped=labelProjects.get(project.id);
  if(grouped)grouped.name=project.name;
  else labelProjects.set(project.id,{...project,threads:new Map()});
 }
 if(management?.curated)for(const id of labelProjects.keys()){
  if(!managedProjects.some(project=>project.id===id))labelProjects.delete(id);
 }
 const priorityProject=(project:Project)=>project.id!=='personal-ops'&&!/^(misc|ops)(\b|\s|[-/])/i.test(project.name.trim());
 const projectList=Array.from(labelProjects.values()).sort((a,b)=>Number(!a.id)-Number(!b.id)||Number(priorityProject(b))-Number(priorityProject(a))||a.name.localeCompare(b.name));
 const alias=mapProject?(tasks.data?.project_aliases?.[mapProject]||mapProject):undefined;
 const mappedProject=mapProject?managedProjects.find(project=>project.id===alias||('aliases' in project&&Array.isArray(project.aliases)&&project.aliases.includes(mapProject))):undefined;
 const scope=mapProject?(mappedProject?.id||alias):projectList.some(project=>project.id===settings.state.scope)?settings.state.scope:'*';
 const parentIds=new Map<string,string>();
 for(const [id,parent] of Object.entries(tasks.data?.project_parents||{}))parentIds.set(id,parent);
 for(const project of tasks.data?.managed_projects||[]){
  if(project.parent_id!==undefined){
   if(project.parent_id)parentIds.set(project.id,project.parent_id);
   else parentIds.delete(project.id);
  }
 }
 const inScope=(id?:string)=>{
  if(scope==='*')return true;
  const seen=new Set<string>();
  for(let current:string|undefined=id;current&&!seen.has(current);current=parentIds.get(current)){
   if(current===scope)return true;
   seen.add(current);
  }
  return false;
 };
 const scoped=projectList.filter(project=>inScope(project.id));
 const taskCard=(task:Task,thread:ThreadRow,context?:string):CenterCard=>{
  const key=task.session_key||(task.session_keys?.length===1?task.session_keys[0]:undefined);
  const chat=chats.get(key);
  const sourceKey=task.source_session_key;
  const label=key?ownerOf(task):'';
  const assigned=task.owner&&!['codex','claude'].includes(task.owner.toLowerCase())?task.owner:chat?.agent_label;
  const conversation=chat?.title&&chat.title!==task.title?chat.title:undefined;
  const owner=assigned||conversation||label||(chat?'Unassigned':'');
  const host=task.host_id||thread.host;
  return {id:'task:'+task.id,taskId:task.id,title:task.title,stage:task.status,status:status(task),updatedAt:Date.parse(task.updated_at||''),context:context===owner?undefined:context,
   meta:[owner,host?location(host):null].filter(Boolean).join(' · '),
   detail:[task.dependency,task.evidence].filter(Boolean).join(' · '),
   action:key?()=>open(key,thread.title):sourceKey?()=>open(sourceKey,chats.get(sourceKey)?.title||'Request conversation'):undefined,
   actionLabel:!key&&sourceKey?'Open request chat':undefined,
   busy,check:management?.tasks&&!finished(task)?()=>void mutate({action:'complete',task_id:task.id},'Task completed.',{action:'undo',task_id:task.id}):undefined,
   drop:management?.tasks&&!finished(task)?()=>void mutate({action:'drop',task_id:task.id},'Task dropped.',{action:'undo',task_id:task.id}):undefined,
   undo:management?.tasks&&task.triage?()=>void mutate({action:'undo',task_id:task.id},'Task restored.'):undefined};
 };
 const agentCard=(row:OwnerRow,context?:string):CenterCard=>({
  id:'agent:'+row.id,title:row.title,stage:'doing',status:row.status,kind:'agent',context,
  meta:[chats.get(row.key)?.agent_label||ownerLabel(row.owner),location(row.host)].join(' · '),detail:'No current task recorded',
  action:row.key?()=>open(row.key,row.title,row.runId):undefined,
 });
 const curatedPairs=new Set(curated.map(thread=>JSON.stringify([thread.project_id||'',thread.id])));
 const canvasScope=(project:Project)=>!management?.curated||managedProjects.some(row=>row.id===project.id);
 const projectActivity=new Map<string,number>();
 for(const [key,chat] of chats){
  const raw=assignments[key];
  if(!raw)continue;
  const id=tasks.data?.project_aliases?.[raw]||raw;
  const at=Date.parse(chat.ts_last||'')||0;
  projectActivity.set(id,Math.max(projectActivity.get(id)||0,at));
 }
 const allCanvasProjects=scoped.filter(canvasScope).map(project=>{
  const projectThreads=Array.from(project.threads);
  const threadIsCurrent=(thread:ThreadRow)=>{
   const currentTasks=thread.tasks.filter(task=>taskIsCurrent(task));
   const currentOwners=thread.owners.some(owner=>['Running','Queued','Scheduled','Waiting for input','Stalled'].includes(owner.status));
   const keys=new Set([thread.registry?.session_key,...thread.registry?.session_keys||[],...thread.tasks.flatMap(task=>[task.session_key,...task.session_keys||[],task.source_session_key])].filter(Boolean) as string[]);
   const chatRecent=Array.from(keys).some(key=>{const at=Date.parse(chats.get(key)?.ts_last||'');return Number.isFinite(at)&&at>Date.now()-3*24*60*60*1000;});
   const registryAt=Date.parse(thread.registry?.touched_at||'');
   const recentRegistry=Number.isFinite(registryAt)&&registryAt>Date.now()-3*24*60*60*1000;
   return currentTasks.length>0||currentOwners||Boolean(thread.decisions?.length)||chatRecent||recentRegistry||thread.registry?.activity==='scheduled';
  };
  const currentIds=new Set(projectThreads.filter(([,thread])=>threadIsCurrent(thread)).map(([id])=>id));
  const ancestors=new Set<string>();
  for(const id of currentIds){let parent=project.threads.get(id)?.registry?.parent_id;const seen=new Set<string>([id]);while(parent&&!seen.has(parent)){seen.add(parent);ancestors.add(parent);parent=project.threads.get(parent)?.registry?.parent_id;}}
  const threads:Array<CanvasThread&{source:ThreadRow}>=projectThreads.flatMap(([id,thread])=>{
   if(thread.registry?.archived||thread.registry?.effective_archived)return [];
   const preserveAncestor=ancestors.has(id)&&!currentIds.has(id);
   if(management?.curated&&!curatedPairs.has(JSON.stringify([project.id,id]))&&!thread.decisions?.length&&!thread.owners.some(owner=>owner.status==='Running'||owner.status==='Waiting for input'||owner.status==='Stalled'))return [];
   if(!management?.curated&&thread.registry?.historical&&!thread.owners.length&&!thread.decisions?.length&&!preserveAncestor)return [];
   const currentTasks=thread.tasks.filter(task=>taskIsCurrent(task));
   const keysForActivity=new Set([thread.registry?.session_key,...thread.registry?.session_keys||[],...thread.tasks.flatMap(task=>[task.session_key,...task.session_keys||[],task.source_session_key])].filter(Boolean) as string[]);
   const chatAt=Array.from(keysForActivity).reduce((at,key)=>Math.max(at,Date.parse(chats.get(key)?.ts_last||'')||0),0);
   const chatRecent=chatAt>Date.now()-3*24*60*60*1000;
   const registryAt=Date.parse(thread.registry?.touched_at||'');
   const recentRegistry=Number.isFinite(registryAt)&&registryAt>Date.now()-3*24*60*60*1000;
   const currentOwners=thread.owners.filter(owner=>['Running','Queued','Scheduled','Waiting for input','Stalled'].includes(owner.status));
   if(!currentTasks.length&&!currentOwners.length&&!thread.decisions?.length&&!chatRecent&&!recentRegistry&&thread.registry?.activity!=='scheduled'&&!preserveAncestor)return [];
   const keys=new Set([thread.registry?.session_key,...thread.registry?.session_keys||[]].filter(Boolean));
   for(const task of thread.tasks)for(const key of [task.source_session_key,task.session_key,...task.session_keys||[]])if(key)keys.delete(key);
   for(const owner of thread.owners)if(owner.key)keys.delete(owner.key);
   const linked=Array.from(keys,(key,index):CenterCard=>({
    id:'chat:'+key,title:chats.get(key)?.title||(keys.size===1?thread.title:`Conversation ${index+1}`),kind:'chat',
    stage:'todo',status:'Linked conversation',meta:'',action:()=>open(key,thread.title),
   }));
   const node:CanvasThread&{source:ThreadRow}={id,title:thread.title,source:thread,parentId:thread.registry?.parent_id||undefined,section:thread.registry?.section,collapsed:thread.registry?.collapsed,
    updatedAt:currentOwners.reduce((at,owner)=>Math.max(at,Date.parse(chats.get(owner.key)?.ts_last||'')||0),Math.max(registryAt||0,chatAt)),
    locality:thread.host?location(thread.host):'',note:preserveAncestor?undefined:thread.registry?.next_action,
    cards:preserveAncestor?[]:[...thread.decisions||[],...currentOwners.map(row=>agentCard(row)),...currentTasks.map(task=>taskCard(task,thread)),...linked]};
   if(management?.threads&&thread.registry)node.edit=mode=>startEdit({mode,projectId:project.id,thread:node});
   return [node];
  });
  const registry=tasks.data?.managed_projects?.find(row=>row.id===project.id);
  const updatedAt=Math.max(projectActivity.get(project.id)||0,Date.parse(registry?.updated_at||'')||0);
  return {id:project.id,name:project.name,threads,parentId:parentIds.get(project.id),position:registry?.position,updatedAt};
 });
 const canvasProjects=allCanvasProjects.filter(project=>project.threads.length||project.id===scope||managedProjects.some(row=>row.id===project.id));
 const canvasNodes=new Map(canvasProjects.flatMap(project=>project.threads.map(thread=>[JSON.stringify([project.id,thread.id]),thread] as const)));
 const boardThreads:BoardThread[]=scoped.flatMap(project=>Array.from(project.threads).flatMap(([id,thread])=>{
  if(thread.registry?.archived||thread.registry?.historical)return [];
  if(management?.curated&&!curatedPairs.has(JSON.stringify([project.id,id]))&&!thread.decisions?.length&&!thread.owners.some(owner=>owner.status==='Running'||owner.status==='Waiting for input'||owner.status==='Stalled'))return [];
  const currentTasks=thread.tasks.filter(task=>taskIsCurrent(task));
  const currentOwners=thread.owners.filter(owner=>['Running','Queued','Scheduled','Waiting for input','Stalled','Recovery needed'].includes(owner.status));
  const states=currentTasks.map(status).concat(currentOwners.map(owner=>owner.status));
  const live=states.includes('Running');
  const explicitlyScheduled=!tasks.failed&&(currentTasks.some(task=>task.activity==='scheduled')||thread.registry?.activity==='scheduled');
  const scheduled=states.includes('Queued')||states.includes('Scheduled')||explicitlyScheduled;
  const fresh=!tasks.failed;
  const waiting=Boolean(thread.decisions?.length||states.includes('Waiting for input')&&currentOwners.some(owner=>owner.status==='Waiting for input'&&owner.runId)||fresh&&(thread.registry?.activity==='awaiting_user'&&Date.parse(thread.registry?.touched_at||'')>Date.now()-3*24*60*60*1000||currentTasks.some(task=>task.activity==='awaiting_user')));
  const stalled=states.includes('Stalled')||fresh&&(thread.registry?.activity==='stalled'&&Date.parse(thread.registry?.touched_at||'')>Date.now()-3*24*60*60*1000||currentTasks.some(task=>task.activity==='stalled'));
  const blocked=currentTasks.some(task=>task.status==='blocked')||states.includes('Recovery needed');
  const lane=waiting?'waiting':stalled||blocked?'blocked':live||scheduled?'doing':undefined;
  if(!lane)return [];
  const state=waiting?'Awaiting you':stalled?'Stalled':blocked?'Blocked':live?'Running':states.includes('Scheduled')||explicitlyScheduled?'Scheduled':'Queued';
  const waitingTask=currentTasks.find(task=>task.activity==='awaiting_user');
  const request=thread.decisions?.[0]||(waitingTask?taskCard(waitingTask,thread):undefined);
  const curatedNode=canvasNodes.get(JSON.stringify([project.id,id]));
  const result:BoardThread={id:JSON.stringify([project.id,id]),title:thread.title,locality:thread.host?location(thread.host):'',context:project.id&&project.id!==scope?project.name:undefined,
   cards:curatedNode?.cards||[...thread.decisions||[],...currentOwners.map(row=>agentCard(row)),...currentTasks.map(task=>taskCard(task,thread))],
   state,lane,collapsed:thread.registry?.collapsed,live:lane==='doing'&&live,scheduled:lane==='doing'&&scheduled&&!live,request,note:thread.registry?.next_action,edit:curatedNode?.edit};
  return [result];
 }));
 const editProjects:CanvasProject[]=managedProjects.map(project=>({
  ...project,threads:activeRegistry.filter(thread=>thread.project_id===project.id&&!thread.archived).map(thread=>({
   id:thread.id,title:thread.title,parentId:thread.parent_id||undefined,locality:'',cards:[],
  })),
 }));
 const submitThread=async(values:ThreadEditValues)=>{
  if(!edit)return;
  const {mode,thread,projectId}=edit;
  const target={thread_id:thread?.id,from_project_id:projectId};
  const parent_id=values.parentId||null;
  const command=mode==='create'?{action:'thread_create',title:values.title,project_id:values.projectId,parent_id}:
   mode==='rename'?{action:'thread_rename',...target,title:values.title,project_id:projectId}:
   mode==='move'?{action:'thread_move',...target,project_id:values.projectId,parent_id}:
   mode==='merge'?{action:'thread_merge',...target,project_id:values.projectId,target_thread_id:values.parentId}:
   {action:mode==='cancel'?'thread_cancel':'thread_archive',...target,project_id:projectId};
  const undo=mode==='archive'?{action:'thread_restore',...target,project_id:projectId}:undefined;
  if(await mutate(command,mode==='create'?'Thread created.':mode==='rename'?'Thread renamed.':mode==='move'?'Thread moved.':mode==='merge'?'Threads combined.':mode==='cancel'?'Thread cancelled.':'Thread archived.',undo)){
   setEdit(undefined);
   if(mode==='create'){settings.setScope(values.projectId);settings.setView('canvas');}
  }
 };
 const history=tasks.data&&settings.state.view==='ledger'?historyRows(tasks.data,projectNames,inScope):[];
 const stale=tasks.data&&settings.state.view==='ledger'?staleSessionRows(tasks.data,projectNames,inScope):[];
 const closeStale=async()=>{
  for(const row of stale)if(!await mutate({action:'close_stale',session_key:row.key},'Stale tasks closed.'))return;
 };
 const revive=(row:HistoryRow)=>{
  if(row.task)void mutate({action:'reopen',task_id:row.task.id},'Task reopened.');
  if(row.entry)void mutate({action:'thread_revive',thread_id:row.entry.id,project_id:row.entry.project_id,from_project_id:row.entry.project_id},'Thread reopened.');
 };
 const canCreate=Boolean(management?.threads&&editProjects.length&&(!mapProject||editProjects.some(project=>project.id===scope)));
 const dailyActive=settings.state.view==='daily';
 const dailyRead=useEvidenceRead(dailyActive?'/api/tasks?daily=1':undefined,readDaily);
 const dailyProjects:{id:string;name:string;breadcrumb:string;depth:number}[]=[];
 const dailySessions:{key:string;title:string;project_id:string}[]=[];
 if(dailyActive){
  const available=new Set(scoped.filter(project=>project.id).map(project=>project.id));
  const groups=new Map<string,Project[]>();
  for(const project of scoped){
   if(!project.id)continue;
   const candidate=parentIds.get(project.id);
   const parent=candidate&&available.has(candidate)?candidate:'';
   groups.set(parent,[...groups.get(parent)||[],project]);
  }
  const visited=new Set<string>();
  const collect=(project:Project,depth:number)=>{
   if(visited.has(project.id))return;
   visited.add(project.id);
   const labels=[];
   const parents=new Set<string>();
   for(let id:string|undefined=project.id;id&&!parents.has(id);id=parentIds.get(id)){
    parents.add(id);
    const name=labelProjects.get(id)?.name;
    if(name)labels.unshift(name);
   }
   dailyProjects.push({id:project.id,name:project.name,breadcrumb:labels.join(' › '),depth});
   for(const child of groups.get(project.id)||[])collect(child,depth+1);
  };
  for(const root of groups.get('')||[])collect(root,0);
  for(const project of scoped)if(project.id)collect(project,0);
  for(const [key,chat] of chats){
   const assigned=assignments[key];
   const id=tasks.data?.project_aliases?.[assigned]||assigned;
   if(available.has(id)&&chat.title)dailySessions.push({key,title:chat.title,project_id:id});
  }
 }
 const remote=tasks.data?.coverage?.remote_sources||[];
 const calendarActive=settings.state.view==='calendar';
 return <section className="cc-surface" aria-label={mapProject?"Project canvas":onClose?undefined:"Command center"} aria-labelledby={onClose&&!mapProject?heading:undefined}>
  {onClose&&!mapProject&&<header className="cc-head"><h1 id={heading}>Command center</h1>{onClose&&<button type="button" title="Close Command center" aria-label="Close Command center" onClick={onClose}><X size={18}/></button>}</header>}
  <CenterControls settings={settings} projects={projectList} pinned={Boolean(mapProject)} onCreate={canCreate&&(settings.state.view==='board'||settings.state.view==='ledger')?()=>startEdit({mode:'create',projectId:scope==='*'?'':scope}):undefined}/>
  {!mapProject&&attention.length>0&&<div className="cc-action-note" role="status">
   {attention.map(item=>{
    const run=runs.get(item.run_id),key=item.key||run?.key||run?.conversation_key;
    const title=chats.get(key)?.title||run?.title||'Agent conversation';
    return <button key={item.run_id+':'+item.request_id} disabled={!key} onClick={()=>{if(key){open(key,title,item.run_id);onClose?.()}}}>
     {item.kind==='approval'?'Permission needed':'Question'} · {title}
    </button>
   })}
  </div>}
  {settings.state.view==='harness'?<HarnessMap/>:<>
  <div className="cc-body" ref={settings.scrollRef} onScroll={settings.recordScroll}>
   {notice&&<div className="cc-action-note" role={notice.error?'alert':'status'}>{notice.text}{notice.undo&&<button type="button" disabled={busy} onClick={()=>void mutate(notice.undo!,'Change undone.')}>Undo</button>}</div>}
   {edit&&<ThreadEditor key={edit.mode+':'+edit.thread?.id} edit={edit} projects={editProjects} busy={busy} close={()=>setEdit(undefined)} save={values=>void submitThread(values)}/>}
   <section className="cc-work" aria-label="Workspace work">
    {!dailyActive&&!calendarActive&&<>{tasks.failed?<p role="status">{tasks.data?`Task index unavailable. Showing the last successful read at ${new Date(tasks.at!).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}.`:'Task index unavailable.'}</p>:!tasks.data?<p role="status">Loading tasks…</p>:projects.size===0?<p>No tasks or active sessions recorded.</p>:null}
    {(managed.failed||external.failed)&&<p role="status">{managed.failed&&external.failed?'Live status unavailable.':managed.failed?'Managed live status unavailable.':'External live status unavailable.'}</p>}
    {decisions.failed&&<p role="status">Current decision requests unavailable.</p>}
    </>}
    {dailyActive&&<CommandCenterDaily plan={dailyRead.data?.daily_plan} error={dailyRead.failed?'Could not refresh the daily checklist.':dailyRead.data?.daily_error}
     available={Boolean(dailyRead.data?.management?.daily)||!dailyRead.data} projects={dailyProjects} scope={scope}
     threads={registered} sessions={dailySessions} busy={busy} save={mutate} openSession={open}
     openLink={(kind,value)=>{
      settings.flush();
      if(kind==='file')wb.open({kind:'file',path:value,host_id:'mac',title:value.split('/').at(-1)||value},'background');
      else if(/^https?:\/\//i.test(value))wb.open({kind:'url',url:value,title:value},'background');
      else if(/^message:\/\/%3C[\w.+%-]+%40[\w.-]+%3E$/i.test(value))wb.open({kind:'url',url:value,title:'Apple Mail invitation'},'system');
     }}/>}
    {settings.state.view==='board'&&<CenterBoard threads={boardThreads} settings={settings}/>}
    {settings.state.view==='canvas'&&(tasks.data||tasks.failed)&&(canvasProjects.length?<CommandCanvas key={scope} projects={canvasProjects} settings={settings} scopeId={scope==='*'?undefined:scope}
     onCreate={canCreate?(projectId,target)=>startEdit({mode:'create',projectId,target}):undefined}
     arrange={management?.hierarchy&&!busy?mutate:undefined}/>:ready&&<p>No active threads in this project.</p>)}
    {settings.state.view==='tree'&&(canvasProjects.length?<ProjectThreadTree projects={canvasProjects} settings={settings} save={mutate} canCreate={canCreate} canArrange={Boolean(management?.hierarchy)} busy={busy} scopeId={scope==='*'?undefined:scope}/>:<p>No active threads in this project.</p>)}
    {settings.state.view==='calendar'&&<CommandCenterCalendar/>}
    {settings.state.view==='ledger'&&tasks.data&&<CommandCenterHistory rows={history} stale={stale} open={open} busy={busy} revive={management?.tasks&&management?.threads?revive:undefined} closeStale={management?.tasks?()=>void closeStale():undefined}/>}

   </section>
  </div>
  {(remote.length>0||tasks.data&&!mapProject&&settings.state.view==='board')&&<footer className={'cc-foot cc-source-foot'+(mapProject||settings.state.view!=='board'?' cc-corner':'')}>
   {!mapProject&&settings.state.view==='board'&&<span>{boardThreads.length} threads on the board</span>}
   {remote.length>0&&<button ref={coverageToggle} type="button" title="Source coverage" aria-label="Source coverage" aria-expanded={coverageOpen} onClick={()=>setCoverageOpen(value=>!value)}><Activity size={15}/></button>}
  </footer>}
  {coverageOpen&&<aside className="cc-coverage" aria-label="Source coverage" onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeCoverage();}}}>
   <header><strong>Source coverage</strong><button type="button" autoFocus aria-label="Close source coverage" onClick={closeCoverage}><X size={15}/></button></header>
   {remote.map(host=><section key={host.host_id}><h3>{location(host.host_id)}</h3><dl>{Object.entries(host.sources).map(([label,source])=><div key={label}><dt>{label}</dt><dd>{source.state.replace('-',' ')}{source.last_ok&&<small>Last read {new Date(source.last_ok*1000).toLocaleString()}</small>}{source.error&&<small>{source.error}</small>}</dd></div>)}</dl></section>)}
  </aside>}
  </>}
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
