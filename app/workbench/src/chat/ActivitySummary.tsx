import {useEffect,useState} from 'react';
import {formatElapsed,timeAgo} from './activityPhase';
import './ActivitySummary.css';

export function ActivitySummary({phase,active,elapsed,startedAt,endedAt}:{phase:string;active:boolean;elapsed?:string;startedAt?:number;endedAt?:number}){
 const [now,setNow]=useState(Date.now());
 useEffect(()=>{
  if(active?startedAt===undefined:endedAt===undefined)return;
  setNow(Date.now());
  const timer=setInterval(()=>setNow(Date.now()),active?1000:30_000);
  return()=>clearInterval(timer);
 },[active,startedAt,endedAt]);
 const shownElapsed=active&&startedAt!==undefined?formatElapsed(now-startedAt):elapsed;
 return <div className="activity-summary" data-phase={phase}>
  <div className="activity-summary-status" role="status" aria-live="polite"><span className={'activity-summary-dot'+(active?' is-active':'')} aria-hidden="true"/><span>{phase}</span></div>
  {endedAt!==undefined&&<time className="activity-summary-meta" dateTime={new Date(endedAt).toISOString()} title={new Date(endedAt).toLocaleString()}>{timeAgo(endedAt,Math.max(now,endedAt))}</time>}
  {shownElapsed&&<span className="activity-summary-meta" aria-label={'Elapsed '+shownElapsed}>{endedAt!==undefined?'ran '+shownElapsed:shownElapsed}</span>}
 </div>;
}
