import {terminal} from '../state/runs';

export type RemoteIdentity={account_id?:string;email?:string};
export type RemoteControlState={on:boolean;status:string;owned:boolean;runId?:string;url?:string;error?:string;identity?:RemoteIdentity;host?:string};

const fresh=(s:any)=>s.alive!==false&&Date.now()/1000-Number(s.observed_at||0)<900;
const nativeState=(s:any):RemoteControlState=>({on:true,status:'connected',url:s.remote_control,owned:false,...(s.account_email||s.account_id?{identity:{account_id:s.account_id||'',email:s.account_email||''}}:{}),...(s.node?{host:s.node}:{})});

/** Remote Control state of one chat: a Library run that owns it, else a native session started elsewhere. */
export function remoteControlFor(chat:{key:string},runs:any[],live:any[]):RemoteControlState{
 const run=runs.find(r=>r.operation==='remote_control'&&(r.key===chat.key||r.conversation_key===chat.key));
 const extra=run?{...(run.remote_identity?{identity:run.remote_identity}:{}),...(run.host_id?{host:run.host_id}:{})}:{};
 if(run&&!terminal(run.status)){
  const remote=run.remote_control||{};
  const status=remote.status||'connecting';
  return {on:status==='connected'||status==='connecting',status,runId:run.id,...(remote.session_url?{url:remote.session_url}:{}),owned:true,...extra};
 }
 const native=live.find(s=>s.chat_key===chat.key&&s.remote_control);
 if(native)return nativeState(native);
 if(run?.remote_control?.status==='error')return {on:false,status:'error',error:run.remote_control.error,owned:false,...extra};
 return {on:false,status:'disconnected',owned:false};
}

export type RemoteRow={key:string;title:string;chat?:any;place:string;state:RemoteControlState;last:number};
const pending=(status:string)=>['connecting','disconnecting','error'].includes(status);
const time=(value:any)=>typeof value==='number'?value*1000:Date.parse(value)||0;

/** Chats whose Remote Control is on, changing, or failed on the last attempt, on every place: Library runs and native sessions. */
export function remoteControlRows(chats:any[],runs:any[],live:any[]):RemoteRow[]{
 const byKey=new Map(chats.map(c=>[c.key,c])),rows=new Map<string,RemoteRow>();
 for(const run of runs){
  const key=run.key||run.conversation_key;
  if(run.operation!=='remote_control'||!key||rows.has(key))continue;
  const state=remoteControlFor({key},runs,live);
  if(!state.on&&!pending(state.status))continue;
  const chat=byKey.get(key);
  rows.set(key,{key,title:chat?.title||run.title||'Claude chat',chat,place:state.host||run.host_id||'mac',state,last:Math.max(time(chat?.ts_last),time(run.updated_at))});
 }
 for(const s of live){
  const key=s.chat_key||s.remote_control;
  // A Library run that still owns the chat speaks for it, even while its process keeps the bridge id until exit.
  if(!s.remote_control||!fresh(s)||rows.has(key)||(s.chat_key&&remoteControlFor({key},runs,[]).owned))continue;
  const chat=s.chat_key?byKey.get(s.chat_key):undefined;
  rows.set(key,{key,title:chat?.title||s.name||'Claude session',chat,place:s.node||'mac',state:nativeState(s),last:Math.max(time(chat?.ts_last),time(s.last_act_ts))});
 }
 return [...rows.values()].map(row=>({...row,place:row.place==='local'?'mac':row.place})).sort((a,b)=>Number(pending(b.state.status))-Number(pending(a.state.status))||b.last-a.last);
}

/** The account Remote Control runs under: the reported login's name where an account has that email, else the email. */
export function identityLabel(identity:RemoteIdentity|undefined,accounts:any[]):{label:string;title:string}{
 const email=String(identity?.email||'').toLowerCase();
 if(!email)return {label:'account unknown',title:'The login this Remote Control uses could not be determined'};
 const same=accounts.filter(a=>String(a.email||'').toLowerCase()===email);
 const account=same.find(a=>a.id===identity?.account_id)||same[0];
 return {label:account?(account.label||account.email):identity!.email!,title:identity!.email!};
}
