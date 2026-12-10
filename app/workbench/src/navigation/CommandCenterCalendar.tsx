import {useEffect,useState,type CSSProperties} from 'react';
import {CalendarDays,ChevronLeft,ChevronRight,Clock3,MapPin} from 'lucide-react';
import {api} from '../api/client';
import './command-center-calendar.css';

type CalendarEvent={uid:string;title:string;start:string;end:string;all_day?:boolean;source_id:string;source_label?:string;calendar_name?:string;location?:string;join_url?:string;also_on?:{source_id:string;calendar_name?:string}[]};
type CalendarSource={id:string;label:string;color?:string;ok?:boolean;fetched_at?:string;error?:string};
type DayResult={events:CalendarEvent[];generated_at?:string;partial?:boolean;window?:{from?:string;to?:string};errors?:{source_id:string;error:string}[];sources:CalendarSource[]};

function localDate(date=new Date()){
 return [date.getFullYear(),date.getMonth()+1,date.getDate()].map(value=>String(value).padStart(2,'0')).join('-');
}
function shift(date:string,amount:number){
 const value=new Date(date+'T12:00:00');
 value.setDate(value.getDate()+amount);
 return localDate(value);
}
function dateObject(date:string){return new Date(date+'T12:00:00');}
function formatDay(date:string){
 return new Intl.DateTimeFormat(undefined,{weekday:'long',month:'long',day:'numeric'}).format(dateObject(date));
}
function eventTime(value:string){
 const date=new Date(value);
 return Number.isNaN(date.valueOf())?'':new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'}).format(date);
}
function overlaps(event:CalendarEvent,events:CalendarEvent[]){
 if(event.all_day)return false;
 const start=Date.parse(event.start),end=Date.parse(event.end);
 return events.some(other=>other.uid!==event.uid&&!other.all_day&&Date.parse(other.start)<end&&Date.parse(other.end)>start);
}

export function CommandCenterCalendar(){
 const today=localDate();
 const [date,setDate]=useState(today);
 const [result,setResult]=useState<DayResult>();
 const [resultDate,setResultDate]=useState('');
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');
 const [retry,setRetry]=useState(0);
 useEffect(()=>{
  let cancelled=false;
  setLoading(true);setError('');setResult(undefined);setResultDate('');
  const controller=new AbortController();
  const timer=window.setTimeout(()=>controller.abort(),8000);
  api<DayResult>('/api/calendar?date='+encodeURIComponent(date),undefined,controller.signal)
   .then(value=>{if(!cancelled){setResult(value);setResultDate(date);}})
   .catch(()=>{if(!cancelled){setResult(undefined);setResultDate('');setError('Calendar information is unavailable.');}})
   .finally(()=>{window.clearTimeout(timer);if(!cancelled)setLoading(false);});
  return()=>{cancelled=true;controller.abort();window.clearTimeout(timer);};
 },[date,retry]);
 const events=(resultDate===date?result?.events||[]:[])
  .sort((a,b)=>Number(Boolean(b.all_day))-Number(Boolean(a.all_day))||a.start.localeCompare(b.start)||a.title.localeCompare(b.title));
 const allDay=events.filter(event=>event.all_day);
 const timed=events.filter(event=>!event.all_day);
 const labels=new Map((result?.sources||[]).map(source=>[source.id,source]));
 const stale=(source:CalendarSource)=>{
  if(!source.ok)return true;
  const updated=Date.parse(source.fetched_at||'');
  return !Number.isFinite(updated)||Date.now()-updated>24*60*60*1000;
 };
 const renderEvent=(event:CalendarEvent)=> {
  const source=labels.get(event.source_id);
  const collision=overlaps(event,events);
  return <li key={event.uid} className="cc-calendar-event" data-overlap={collision||undefined}
   style={{'--cc-calendar-source':source?.color||'var(--accent)'} as CSSProperties}>
   <span className="cc-calendar-time">{event.all_day?'All day':eventTime(event.start)+'–'+eventTime(event.end)}</span>
   <div className="cc-calendar-event-copy"><strong>{event.title}</strong>
    <small><span>{source?.label||event.source_label||event.source_id}</span>{event.calendar_name&&event.calendar_name!==source?.label&&<span> · {event.calendar_name}</span>}
     {event.also_on?.map(copy=><span key={copy.source_id}> · {labels.get(copy.source_id)?.label||copy.source_id}</span>)}</small>
    {event.location&&<small className="cc-calendar-location"><MapPin size={12} aria-hidden="true"/>{event.location}</small>}
    {collision&&<small className="cc-calendar-overlap">Overlaps another event</small>}
   </div>
   {event.join_url&&<a className="cc-calendar-join" href={event.join_url} target="_blank" rel="noreferrer">Join</a>}
  </li>;
 };
 return <section className="cc-calendar" aria-label="Calendar">
  <header className="cc-calendar-heading">
   <div><h2>{formatDay(date)}</h2><small>{date===today?'Today':date===shift(today,1)?'Tomorrow':''}</small></div>
   <nav aria-label="Calendar day navigation">
    <button type="button" aria-label="Previous day" title="Previous day" onClick={()=>setDate(value=>shift(value,-1))}><ChevronLeft size={16}/></button>
    <button type="button" onClick={()=>setDate(today)} disabled={date===today}>Today</button>
    <button type="button" aria-label="Next day" title="Next day" onClick={()=>setDate(value=>shift(value,1))}><ChevronRight size={16}/></button>
   </nav>
  </header>
  <div className="cc-calendar-sources" aria-label="Calendar sources">
   {(result?.sources||[]).map(source=><span key={source.id} data-stale={stale(source)||undefined}
    style={{'--cc-calendar-source':source.color||'var(--accent)'} as CSSProperties}
    title={source.error||('Updated '+(source.fetched_at?new Date(source.fetched_at).toLocaleString():'time unknown'))}>
    <i aria-hidden="true"/>{source.label}{stale(source)&&<small>Needs refresh</small>}
   </span>)}
  </div>
  {loading?<p role="status">Loading calendar…</p>:error?<p className="cc-calendar-load-error" role="alert">{error}<button type="button" onClick={()=>setRetry(value=>value+1)}>Retry</button></p>:<>
   {result?.partial&&<p className="cc-calendar-notice" role="status">This date is outside the calendar’s refreshed range.</p>}
   {result?.errors?.length? <p className="cc-calendar-notice" role="status">Some calendars could not be refreshed. Check the source indicators above.</p>:null}
   {loading&&<p className="cc-calendar-updating" role="status">Updating…</p>}
   {!events.length?<div className="cc-calendar-empty"><CalendarDays size={18} aria-hidden="true"/><p>No meetings on this day.</p></div>:<>
    {allDay.length>0&&<section className="cc-calendar-group" aria-label="All day"><h3>All day</h3><ul>{allDay.map(renderEvent)}</ul></section>}
    {timed.length>0&&<section className="cc-calendar-group" aria-label="Schedule"><h3><Clock3 size={13} aria-hidden="true"/>Schedule</h3><ul>{timed.map(renderEvent)}</ul></section>}
   </>}
   </>}
 </section>;
}
