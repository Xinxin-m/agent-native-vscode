import {api} from '../api/client';

const minute=60_000;
let nextCheck=0;
let legacy=false;

// The running version of Library may still be serving active agents. Its
// existing mirror endpoints can refresh history without a backend reload.
export async function refreshClusterHistory(signal:AbortSignal){
 const now=Date.now();
 if(now<nextCheck||signal.aborted)return;
 nextCheck=now+minute;
 if(!legacy){
  try{await api('/api/remote_sync/activity',{host_id:'sc'},signal);return;}
  catch(error:any){if(error.status!==404||signal.aborted)throw error;legacy=true;}
 }
 const status=await api('/api/remote_sync',undefined,signal);
 const sc=status.sources?.find((source:any)=>source.name==='sc');
 const lastError=Number(String(sc?.last_error||'').split(':',1)[0]);
 if(!sc||status.running||Date.now()/1000-Math.max(sc.last_ok||0,lastError||0)<60)return;
 if(!signal.aborted)await api('/api/remote_sync/run',{},signal);
}
