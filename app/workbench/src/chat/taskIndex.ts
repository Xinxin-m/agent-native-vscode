import {useEffect,useRef,useState} from 'react';
import {api,query} from '../api/client';

export type IndexedTask={
 id:string;title:string;status:'todo'|'doing'|'done'|'blocked'|'cancelled';session_key?:string;session_keys?:string[];source_session_key?:string;updated_at?:string;
 thread_id?:string;thread_label?:string;project_id?:string;project_label?:string;host_id?:string;provider?:string;owner?:string;run_id?:string;
 triage?:'completed'|'dropped';triaged_at?:string;closed_at?:string;activity?:'awaiting_user'|'stalled'|'scheduled';live?:boolean;availability?:'live'|'recorded'|'unknown'|'offline'|'stale';evidence?:string;dependency?:string;session_stale?:boolean;
};
export type StaleSession={session_key:string;session_title?:string;project_id?:string;project_label?:string;idle_since:string;task_ids:string[]};
export type RegisteredThread={id:string;title:string;project_id?:string;status?:string;host_id?:string;session_key?:string;session_keys?:string[];historical?:boolean;cancelled?:boolean;effective_archived?:boolean;closed_at?:string;touched_at?:string;next_action?:string;parent_id?:string|null;section?:string;archived?:boolean;collapsed?:boolean;activity?:'awaiting_user'|'stalled'|'scheduled'};
export type RemoteSource={state:'current'|'catching-up'|'stale'|'unavailable';last_ok?:number;error?:string;pending_bytes?:number};
type Coverage={indexed_sessions?:number;policy?:string;remote?:string;remote_sources?:{host_id:string;sources:Record<string,RemoteSource>}[]};
export type DailyItem={id:string;date:string;title:string;project_id:string;status:'open'|'done';notes?:string;session_key?:string;url?:string;path?:string;thread_id?:string};
export type DailyPlan={items:DailyItem[]};
export type TaskIndex={tasks:IndexedTask[];stale_sessions?:StaleSession[];daily_plan?:DailyPlan;daily_error?:string;project_aliases?:Record<string,string>;dropped_tasks?:IndexedTask[];active_threads?:RegisteredThread[];managed_projects?:{id:string;name:string;aliases?:string[];parent_id?:string|null;position?:number|null;updated_at?:string|null}[];project_parents?:Record<string,string>;management?:{tasks?:boolean;threads?:boolean;curated?:boolean;hierarchy?:boolean;daily?:boolean};coverage?:Coverage;registered_threads?:RegisteredThread[];observed_sessions?:{session_key:string;host_id:string;provider:string;session_title?:string;project_id?:string;thread_id?:string;thread_label?:string;status:string}[]};
type ReadState<T>={path?:string;data?:T;failed?:boolean;at?:number};

export function useEvidenceRead<T,R>(path:string|undefined,select:(value:T)=>R){
 const [read,setRead]=useState<ReadState<R>>({});
 const refresh=useRef<()=>Promise<void>>(async()=>{});
 useEffect(()=>{
  if(!path)return;
  let disposed=false;
  let inFlight:Promise<void>|undefined;
  const readSnapshot=async()=>{
   try{
    const data=select(await api<T>(path,undefined,AbortSignal.timeout(8000)));
    if(!disposed)setRead({path,data,at:Date.now()});
   }catch{
    if(!disposed)setRead(previous=>({...previous.path===path?previous:{},path,failed:true}));
   }
  };
  const load=(force=false):Promise<void>=>{
   if(disposed||document.hidden&&!force)return Promise.resolve();
   if(inFlight)return force?inFlight.then(()=>load(true)):inFlight;
   inFlight=readSnapshot().finally(()=>{inFlight=undefined;});
   return inFlight;
  };
  refresh.current=()=>load(true);
  const refreshVisible=()=>{void load();};
  void load();
  const timer=window.setInterval(refreshVisible,15000);
  document.addEventListener('visibilitychange',refreshVisible);
  window.addEventListener('library-refresh',refreshVisible);
  const refreshTasks=()=>{if(path.startsWith('/api/tasks'))void load();};
  window.addEventListener('library-task-changed',refreshTasks);
  return()=>{disposed=true;window.clearInterval(timer);document.removeEventListener('visibilitychange',refreshVisible);window.removeEventListener('library-refresh',refreshVisible);window.removeEventListener('library-task-changed',refreshTasks);};
 },[path,select]);
 return {...(read.path===path?read:{}),refresh:()=>refresh.current()};
}
const readTasks=(value:TaskIndex)=>{
 if(!Array.isArray(value?.tasks))throw Error('Task index unavailable');
 return value;
};
export function useTaskIndex(enabled:boolean,sessionKey?:string){
 return useEvidenceRead(enabled?(sessionKey?query('/api/tasks',{session_key:sessionKey}):'/api/tasks'):undefined,readTasks);
}

export const taskIndexLabels:Record<IndexedTask['status'],string>={doing:'In progress',todo:'To do',done:'Done',blocked:'Blocked',cancelled:'Cancelled'};
export const recordedTaskStatus=(task:IndexedTask,failed?:boolean)=>{
 if(task.status!=='doing')return taskIndexLabels[task.status];
 if(failed)return 'Last reported in progress';
 if(task.availability==='offline')return 'Host offline';
 if(task.availability==='stale')return 'Status stale';
 if(task.live&&(!task.availability||task.availability==='live'))return 'Running';
 return 'Last reported in progress';
};
