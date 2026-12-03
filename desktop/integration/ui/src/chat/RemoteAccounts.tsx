import {useEffect,useRef,useState} from 'react';
import {ChevronDown} from 'lucide-react';
import {api} from '../api/client';
import {probeExecutionHost} from './executionHost';

type Account={id:string;tool:string;label?:string;email?:string;logged_in?:boolean|null;eligible?:boolean;disabled?:boolean};
type Login={account_id:string;login_id:string;authorization_url:string;device_code?:string;code_required:boolean;browser_opened:boolean};

export function RemoteAccounts({hostId,hostName,label,reason,accounts,onRefresh}:{hostId:string;hostName:string;label:string;reason:string;accounts:Account[];onRefresh:()=>void}){
 const details=useRef<HTMLDetailsElement>(null),summary=useRef<HTMLElement>(null);
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(''),[feedback,setFeedback]=useState('');
 const [provider,setProvider]=useState('claude'),[name,setName]=useState(''),[adding,setAdding]=useState(false);
 const [login,setLogin]=useState<Login|null>(null),[code,setCode]=useState('');
 async function request(action:string,extra={}){
  try{return await api('/api/hosts/accounts',{id:hostId,action,...extra},AbortSignal.timeout(150_000));}
  catch(error:any){if(error.status===404)throw Error('Cluster account management needs the Library service update.');throw error;}
 }

 useEffect(()=>{
  if(!open)return;
  function outside(event:PointerEvent){if(details.current&&!details.current.contains(event.target as Node))details.current.open=false;}
  function escape(event:KeyboardEvent){
   if(event.key!=='Escape'||!details.current?.open)return;
   event.preventDefault();event.stopPropagation();details.current.open=false;summary.current?.focus();
  }
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape,true);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape,true);};
 },[open]);
 useEffect(()=>{
  if(!login||login.code_required)return;
  let cancelled=false,timer:ReturnType<typeof setTimeout>;
  async function check(){
   try{
    const result=await request('login-status',{login_id:login!.login_id,account_id:login!.account_id});
    if(cancelled)return;
    if(!result.done){timer=setTimeout(check,2500);return;}
    setLogin(null);setFeedback(result.signed_in?'Signed in. Checking cluster accounts…':'Sign-in ended. Start it again if needed.');
    if(result.signed_in)await refresh(true);
   }catch(error:any){if(!cancelled){setFeedback(error.message);setLogin(null);}}
  }
  timer=setTimeout(check,2000);
  return()=>{cancelled=true;clearTimeout(timer);};
 },[login,hostId]);

 async function refresh(quiet=false){
  setBusy('refresh');
  if(!quiet)setFeedback('');
  try{
   const host=await probeExecutionHost(hostId);
   if(!host.can_execute)throw Error(host.error||'The cluster connection is unavailable.');
   await request('refresh');
   await probeExecutionHost(hostId);
   onRefresh();
   setFeedback('Cluster accounts checked.');
  }catch(error:any){onRefresh();setFeedback(error.message);}
  finally{setBusy('');}
 }
 async function signIn(accountId:string,tool:string){
  setBusy('login');setFeedback('');
  try{
   const result=await request('login',{account_id:accountId,provider:tool});
   setLogin(result);setCode('');
  }catch(error:any){setFeedback(error.message);}
  finally{setBusy('');}
 }
 async function add(){
  setBusy('add');setFeedback('');
  try{
   const result=await request('add',{provider,label:name.trim()});
   setAdding(false);setName('');
   await probeExecutionHost(hostId);
   await signIn(result.account_id,provider);
  }catch(error:any){setFeedback(error.message);}
  finally{setBusy('');}
 }
 async function finish(){
  if(!login)return;
  setBusy('code');setFeedback('');
  try{
   await request('login-code',{account_id:login.account_id,login_id:login.login_id,code:code.trim()});
   setCode('');setLogin(null);await refresh(true);
  }catch(error:any){setFeedback(error.message);}
  finally{setBusy('');}
 }
 async function cancel(){
  if(!login)return;
  setBusy('cancel');
  try{await request('login-cancel',{account_id:login.account_id,login_id:login.login_id});setLogin(null);setCode('');setFeedback('Sign-in canceled.');}
  catch(error:any){setFeedback(error.message);}
  finally{setBusy('');}
 }
 return <details className="chat-settings chat-cluster-settings" ref={details} onToggle={e=>setOpen(e.currentTarget.open)}>
  <summary ref={node=>{summary.current=node;}} title={reason||'Manage cluster connection and accounts'}><span>{label}</span><ChevronDown size={12}/></summary>
  <div className="chat-settings-panel chat-picker-panel chat-cluster-panel" role="region" aria-label={hostName+' connection and accounts'}>
   {reason&&<p role="status">{reason}</p>}
   <div className="chat-cluster-actions">
    <button type="button" disabled={!!busy||!!login} onClick={()=>void refresh()}>{busy==='refresh'?'Checking…':'Check connection and accounts'}</button>
    <button type="button" disabled={!!busy||!!login} aria-expanded={adding} onClick={()=>setAdding(!adding)}>Add account</button>
   </div>
   {adding&&<form className="chat-cluster-form" onSubmit={e=>{e.preventDefault();void add()}}>
    <label>Provider <select value={provider} onChange={e=>setProvider(e.target.value)}><option value="claude">Claude Code</option><option value="codex">Codex</option></select></label>
    <label>Account name <input value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Personal" required maxLength={60}/></label>
    <button type="submit" disabled={!!busy||!name.trim()}>Add and sign in</button>
   </form>}
   {accounts.length>0&&<ul className="chat-cluster-list" aria-label="Cluster accounts">{accounts.map(account=><li key={account.id}>
    <div><strong>{account.label||account.id}</strong><small>{account.tool==='claude'?'Claude Code':'Codex'} · {account.disabled||account.eligible===false?'Disabled':account.logged_in===true?'Signed in':account.logged_in===false?'Sign-in needed':'Unchecked'}{account.email&&' · '+account.email}</small></div>
    {!account.disabled&&account.eligible!==false&&account.logged_in!==true&&<button type="button" disabled={!!busy||!!login} onClick={()=>void signIn(account.id,account.tool)}>Sign in</button>}
   </li>)}</ul>}
   {login&&<div className="chat-cluster-form">
    <p>{login.browser_opened?'Finish sign-in in your browser.':'Open the provider’s sign-in page to continue.'} <a href={login.authorization_url} target="_blank" rel="noreferrer">Open sign-in</a></p>
    {login.device_code&&<p>Enter this code in your browser <code>{login.device_code}</code></p>}
    {login.code_required&&<form onSubmit={e=>{e.preventDefault();void finish()}}><label>Authorization code <input autoComplete="off" value={code} onChange={e=>setCode(e.target.value)} /></label><button disabled={!!busy||!code.trim()}>Finish sign-in</button></form>}
    <button type="button" disabled={!!busy} onClick={()=>void cancel()}>Cancel sign-in</button>
   </div>}
   {feedback&&<p role="status">{feedback}</p>}
  </div>
 </details>;
}
