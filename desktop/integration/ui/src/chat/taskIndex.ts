import {useEffect,useState} from 'react';
import {api,query} from '../api/client';

export type IndexedTask={
 id:string;title:string;status:'todo'|'doing'|'done'|'blocked'|'cancelled';session_key?:string;session_keys?:string[];
 thread_id?:string;thread_label?:string;project_id?:string;project_label?:string;host_id?:string;provider?:string;owner?:string;run_id?:string;
 live?:boolean;availability?:'live'|'recorded'|'unknown'|'offline'|'stale';evidence?:string;dependency?:string;
};
export type RegisteredThread={id:string;title:string;project_id?:string;status?:string;host_id?:string;session_key?:string;session_keys?:string[];historical?:boolean;next_action?:string};
export type RemoteSource={state:'current'|'catching-up'|'stale'|'unavailable';last_ok?:number;error?:string;pending_bytes?:number};
type Coverage={indexed_sessions?:number;policy?:string;remote?:string;remote_sources?:{host_id:string;sources:Record<string,RemoteSource>}[]};
export type TaskIndex={tasks:IndexedTask[];coverage?:Coverage;registered_threads?:RegisteredThread[];observed_sessions?:{session_key:string;host_id:string;provider:string;session_title?:string;project_id?:string;thread_id?:string;thread_label?:string;status:string}[]};
type ReadState<T>={path?:string;data?:T;failed?:boolean;at?:number};

export function useEvidenceRead<T,R>(path:string|undefined,select:(value:T)=>R){
 const [read,setRead]=useState<ReadState<R>>({});
 useEffect(()=>{
  if(!path)return;
  let disposed=false,busy=false;
  const load=async()=>{
   if(busy||document.hidden)return;
   busy=true;
   try{
    const data=select(await api<T>(path,undefined,AbortSignal.timeout(8000)));
    if(!disposed)setRead({path,data,at:Date.now()});
   }catch{
    if(!disposed)setRead(previous=>({...previous.path===path?previous:{},path,failed:true}));
   }finally{busy=false;}
  };
  void load();
  const timer=window.setInterval(load,15000);
  document.addEventListener('visibilitychange',load);
  window.addEventListener('library-refresh',load);
  return()=>{disposed=true;window.clearInterval(timer);document.removeEventListener('visibilitychange',load);window.removeEventListener('library-refresh',load);};
 },[path,select]);
 return read.path===path?read:{};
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
