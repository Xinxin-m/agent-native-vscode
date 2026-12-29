import {useEffect,useState} from 'react';
import {formatElapsed} from './activityPhase';
import './ActivitySummary.css';

// detail replaces the phase on screen; a screen reader hears the phase only, because the detail can change with every word.
export function ActivitySummary({phase,detail,active,elapsed,startedAt}:{phase:string;detail?:string;active:boolean;elapsed?:string;startedAt?:number}){
 const [now,setNow]=useState(Date.now());
 useEffect(()=>{
  if(!active||startedAt===undefined)return;
  setNow(Date.now());
  const timer=setInterval(()=>setNow(Date.now()),1000);
  return()=>clearInterval(timer);
 },[active,startedAt]);
 const shownElapsed=active&&startedAt!==undefined?formatElapsed(now-startedAt):elapsed;
 return <div className="activity-summary" data-phase={phase}>
  <div className="activity-summary-status" role="status" aria-live="polite"><span className={'activity-summary-dot'+(active?' is-active':'')} aria-hidden="true"/><span className={detail?'activity-summary-heard':undefined}>{phase}</span></div>
  {detail&&<span className="activity-summary-detail" aria-hidden="true">{detail}</span>}
  {shownElapsed&&<span className="activity-summary-meta" aria-label={'Elapsed '+shownElapsed}>{shownElapsed}</span>}
 </div>;
}
