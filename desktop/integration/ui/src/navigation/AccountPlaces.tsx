import {useEffect,useRef,useState} from 'react';
import {api} from '../api/client';
import {useWorkbench} from '../state/context';
import {probeExecutionHost,watchExecutionHost} from '../chat/executionHost';
import {placeProblem,placeFromHost,type Place,type PlaceRow,type PlaceTag} from './accountRows';

type HostCheck=Parameters<Parameters<typeof watchExecutionHost>[1]>[0];
type Login={place:Place;rowKey:string;account_id:string;login_id:string;authorization_url:string;device_code?:string;code_required:boolean;browser_opened:boolean};
const request=(place:string,action:string,extra={})=>api('/api/hosts/accounts',{id:place,action,...extra},AbortSignal.timeout(150_000));

/** This Mac plus every saved remote place, each checked live; account sign-in status is asked once per place. */
export function usePlaces():Place[]{
 const {hosts}=useWorkbench();
 const remote=hosts.filter((h:any)=>h.transport==='ssh'&&h.configured);
 const [checks,setChecks]=useState<Record<string,HostCheck>>({}),asked=useRef(new Set<string>());
 useEffect(()=>{
  const stops=remote.map((h:any)=>watchExecutionHost(h.id,result=>setChecks(c=>({...c,[h.id]:result}))));
  return()=>stops.forEach(stop=>stop());
 },[remote.map((h:any)=>h.id).join()]);
 useEffect(()=>{
  for(const [id,check] of Object.entries(checks)){
   if(check.phase!=='ready'||asked.current.has(id)||!(check.host.accounts||[]).some((a:any)=>a.logged_in==null))continue;
   asked.current.add(id);
   void request(id,'refresh').then(()=>probeExecutionHost(id)).catch(()=>{});
  }
 },[checks]);
 return [{id:'mac',label:'This Mac',accounts:null,phase:'ready'},...remote.map((h:any)=>placeFromHost(h,checks[h.id]))];
}

/** Lines above the account groups, only for a remote place that is not connected or has signed-out accounts. */
export function PlaceProblems({places}:{places:Place[]}){
 const {notify}=useWorkbench(),[busy,setBusy]=useState('');
 async function reconnect(place:Place){
  setBusy(place.id);
  try{await probeExecutionHost(place.id,api,true);await request(place.id,'refresh');await probeExecutionHost(place.id);}catch(error:any){notify(place.label+': '+error.message);}finally{setBusy('');}
 }
 const lines=places.filter(p=>p.id!=='mac').map(p=>({place:p,text:placeProblem(p.label,p.phase||'checking',p.accounts||[])})).filter(l=>l.text);
 return <>{lines.map(({place,text})=><p className="place-problem" role="status" key={place.id}>{text} <button type="button" disabled={!!busy} onClick={()=>void reconnect(place)}>{busy===place.id?'Reconnecting…':'Reconnect'}</button></p>)}</>;
}

export function PlaceTags({row,disabled,onSignIn}:{row:PlaceRow;disabled:boolean;onSignIn:(row:PlaceRow,tag:PlaceTag)=>void}){
 return <div className="place-tags">{row.tags.map(tag=>['signed-out','attention'].includes(tag.state)
  ?<button type="button" key={tag.place.id} className={'place-tag is-'+tag.state} title={tag.title} aria-label={'Sign in to '+(row.email||row.name)+' on '+tag.place.label} disabled={disabled} onClick={()=>onSignIn(row,tag)}><i/>{tag.place.label}</button>
  :<span key={tag.place.id} className={'place-tag is-'+tag.state} title={tag.title}><i/>{tag.place.label}</span>)}</div>;
}

/** Sign-in for an account at a remote place: the connector starts the provider login there; this window shows its link, code and result. */
export function useRemoteSignIn(){
 const [login,setLogin]=useState<Login|null>(null),[code,setCode]=useState(''),[feedback,setFeedback]=useState<{rowKey:string;text:string}|null>(null),[busy,setBusy]=useState(false);
 useEffect(()=>{
  if(!login||login.code_required)return;
  let cancelled=false,timer:ReturnType<typeof setTimeout>;
  async function check(){
   try{
    const result=await request(login!.place.id,'login-status',{login_id:login!.login_id,account_id:login!.account_id});
    if(cancelled)return;
    if(!result.done){timer=setTimeout(check,2500);return;}
    finish(result.signed_in?'Signed in.':'Sign-in ended. Start it again if needed.');
   }catch(error:any){if(!cancelled)finish(error.message);}
  }
  timer=setTimeout(check,2000);
  return()=>{cancelled=true;clearTimeout(timer);};
 },[login]);
 function finish(text:string){
  if(!login)return;
  setFeedback({rowKey:login.rowKey,text});setLogin(null);setCode('');
  void request(login.place.id,'refresh').then(()=>probeExecutionHost(login.place.id)).catch(()=>{});
 }
 async function start(place:Place,rowKey:string,tool:string,accountId:string|undefined,label:string){
  setBusy(true);setFeedback(null);
  try{
   let id=accountId;
   if(!id){
    id=(await request(place.id,'add',{provider:tool,label})).account_id;
    const fresh=await probeExecutionHost(place.id);
    if(!fresh.can_execute||!fresh.accounts?.some(a=>a.id===id))throw Error('The account is not visible on '+place.label+' yet. Try signing in once the host check finishes.');
   }
   const result=await request(place.id,'login',{account_id:id,provider:tool});
   setLogin({...result,account_id:id,place,rowKey});setCode('');
  }catch(error:any){setFeedback({rowKey,text:error.message});}
  finally{setBusy(false);}
 }
 async function submit(){
  if(!login)return;
  setBusy(true);
  try{await request(login.place.id,'login-code',{account_id:login.account_id,login_id:login.login_id,code:code.trim()});finish('Signed in.');}
  catch(error:any){setFeedback({rowKey:login.rowKey,text:error.message});}
  finally{setBusy(false);}
 }
 async function cancel(){
  if(!login)return;
  setBusy(true);
  try{await request(login.place.id,'login-cancel',{account_id:login.account_id,login_id:login.login_id});setFeedback({rowKey:login.rowKey,text:'Sign-in canceled.'});setLogin(null);setCode('');}
  catch(error:any){setFeedback({rowKey:login.rowKey,text:error.message});}
  finally{setBusy(false);}
 }
 const box=(rowKey:string)=><>
  {login?.rowKey===rowKey&&<div className="account-login" role="status">
   <p className="account-waiting"><i aria-hidden="true"/>{login.browser_opened?'Finish sign-in on '+login.place.label+' in your browser.':'Open the provider’s sign-in page to continue.'}</p>
   <div><a href={login.authorization_url} target="_blank" rel="noreferrer">Open sign-in link</a><button type="button" disabled={busy} onClick={()=>void cancel()}>Cancel</button></div>
   {login.device_code&&<p>Enter this code in your browser <code>{login.device_code}</code></p>}
   {login.code_required&&<form onSubmit={e=>{e.preventDefault();void submit();}}><label>Paste the code from your browser <input aria-label="Authorization code" autoComplete="off" value={code} onChange={e=>setCode(e.target.value)}/></label><button disabled={busy||!code.trim()}>Finish sign-in</button></form>}
  </div>}
  {feedback?.rowKey===rowKey&&<p role="status" className="inline-error account-note">{feedback.text}</p>}
 </>;
 return {start,box,busy:busy||!!login};
}
