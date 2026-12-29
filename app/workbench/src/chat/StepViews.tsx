import {useEffect,useState,type ReactNode} from 'react';
import {Check,ChevronRight} from 'lucide-react';
import {api,query} from '../api/client';
import {formatElapsed} from './activityPhase';
import {agentsByPhase,groupLabel,type AgentState,type Background,type Item,type Workflow,type PlanRow,type Step} from './steps';
import './steps.css';

type Detail={input?:string;result?:string|null;error?:string|boolean};
function StepDetail({step,chat}:{step:Step;chat?:string}){
 const [detail,setDetail]=useState<Detail>(),[failed,setFailed]=useState(''),settled=Boolean(step.end);
 useEffect(()=>{let stopped=false;setFailed('');
  api(query('/api/steps/detail',{key:chat,id:step.id})).then(value=>{if(!stopped)setDetail(value)}).catch(e=>{if(!stopped)setFailed(e?.message||'This step could not be read.')});
  return()=>{stopped=true};
 },[chat,step.id,settled]);
 if(failed)return <p className="chat-step-note">{failed}</p>;
 if(!detail)return <p className="chat-step-note">Loading…</p>;
 return <div className="chat-step-detail">{detail.input&&<pre>{detail.input}</pre>}{detail.result===null||detail.result===undefined?<p className="chat-step-note">{settled?'No result was recorded.':'Still running.'}</p>:detail.result.trim()?<pre className={detail.error?'is-error':''}>{detail.result}</pre>:<p className="chat-step-note">Finished with no output.</p>}</div>;
}
type Mode=''|'running'|'waiting';
// Content is made only once a line is opened: a long chat has hundreds of steps.
function Fold({label,running,shown,onToggle,children}:{label:ReactNode;running?:boolean;shown:boolean;onToggle:()=>void;children:()=>ReactNode}){
 return <div className={'chat-step'+(running?' is-running':'')}><button type="button" aria-expanded={shown} onClick={onToggle}><span className="chat-step-label">{label}</span><ChevronRight size={13} aria-hidden="true"/></button>{shown&&<div className="chat-step-body">{children()}</div>}</div>;
}
const took=(step:Step)=>{const ms=Date.parse(step.end||'')-Date.parse(step.ts||'');return ms>=2000?formatElapsed(ms):''};
function stepLabel(step:Step,mode:Mode,background:Set<string>){
 if(background.has(step.id)||!step.end&&mode==='running')return step.doing||step.label;
 if(!step.end)return <>{step.doing||step.label}<small>{mode==='waiting'?'waiting for you':'not finished'}</small></>;
 return <>{step.label}{step.error&&<em> · failed</em>}{took(step)&&<small>{took(step)}</small>}</>;
}
/** Steps taken between two messages: one line that names the running step, then sums up what was done. */
export function StepGroup({items,chat,mode,background,open}:{items:Item[];chat?:string;mode:Mode;background:Set<string>;open:boolean}){
 const [opened,setOpened]=useState<Set<string>>(new Set()),[choice,setChoice]=useState<boolean>();
 const toggle=(id:string)=>setOpened(now=>{const next=new Set(now);if(!next.delete(id))next.add(id);return next});
 const steps=items.flatMap(item=>'step' in item?[item.step]:[]),busy=(step:Step)=>background.has(step.id)||mode==='running'&&!step.end;
 const row=(item:Item,i:number)=>{
  const id='step' in item?item.step.id:'thought'+i,shared={shown:opened.has(id),onToggle:()=>toggle(id)};
  if('thought' in item)return <Fold key={id} {...shared} label="Thought">{()=><div className="chat-step-thought">{item.thought}</div>}</Fold>;
  return <Fold key={id} {...shared} running={busy(item.step)} label={stepLabel(item.step,mode,background)}>{()=><StepDetail step={item.step} chat={chat}/>}</Fold>;
 };
 if(items.length===1)return <div className="chat-steps">{row(items[0],0)}</div>;
 const open_=mode?steps.filter(step=>!step.end):[],last=open_.at(-1);
 const label=!steps.length?'Thought':last?<>{stepLabel(last,mode,background)}{open_.length>1&&<small>+{open_.length-1} more</small>}</>:steps.length===1?stepLabel(steps[0],mode,background):groupLabel(steps,steps.filter(step=>background.has(step.id)).length);
 // A step that was being read stays open when the next one joins it.
 const shown=choice??(open||opened.size>0);
 return <div className="chat-steps"><Fold shown={shown} onToggle={()=>setChoice(!shown)} running={last?busy(last):steps.length===1&&busy(steps[0])} label={label}>{()=>items.map(row)}</Fold></div>;
}

const states={pending:'Not started',in_progress:'In progress',completed:'Done'};
/** Claude's own task list for the current request. */
export function PlanCard({plan,working}:{plan:PlanRow[];working:boolean}){
 const [all,setAll]=useState(false),done=plan.filter(row=>row.status==='completed').length;
 // Keep the last finished step for context and fold the rest of a long list.
 const earlier=plan.findIndex(row=>row.status!=='completed'),hidden=!all&&plan.length>6?Math.max(0,(earlier<0?plan.length:earlier)-1):0;
 return <section className="chat-plan" aria-label="Progress"><header><span>Progress</span><small>{done} of {plan.length}</small></header><ol>
  {(hidden>0||all&&plan.length>6)&&<li className="chat-plan-more"><button type="button" onClick={()=>setAll(v=>!v)}>{all?'Hide earlier steps':`Show ${hidden} earlier ${hidden===1?'step':'steps'}`}</button></li>}
  {plan.slice(hidden).map((row,i)=>{const stopped=row.status==='in_progress'&&!working;return <li key={hidden+i} className={'is-'+(stopped?'stopped':row.status)}><i aria-hidden="true">{row.status==='completed'&&<Check size={11} strokeWidth={3}/>}</i><span>{row.content}</span><span className="sr-only">{stopped?'Stopped':states[row.status]}</span></li>})}
 </ol></section>;
}

const useNow=(active:boolean)=>{const [now,setNow]=useState(Date.now());useEffect(()=>{if(!active)return;setNow(Date.now());const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer)},[active]);return now};
const agentStates:Record<AgentState,string>={running:'Running',queued:'Queued',done:'Done',failed:'Failed',stopped:'Stopped'};
/** One workflow: name, number of agents, time, and a square per agent. It opens to the agents under their phases. */
export function WorkflowCard({workflow}:{workflow:Workflow}){
 const [open,setOpen]=useState(false),{agents,state}=workflow,running=state==='running',now=useNow(running),since=Date.parse(workflow.since||'');
 const time=running?Number.isFinite(since)?formatElapsed(now-since):'':workflow.ms!==undefined?formatElapsed(workflow.ms):'';
 const count=(wanted:AgentState)=>agents.filter(agent=>agent.state===wanted).length,parts=[`${count('done')} of ${agents.length} ${agents.length===1?'agent':'agents'} done`,...(['running','failed','stopped','queued'] as const).filter(count).map(s=>`${count(s)} ${agentStates[s].toLowerCase()}`)];
 const phases=agentsByPhase(agents),took=(agent:Workflow['agents'][number])=>agent.ms!==undefined?formatElapsed(agent.ms):running&&agent.since&&now>=agent.since?formatElapsed(now-agent.since):'';
 return <section className={'chat-workflow is-'+state} aria-label={'Workflow '+workflow.name}>
  <button type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)}><span className="chat-workflow-name">{workflow.name}</span><ChevronRight size={15} aria-hidden="true"/>
   <span className="chat-workflow-meta"><span>Workflow</span><span>{agents.length} {agents.length===1?'agent':'agents'}</span>{time&&<span>{time}</span>}{['failed','stopped'].includes(state)&&<span>{agentStates[state]}</span>}</span>
   <span className="chat-workflow-cells" role="img" aria-label={agents.length?parts.join(', '):running?'Waiting for agents to start':'No agents ran'}>{agents.map((agent,i)=><i key={i} className={'is-'+agent.state} title={agent.label+' · '+agentStates[agent.state]}/>)}{running&&<i className="is-more" title="More agents may appear"/>}</span></button>
  {open&&<div className="chat-workflow-agents">{!agents.length&&<p>{running?'Waiting for agents to start':'No agents ran'}</p>}{phases.map((phase,i)=><div key={i}>{phase.title&&<h4>{phase.title}</h4>}<ul>{phase.agents.map((agent,j)=><li key={j}><i className={'is-'+agent.state} aria-hidden="true"/><span>{agent.label}</span><small>{agentStates[agent.state]}{took(agent)&&' · '+took(agent)}</small></li>)}</ul></div>)}</div>}
 </section>;
}

/** A short note Claude left between its steps. */
export function StepNote({text}:{text:string}){return <p className="chat-note">{text}</p>}

/** Commands, subagents and workflows that keep running after their step returned. */
export function BackgroundList({rows}:{rows:Background[]}){
 const now=useNow(true);
 return <ul className="chat-background" aria-label="Running in the background">{rows.map(row=>{const since=Date.parse(row.since||''),agents=row.agents;
  return <li key={row.id}><span className="chat-background-dot" aria-hidden="true"/><div><span>{row.label}</span>{agents&&<small>{agents.done} of {agents.total} {agents.total===1?'agent':'agents'} done{agents.running.length>0&&' · running '+agents.running.slice(0,4).join(', ')+(agents.running.length>4?` +${agents.running.length-4}`:'')}</small>}</div>{Number.isFinite(since)&&now>=since&&<time>{formatElapsed(now-since)}</time>}</li>})}</ul>;
}
