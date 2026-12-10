import React,{useEffect,useRef,useState} from 'react';
import {ChevronDown,ChevronRight,ExternalLink,Plus,Search} from 'lucide-react';
import {useWorkbench} from '../state/context';
import {api} from '../api/client';
import {controlRun} from '../state/runs';
import {probeExecutionHost} from '../chat/executionHost';
import {RemoteSwitch} from '../ui/RemoteSwitch';
import {dismissPopover} from './dismissPopover';
import {remoteControlRows,identityLabel,type RemoteRow,type RemoteControlState} from './remoteControl';
import {isRootChat,relativeTime} from './chats';

type Fold='projects'|'remote'|'list';
const FOLDS='workbench-sections';

/** Folded sidebar sections, saved like workbench-projects so they survive a reload. */
export function useSectionFolds(){
 const [folded,setFolded]=useState<Record<string,boolean>>(()=>{try{return JSON.parse(localStorage.getItem(FOLDS)||'{}');}catch{return {};}});
 const toggle=(id:Fold)=>setFolded(current=>{const next={...current,[id]:!current[id]};localStorage.setItem(FOLDS,JSON.stringify(next));return next;});
 return {folded,toggle};
}

/** One header for every sidebar section: chevron, label, count, then actions shown on hover or focus. */
export function SectionHeader({label,count,folded,onFold,onLabel,labelTitle,actions,className=''}:{label:string;count?:number;folded:boolean;onFold:()=>void;onLabel?:()=>void;labelTitle?:string;actions?:React.ReactNode;className?:string}){
 return <div className={'section-label section-header '+className}>
  <button type="button" className="section-fold" aria-expanded={!folded} aria-label={(folded?'Unfold ':'Fold ')+label} title={(folded?'Unfold ':'Fold ')+label} onClick={onFold}>{folded?<ChevronRight size={14}/>:<ChevronDown size={14}/>}</button>
  <button type="button" className="section-heading" title={labelTitle} onClick={onLabel||onFold}>{label}</button>
  {!!count&&<small className="section-count">{count}</small>}
  {actions&&<span className="sidebar-row-actions section-actions-hover">{actions}</span>}
 </div>;
}

/** Off ends the Library run's Remote Control; on starts one for the chat's own Claude session. */
export async function switchRemoteControl(key:string,state:RemoteControlState){
 if(state.on)await controlRun(state.runId!,'remote_control',{enabled:false});
 else await api('/api/runs',{request_id:crypto.randomUUID(),operation:'remote_control',provider:'claude',key,message:'/remote-control'});
}

const SHOWN=6;
/** Every chat with Remote Control on, changing or failed, on This Mac and each saved remote place. */
export function RemoteControlSection({folded,onFold,onOpen,onMenu}:{folded:boolean;onFold:()=>void;onOpen:(chat:any)=>void;onMenu:(event:React.MouseEvent,chat:any)=>void}){
 const {data,runs,liveSessions,hosts,accounts,open,refresh,notify}=useWorkbench();
 const [all,setAll]=useState(false),[picking,setPicking]=useState<{x:number;y:number}|null>(null),[busy,setBusy]=useState(''),[reconnecting,setReconnecting]=useState('');
 const rows=remoteControlRows(data?.chats||[],runs,liveSessions||[]),on=rows.filter(r=>r.state.on).length;
 const remotePlaces=hosts.filter((h:any)=>h.transport==='ssh'&&h.configured);
 const placeLabel=(id:string)=>id==='mac'?'This Mac':hosts.find((h:any)=>h.id===id)?.label||id;
 const placeAccounts=(id:string)=>id==='mac'?accounts:hosts.find((h:any)=>h.id===id)?.accounts||[];
 // Cluster sessions arrive with a host check; ask each saved remote place once, and again on Refresh.
 useEffect(()=>{
  const check=()=>remotePlaces.forEach((h:any)=>void probeExecutionHost(h.id).then(()=>refresh()).catch(()=>{}));
  check();window.addEventListener('library-refresh',check);
  return()=>window.removeEventListener('library-refresh',check);
 },[remotePlaces.map((h:any)=>h.id).join()]);
 async function toggle(row:RemoteRow){
  setBusy(row.key);
  try{
   await switchRemoteControl(row.chat?.key||row.key,row.state);
   await refresh();
  }catch(error:any){notify('Remote Control: '+error.message);}
  finally{setBusy('');}
 }
 async function reconnect(id:string){
  setReconnecting(id);
  try{const host=await probeExecutionHost(id,api,true);if(!host.can_execute)notify(placeLabel(id)+': '+(host.error||'still not reachable'));}
  catch(error:any){notify(error.message);}
  finally{setReconnecting('');await refresh();}
 }
 const unreachable=remotePlaces.filter((h:any)=>['offline','error'].includes(h.state));
 const shown=all?rows:rows.slice(0,SHOWN);
 const row=(r:RemoteRow)=>{
  const account=identityLabel(r.state.identity,placeAccounts(r.place)),state=r.state.status,owned=r.state.owned;
  const word=state==='connecting'?'Connecting…':state==='disconnecting'?'Turning off…':state==='error'?'Failed':'';
  const label=(r.state.on?'Turn off Remote Control for ':'Turn on Remote Control for ')+r.title;
  return <div className="sidebar-chat remote-control-row" key={r.key}>
   <button className="chat-row" onClick={()=>r.chat?onOpen(r.chat):notify('This session is not in Library yet. Refresh indexes it.')} onContextMenu={e=>r.chat&&onMenu(e,r.chat)} title={r.title}>
    <span className="mk-slot"/>
    <span className="chat-text"><span className="sidebar-chat-title"><span className="chat-title-text">{r.title}</span></span>
     <small className="remote-tags">{word&&<span className={'remote-tag'+(state==='error'?' is-failed':'')} title={state==='error'?'Remote Control failed: '+(r.state.error||'could not connect'):word}>{word}</span>}<span className="remote-tag">{placeLabel(r.place)}</span><span className="remote-tag remote-account" title={account.label===account.title?account.label:account.label+' ('+account.title+')'}>{account.label}</span></small>
    </span>
   </button>
   {r.state.url&&<button type="button" className="icon-button remote-open" aria-label={'Open '+r.title+' in Claude'} title="Open in Claude" onClick={()=>open({kind:'url',url:r.state.url!,title:'Claude Remote Control'} as any,'default-browser')}><ExternalLink size={14}/></button>}
   <RemoteSwitch on={r.state.on} pending={['connecting','disconnecting'].includes(state)} disabled={busy===r.key||(r.state.on&&!owned)} label={label} title={r.state.on&&!owned?'Started outside Library. Turn it off in that session.':label} onToggle={()=>void toggle(r)}/>
  </div>;
 };
 const isFolded=folded||!rows.length;
 return <>
  <SectionHeader className="remote-header" label="Remote Control" count={on} folded={isFolded} onFold={onFold}
   actions={<button type="button" className="icon-button" aria-label="Turn on for a chat" title="Turn on for a chat" aria-expanded={!!picking} onClick={e=>{const rect=e.currentTarget.getBoundingClientRect();setPicking({x:Math.max(8,Math.min(rect.right-260,innerWidth-268)),y:rect.bottom+2});}}><Plus size={15}/></button>}/>
  {!isFolded&&<div className="remote-control-list">{shown.map(row)}{rows.length>SHOWN&&<button className="text-button indented" onClick={()=>setAll(!all)}>{all?'Show fewer':'Show all '+rows.length}</button>}</div>}
  {unreachable.map((h:any)=><p className="remote-place-line" key={h.id}>{(h.label||h.id)+' not reachable'} <button type="button" className="text-button" disabled={!!reconnecting} onClick={()=>void reconnect(h.id)}>{reconnecting===h.id?'Reconnecting…':'Reconnect'}</button></p>)}
  {picking&&<RemotePicker at={picking} exclude={new Set(rows.map(r=>r.key))} onClose={()=>setPicking(null)} onPick={chat=>{setPicking(null);void toggle({key:chat.key,title:chat.title,chat,place:'',last:0,state:{on:false,status:'disconnected',owned:false}});}}/>}
 </>;
}

function RemotePicker({at,exclude,onClose,onPick}:{at:{x:number;y:number};exclude:Set<string>;onClose:()=>void;onPick:(chat:any)=>void}){
 const {data,hosts}=useWorkbench(),ref=useRef<HTMLDivElement>(null),[text,setText]=useState('');
 useEffect(()=>dismissPopover(()=>ref.current,onClose),[]);
 const needle=text.trim().toLowerCase();
 const chats=(data?.chats||[]).filter((c:any)=>c.source==='claude'&&isRootChat(c)&&!c.automation&&!c.archived&&!exclude.has(c.key)&&(!needle||String(c.title).toLowerCase().includes(needle))).sort((a:any,b:any)=>String(b.ts_last).localeCompare(String(a.ts_last))).slice(0,30);
 const place=(c:any)=>{const node=String(c.node||'mac').split('+')[0];return node==='mac'||node==='local'?'This Mac':hosts.find((h:any)=>h.id===node)?.label||node;};
 return <div ref={ref} className="context-menu sidebar-chat-menu remote-picker" role="dialog" aria-label="Turn on Remote Control for a chat" style={{left:at.x,top:at.y}}>
  <div className="search-field"><Search size={14}/><input autoFocus aria-label="Search Claude chats" placeholder="Search Claude chats" value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&chats[0])onPick(chats[0]);}}/></div>
  <div className="move-list" role="listbox" aria-label="Recent Claude chats">{chats.map((c:any)=><button key={c.key} role="option" aria-selected={false} onClick={()=>onPick(c)}><span className="menu-label">{c.title}<small>{place(c)} · {relativeTime(c.ts_last)}</small></span></button>)}{!chats.length&&<p className="empty-note">No matching Claude chats.</p>}</div>
 </div>;
}
