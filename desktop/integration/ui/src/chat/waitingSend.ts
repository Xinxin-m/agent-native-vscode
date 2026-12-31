import {api} from '../api/client';
import {conversations,conversationPrefix,type ConversationState,type WaitingSend} from '../state/conversations';
import {ingestRun} from '../state/runs';
import {probeExecutionHost} from './executionHost';
import {queueAction} from './runQueue';

// Failures that pass on their own. Anything else (sign-in, host key, no job, wrong machine) needs her.
const PASSING=/timed ?out|TimeoutError|refused|was reset|did not answer|ECONNRESET|socket hang up|failed to fetch|fetch failed|offline, unconfigured or needs/i;
export const passingFailure=(error:any)=>PASSING.test(typeof error==='string'?error:`${error?.name} ${error?.message}`);
const FIRST_WAIT=5_000,LONGEST_WAIT=300_000;

type Deps={store:typeof conversations;request:typeof api;probe:(hostId:string)=>Promise<{can_execute:boolean;error?:string}>;
 ingest:typeof ingestRun;enqueue:typeof queueAction;flush:()=>Promise<unknown>|undefined;lock:(name:string,action:()=>Promise<void>)=>Promise<unknown>};
type Host={ids:Set<string>;wait:number;timer?:ReturnType<typeof setTimeout>;busy?:boolean};

/** Sends held messages once their host answers. One check per host, and no timer while nothing waits. */
export function createWaitingSends({store,request,probe,ingest,enqueue,flush,lock}:Deps){
 const hosts=new Map<string,Host>();
 const waiting=(id:string)=>store.reconcile(id).waiting||[];
 const requestId=(item:WaitingSend)=>item.payload.request_id as string;
 function prune(hostId:string){
  const host=hosts.get(hostId);if(!host)return;
  for(const id of host.ids)if(waiting(id)[0]?.payload.host_id!==hostId)host.ids.delete(id);
  if(!host.ids.size){clearTimeout(host.timer);hosts.delete(hostId)}
 }
 function schedule(hostId:string){
  const host=hosts.get(hostId);
  if(host&&!host.timer&&!host.busy)host.timer=setTimeout(()=>void check(hostId),host.wait);
 }
 function watch(id:string){
  const hostId=waiting(id)[0]?.payload.host_id;if(!hostId)return;
  const host=hosts.get(hostId)||{ids:new Set<string>(),wait:FIRST_WAIT};
  hosts.set(hostId,host);host.ids.add(id);schedule(hostId);
 }
 /** Returns every held message of a chat to her: to the box, or to "Retry same request" if it may have arrived. */
 function giveBack(id:string,reason:string){
  const [head]=waiting(id);
  if(head?.posted)store.unconfirmed(id,requestId(head),reason);
  store.release(id,waiting(id).map(requestId),reason);
 }
 async function deliver(id:string){
  await lock('library.waiting.send.'+id,async()=>{
   for(;;){
    let record:ConversationState=store.reconcile(id);
    const item=record.waiting?.[0];if(!item||record.pending)return;
    let body=item.payload;
    // Held behind a message that started a new chat: it belongs in that chat, not in another new one.
    if(item.follows&&body.new){
     if(!record.nativeKey&&record.runId){const {run}=await request('/api/run?id='+encodeURIComponent(record.runId));if(run?.key)record=store.hydrate(id,{nativeKey:run.key})}
     if(!record.nativeKey)return;
     const {new:_new,through_turn:_turn,...rest}=body;
     body={...rest,key:record.nativeKey,conversation_key:record.nativeKey,handoff:false};
    }
    if(store.markWaiting(id,requestId(item),{posted:true}).storageError)return;
    const queued=async()=>{
     try{
      if(!await enqueue('enqueue',{key:body.key,request_id:body.request_id,client_id:'workbench',message:body.message,attachments:body.attachments}))return false;
     }catch(error:any){if(error?.code==='no_active_run')return false;throw error}
     store.delivered(id,requestId(item));return true;
    };
    try{
     await flush();
     if(item.queued&&await queued())continue;
     try{
      const result=await request('/api/runs',body);
      if(!result.run?.id)throw Error('The broker did not return a run.');
      ingest(result.run,result.events||[]);store.delivered(id,requestId(item),result.run);
     }catch(error:any){
      if(error?.code!=='session_busy'||!body.key)throw error;
      store.markWaiting(id,requestId(item),{queued:true});
      if(!await queued())throw error;
     }
    }catch(error:any){
     const refused=error?.status>=400&&error.status<500;
     if(refused&&(passingFailure(error)||error.code==='session_busy'))store.markWaiting(id,requestId(item),{posted:false});
     else if(refused){store.markWaiting(id,requestId(item),{posted:false});giveBack(id,error.message)}
     // No answer either way: the same request id is safe to repeat.
     else if(!passingFailure(error))store.unconfirmed(id,requestId(item),error.message);
     return;
    }
   }
  });
 }
 async function check(hostId:string){
  const host=hosts.get(hostId);if(!host||host.busy)return;
  clearTimeout(host.timer);host.timer=undefined;
  prune(hostId);if(!hosts.has(hostId))return;
  host.busy=true;
  try{
   let down:unknown;
   try{const probed=await probe(hostId);if(!probed.can_execute)down=Error(probed.error||'Execution host is unavailable.')}catch(error){down=error}
   if(!down)await Promise.all([...host.ids].map(deliver));
   else if(!passingFailure(down))for(const id of host.ids)giveBack(id,(down as Error).message);
  }finally{
   host.busy=false;host.wait=Math.min(host.wait*2,LONGEST_WAIT);
   prune(hostId);schedule(hostId);
  }
 }
 return {
  watch,
  async hold(id:string,item:WaitingSend){
   const saved=store.hold(id,item),held=saved.waiting!.at(-1)!;
   try{
    if(saved.storageError)throw Error('Could not save your message for later delivery. Your draft is retained.');
    await flush();
   }catch(error){store.release(id,[requestId(held)],'');throw error}
   watch(id);
  },
  retryNow(hostId:string){void check(hostId)},
  cancel(id:string,request_id:string){
   const item=waiting(id).find(w=>requestId(w)===request_id);
   if(!item||item.posted)return;
   store.release(id,[request_id],'');
   for(const hostId of [...hosts.keys()])prune(hostId);
  },
  /** Picks up messages left waiting when a tab or the app was closed. */
  resume(storage:Pick<Storage,'length'|'key'|'getItem'>){
   for(let i=0;i<storage.length;i++){
    const key=storage.key(i);
    if(!key?.startsWith(conversationPrefix)||key.endsWith('.recovery'))continue;
    let record;try{record=JSON.parse(storage.getItem(key)||'null')?.record}catch{continue} // the draft store reports unreadable records when the chat opens
    if(record?.waiting?.length)watch(key.slice(conversationPrefix.length));
   }
  },
 };
}

export const waitingSends=createWaitingSends({store:conversations,request:api,ingest:ingestRun,enqueue:queueAction,
 probe:hostId=>probeExecutionHost(hostId,api,true),
 flush:()=>(window as any).libraryFlushStorage?.(),
 lock:(name,action)=>globalThis.navigator?.locks?globalThis.navigator.locks.request(name,action):action()});
if(typeof window!=='undefined'&&window.localStorage)waitingSends.resume(window.localStorage);
