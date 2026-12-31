import {useEffect,useRef,useState} from 'react';
import {X,Bug} from 'lucide-react';
import {useWorkbench} from '../state/context';
import {approvals,approvalUnavailable,useFeed,actMany,act,includeArchived,usePanel,setPanel,debugActive,historyRows,byDay,openGroups,type DailyJob,type Item,type HistoryTab} from './feed';
import {NotificationCard,ago} from './NotificationCard';
import {openItemChat} from './open';
import './notifications.css';

// While a surface shows the open items, they count as seen.
function useMarkSeen(visible:boolean,onlyApprovals=false){
 const feed=useFeed(),sent=useRef(new Set<string>());
 useEffect(()=>{
  if(!visible)return;
  const ids=(onlyApprovals?approvals(feed):feed.items).filter(i=>i.state==='open'&&!i.seen&&!sent.current.has(i.id)).map(i=>i.id);
  if(!ids.length)return;
  ids.forEach(id=>sent.current.add(id));
  actMany(ids,'seen').catch(()=>ids.forEach(id=>sent.current.delete(id)));
 },[visible,feed.revision]);
}

// One click sends a debug agent to every debuggable item of the group that has none running.
function DebugAll({rows,label}:{rows:Item[];label:string}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const targets=rows.filter(i=>i.debuggable),idle=targets.filter(i=>!debugActive(i));
 if(!targets.length)return null;
 async function run(){
  setBusy(true);setError('');
  const failed:string[]=[];
  for(const i of idle){try{await act(i,'debug')}catch(e:any){if(e.status!==409)failed.push(e.message||'Debug did not start')}}
  if(failed.length)setError(failed.length===1?failed[0]:`${failed.length} debugs did not start: ${failed[0]}`);
  setBusy(false);
 }
 const name='Debug all: '+label.toLowerCase();
 return <><button type="button" className="ngroup-debug" aria-label={name} title={idle.length?`Debug all (${idle.length})`:'A debug is running for every item'} disabled={busy||!idle.length} onClick={()=>void run()}><Bug size={14}/></button>
  {error&&<span className="ngroup-error" role="alert">{error}</span>}</>;
}

// Open items in groups (openGroups): the bell's pane and the Notifications tab show this same list.
function DailyRow({job}:{job:DailyJob}){
 return <div className="ncard ndaily" role="group" aria-label={'Daily job: '+job.job} data-id={job.item.id} data-kind="daily_report">
  <div className="ncard-top"><div className="ncard-title">{job.job}</div></div>
  <div className="ncard-meta">{ago(job.at)}</div>
  <ul className="ndaily-bullets">{job.bullets.map((b,n)=><li key={n}>{b}</li>)}</ul>
 </div>;
}

function OpenGroups({onOpenChat,approvalsOnly=false}:{onOpenChat:(i:Item)=>void;approvalsOnly?:boolean}){
 const feed=useFeed(),groups=openGroups(approvalsOnly?approvals(feed):feed.items);
 if(approvalsOnly&&approvalUnavailable(feed))return <p className="notifications-note" role="status">Unable to verify pending approvals.</p>;
 return <>
  {feed.error&&<p className="notifications-note" role="status">Can't reach the Library server. Showing the last list.</p>}
  {!approvalsOnly&&feed.warnings.length>0&&<p className="notifications-note" role="status">Some sources could not be read: {feed.warnings.join('; ')}</p>}
  {groups.map(({label,items,jobs})=><section key={label} className="ngroup" aria-label={label}>
   <div className="ngroup-head"><h3>{label}</h3><span className="notifications-count">{items.length+jobs.length}</span>{label!=='Other'&&<DebugAll rows={items} label={label}/>}</div>
   {jobs.map(j=><DailyRow key={j.job} job={j}/>)}
   {items.map(i=><NotificationCard key={i.id} item={i} variant="page" onOpenChat={onOpenChat}/>)}
  </section>)}
  {!groups.length&&feed.mode!=='loading'&&<p className="notifications-empty">{approvalsOnly?'No pending approvals.':'Nothing needs you.'}</p>}
 </>;
}

// The secondary sidebar: toggled with Cmd+L (Ctrl+L) or its button at the top right; a full-width sheet below 700 px.
export function NotificationsPanel(){
 const wb=useWorkbench(),open=usePanel(),count=approvals(useFeed()).length;
 useMarkSeen(open,true);
 if(!open)return null;
 const openChat=(i:Item)=>{if(matchMedia('(max-width:699px)').matches)setPanel(false);openItemChat(wb,i)};
 return <aside className="notifications-panel" aria-label="Secondary sidebar: notifications" onKeyDown={e=>{if(e.key==='Escape'&&!(e.target as HTMLElement).closest('input,textarea')){e.stopPropagation();setPanel(false)}}}>
  <div className="npanel-head"><h2>Notifications</h2>{count>0&&<span className="notifications-count">{count} open</span>}<button type="button" className="npanel-x" aria-label="Close secondary sidebar" title="Close (⌘L)" onClick={()=>setPanel(false)}><X size={16}/></button></div>
  <div className="npanel-list"><OpenGroups approvalsOnly onOpenChat={openChat}/></div>
  <div className="npanel-foot"><button type="button" className="npanel-history" onClick={()=>wb.open({kind:'notifications',mode:'history',title:'History'},'tab')}>History</button></div>
 </aside>;
}

// The Notifications pane (an editor tab), opened by the bell, "N more" and the phone bar.
export function NotificationsPage({visible=true}:{visible?:boolean}){
 const wb=useWorkbench();
 useMarkSeen(visible);
 return <div className="notifications-page"><div className="notifications-inner">
  <div className="notifications-title"><h1>Notifications</h1><button type="button" className="npanel-history" onClick={()=>wb.open({kind:'notifications',mode:'history',title:'History'},'tab')}>History</button></div>
  <div className="notifications-list"><OpenGroups onOpenChat={i=>openItemChat(wb,i)}/></div>
 </div></div>;
}

const TABS:[HistoryTab,string][]=[['agents','Agents'],['app','App'],['failed','Failed']];
// History: answered and archived items, one tab per message type, grouped by day, newest first.
export function NotificationsHistory(){
 const wb=useWorkbench(),feed=useFeed();
 const [tab,setTab]=useState<HistoryTab>(()=>{const v=localStorage.getItem('workbench-history-tab');return v==='app'||v==='failed'?v:'agents'});
 useEffect(()=>{includeArchived(true);return()=>includeArchived(false)},[]);
 useEffect(()=>{localStorage.setItem('workbench-history-tab',tab)},[tab]);
 const tabs=TABS.filter(([id])=>id!=='failed'||historyRows(feed.items,'failed').length>0),current=tabs.some(t=>t[0]===tab)?tab:'agents';
 const days=byDay(historyRows(feed.items,current));
 return <div className="notifications-page"><div className="notifications-inner">
  <h1>History</h1>
  <div className="notifications-tabs" role="tablist" aria-label="Message type">{tabs.map(([id,label])=><button key={id} type="button" role="tab" aria-selected={current===id} onClick={()=>setTab(id)}>{label}<span className="notifications-count">{historyRows(feed.items,id).length}</span></button>)}</div>
  {feed.error&&<p className="notifications-note" role="status">Can't reach the Library server. Showing the last list.</p>}
  <div className="notifications-list" role="tabpanel">
   {days.map(([day,rows])=><section key={day} className="nday" aria-label={day}><h3>{day}</h3>{rows.map(i=><NotificationCard key={i.id} item={i} variant="page" onOpenChat={x=>openItemChat(wb,x)}/>)}</section>)}
   {!days.length&&feed.mode!=='loading'&&<p className="notifications-empty">Nothing here yet.</p>}
  </div>
 </div></div>;
}
