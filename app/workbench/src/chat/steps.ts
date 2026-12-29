// Claude's work as it reads in the Claude app: short step lines between its messages, a task list, and what still runs.
import type {RunEvent} from '../state/runs';
import {groupToolEvents} from './toolEvents';

export type Step={id:string;name:string;label:string;doing?:string;ts?:string;end?:string;error?:boolean;at:number};
export type Item={step:Step}|{thought:string};
export type Part={text:string}|{note:string}|{items:Item[]};
export type Row={turn:any;parts:Part[];continued?:boolean};
export type PlanRow={content:string;status:'pending'|'in_progress'|'completed'};
export type Background={id:string;tool_id?:string;kind:string;label:string;since?:string;agents?:{done:number;total:number;running:string[]}};
export type AgentState='running'|'queued'|'done'|'failed'|'stopped';
export type WorkflowAgent={label:string;phase?:string;state:AgentState;since?:number;ms?:number};
export type Workflow={name:string;state:AgentState;since?:string;ms?:number;agents:WorkflowAgent[]};
export type LiveSteps={workflows?:Record<string,Workflow>;supported:boolean;revision?:string;alive?:boolean;working?:boolean;waiting?:boolean;started?:number;busy_since?:number|null;from?:number;turns?:any[];plan?:PlanRow[];background?:Background[]};

const time=(value?:string)=>{const n=Date.parse(value||'');return Number.isFinite(n)?n:undefined};
const finite=(n:number)=>Number.isFinite(n)?n:undefined;
const count=(n:number,one:string,many=one+'s')=>n===1?(/^[aeiou]/.test(one)?'an ':'a ')+one:n+' '+many;

// What a settled group did, and what the status line says while a step of that kind runs.
const kinds:Record<string,{done:(n:number)=>string;now:(n:number)=>string}>={
 command:{done:n=>'ran '+count(n,'command'),now:n=>n>1?`Running ${n} commands`:'Running a command'},
 read:{done:n=>'read '+count(n,'file'),now:n=>n>1?`Reading ${n} files`:'Reading a file'},
 write:{done:n=>'wrote '+count(n,'file'),now:n=>n>1?`Writing ${n} files`:'Writing a file'},
 edit:{done:n=>'made '+count(n,'edit'),now:()=>'Editing a file'},
 search:{done:()=>'searched files',now:()=>'Searching files'},
 page:{done:n=>'read '+count(n,'page'),now:()=>'Reading a page'},
 web:{done:n=>'searched the web'+(n>1?` ${n} times`:''),now:()=>'Searching the web'},
 agent:{done:n=>'ran '+count(n,'subagent'),now:n=>n>1?`Running ${n} subagents`:'Running a subagent'},
 workflow:{done:n=>'ran '+count(n,'workflow'),now:()=>'Running a workflow'},
 skill:{done:n=>'used '+count(n,'skill'),now:()=>'Using a skill'},
 load:{done:()=>'loaded tools',now:()=>'Loading tools'},
 question:{done:n=>'asked '+(n>1?n+' questions':'a question'),now:()=>'Waiting for your answer'},
 browser:{done:()=>'used the browser',now:()=>'Using the browser'},
 computer:{done:()=>'used your computer',now:()=>'Using your computer'},
 file:{done:n=>'sent '+count(n,'file'),now:()=>'Sending a file'},
 tool:{done:n=>'used '+count(n,'tool'),now:()=>'Using a tool'},
};
const names:Record<string,string>={bash:'command',read:'read',notebookread:'read',write:'write',edit:'edit',multiedit:'edit',notebookedit:'edit',grep:'search',glob:'search',
 webfetch:'page',websearch:'web',agent:'agent',task:'agent',workflow:'workflow',skill:'skill',toolsearch:'load',askuserquestion:'question',senduserfile:'file'};
export function stepKind(name:string){
 const known=names[String(name||'').toLowerCase()];
 if(known)return known;
 if(/^mcp__(claude_browser|claude-in-chrome|.*playwright)/i.test(name))return 'browser';
 return /^mcp__computer-use__/.test(name)?'computer':'tool';
}
const capital=(text:string)=>text&&text[0].toUpperCase()+text.slice(1);
export function groupLabel(steps:Step[],still=0){
 const cut=steps.filter(s=>!s.end).length;
 const counts=new Map<string,number>();
 for(const step of steps)counts.set(stepKind(step.name),(counts.get(stepKind(step.name))||0)+1);
 const phrases=[...counts].map(([kind,n])=>kinds[kind].done(n)),failed=steps.filter(s=>s.error).length;
 const shown=phrases.length>4?[...phrases.slice(0,3),'and more']:phrases;
 return capital(shown.join(', '))+(failed?` · ${failed} failed`:'')+(still?` · ${still} still running`:'')+(cut?` · ${cut} not finished`:'');
}
/** One line for the work in progress: the kind that is running, reads and searches last because they are brief. */
export function runningLabel(open:{name:string;ts?:string}[]){
 if(!open.length)return undefined;
 const lead=open.find(s=>!['read','search','load'].includes(stepKind(s.name)))||open[0],kind=stepKind(lead.name),same=open.filter(s=>stepKind(s.name)===kind);
 return {label:kinds[kind].now(same.length),since:Math.min(...same.map(s=>time(s.ts)??Infinity))};
}

// The step's place in its turn is an offset on a boundary between two messages, so Markdown is never cut.
export function turnParts(turn:any):Part[]{
 const text=String(turn.text||''),parts:Part[]=[];let from=0;
 const say=(to:number)=>{const said=text.slice(from,to).trim();if(said)parts.push({text:said});from=Math.max(from,to)};
 for(const step of (turn.steps||[]) as Step[]){
  if(step.at>from)say(step.at);
  const last=parts.at(-1);
  if(last&&'items' in last)last.items.push({step});else parts.push({items:[{step}]});
 }
 say(text.length);
 return parts;
}
export const NOTE=600;
/** Turns as drawn. Folded reasoning joins the steps around it; hidden reasoning leaves only its steps. */
export function chatRows(turns:any[],thinking:string):Row[]{
 const rows:Row[]=[];
 const attach=(row:Row,parts:Part[])=>{for(const part of parts){const last=row.parts.at(-1);if('items' in part&&last&&'items' in last)last.items.push(...part.items);else row.parts.push('items' in part?{items:[...part.items]}:part)}};
 for(const turn of turns){
  const parts=turnParts(turn);
  if(turn.channel==='analysis'&&thinking!=='expanded'){
   // Newer models think in short notes written for the reader: those are shown. Long reasoning stays folded.
   const kept=parts.flatMap((part):Part[]=>!('text' in part)?[part]:thinking!=='collapsed'?[]:part.text.length<=NOTE?[{note:part.text}]:[{items:[{thought:part.text}]}]);
   if(!kept.length)continue;
   const last=rows.at(-1);
   if(last)attach(last,kept);else {const row:Row={turn:{role:'assistant',ts:turn.ts},parts:[]};attach(row,kept);rows.push(row)}
   continue;
  }
  const last=rows.at(-1);
  rows.push({turn,parts,...(last&&turn.role==='assistant'&&last.turn.role==='assistant'&&!turn.channel&&!last.turn.channel?{continued:true}:{})});
 }
 return rows;
}
/** A workflow has a card of its own between the steps before and after it. */
export function splitWorkflows(items:Item[],workflows?:Record<string,Workflow>):({items:Item[]}|{workflow:Workflow;id:string})[]{
 const out:({items:Item[]}|{workflow:Workflow;id:string})[]=[];
 for(const item of items){
  const id='step' in item?item.step.id:'',workflow=workflows?.[id],last=out.at(-1);
  if(workflow)out.push({workflow,id});else if(last&&'items' in last)last.items.push(item);else out.push({items:[item]});
 }
 return out;
}
/** Agents under their phases, in the order the phases began. */
export function agentsByPhase(agents:WorkflowAgent[]){
 const phases=new Map<string,WorkflowAgent[]>();
 for(const agent of agents)phases.set(agent.phase||'',[...(phases.get(agent.phase||'')||[]),agent]);
 return [...phases].map(([title,agents])=>({title,agents}));
}
/** The transcript read live is the whole chat. The archive's copy, which can be older or shorter, is never mixed into it. */
export function withLiveTurns(saved:any[],live?:LiveSteps){return live?.supported&&live.turns?.length?live.turns:saved}
export function mergeLive(held:LiveSteps|undefined,value:LiveSteps):LiveSteps{
 // Between changes of the transcript only workflows that still move are sent.
 if(value.supported&&!value.turns)return {...held,...value,workflows:{...held?.workflows,...value.workflows}};
 return value.from&&held?.turns?{...value,turns:[...held.turns.slice(0,value.from),...(value.turns||[])]}:value;
}
/** Where the current request starts. Nothing before it changes any more. */
export function currentFrom(turns:any[]){for(let i=turns.length-1;i>=0;i--)if(turns[i].role==='user'&&!turns[i].steer)return i;return 0}
// The archive keeps a message as the agent got it: with the earlier conversation before it, or a list of files after it.
const asSent=(text:string)=>(text.startsWith('Continue work handed off from ')?text.split('\n</context>\n\nCurrent user request:\n').at(-1)!:text).replace(/\n\nAttached local files \(read these paths using file tools\):\n[\s\S]*?(?=\n\n|$)/g,'').trim();
const stamps=new WeakMap<object,number>();
const stamp=(turn:any)=>{let at=stamps.get(turn);if(at===undefined)stamps.set(turn,at=time(turn.ts)??NaN);return at};
const apart=(a:any,b:any)=>Math.abs(stamp(a)-stamp(b));
const isRequest=(turn:any)=>turn.role==='user'&&!turn.steer;
/** The archive's number for a turn on screen, or -1 when it does not hold that turn yet: a fork cuts the archive there. */
export function savedTurn(saved:any[],turns:any[],turn:any):number{
 const at=turns.indexOf(turn),there=saved[at];
 if(turns===saved||there&&there.ts&&there.ts===turn.ts&&there.role===turn.role&&there.text===turn.text)return at;
 const same=(a:any,b:any)=>a.role===b.role&&(a.channel||'')===(b.channel||'');
 const alike=(a:any,b:any)=>same(a,b)&&(a.text===b.text||a.role==='user'&&asSent(String(a.text||''))===asSent(String(b.text||'')));
 const nearest=(rows:any[],to:any)=>rows.reduce((best,row)=>!best||apart(row,to)<apart(best,to)?row:best,undefined as any);
 if(turn.role==='user'){
  // The same words are often sent twice, so the time decides, and each saved message stands for one on screen.
  const found=nearest(saved.filter(other=>apart(other,turn)<=60000&&alike(other,turn)),turn);
  return found&&nearest(turns.filter(other=>alike(other,found)),found)===turn?saved.indexOf(found):-1;
 }
 let from=at;while(from>=0&&!isRequest(turns[from]))from--;
 const start=from<0?-1:savedTurn(saved,turns,turns[from]);if(from>=0&&start<0)return -1;
 const until=(rows:any[],i:number)=>{let end=i+1;while(end<rows.length&&!isRequest(rows[end]))end++;return end};
 const reply=saved.slice(start+1,until(saved,start)),exact=nearest(reply.filter(other=>alike(other,turn)),turn);
 if(exact)return nearest(turns.slice(from+1,until(turns,from)).filter(other=>alike(other,exact)),exact)===turn?saved.indexOf(exact):-1;
 // After its own run Library saves only the last part of a reply, until the archive is refreshed. That copy is
 // stamped when the run closes, so an earlier one is an older state of the chat.
 const last=reply.at(-1);
 return last&&last.text&&same(last,turn)&&stamp(last)>=stamp(turn)-2000&&at===until(turns,from)-1&&String(turn.text||'').endsWith(last.text)?saved.indexOf(last):-1;
}
/** Steps of the current request without a result. One recorded before the process began was cut off with an earlier one. */
export function openSteps(turns:any[],started=0):Step[]{
 return turns.slice(currentFrom(turns)).flatMap(turn=>(turn.steps||[]) as Step[]).filter(step=>!step.end&&(time(step.ts)??0)>=started-5000);
}
const lastMoment=(turns:any[])=>{const turn=turns.at(-1);return turn&&Math.max(...[turn.ts,...(turn.steps||[]).map((s:Step)=>s.end||s.ts)].map(v=>time(v)??0))||undefined};

const backgroundNames:Record<string,string>={command:'background command',agent:'subagent',workflow:'workflow',monitor:'monitor',task:'background task'};
export function backgroundLabel(rows:Background[]){
 const counts=new Map<string,number>();
 for(const row of rows)counts.set(row.kind,(counts.get(row.kind)||0)+1);
 return [...counts].map(([kind,n])=>`${n} ${backgroundNames[kind]||backgroundNames.task}${n===1?'':'s'}`).join(', ')+' running';
}
/** Reasoning still streaming: what the transcript already shows is not repeated below it. */
export function unrecordedThinking(turns:any[],thinking:string){
 const flat=(text:string)=>text.replace(/\s+/g,''),saved=flat(turns.filter(t=>t.channel==='analysis').map(t=>t.text||'').join(''));
 return saved?thinking.split(/\n\s*\n/).filter(part=>!saved.includes(flat(part))).join('\n\n').trim():thinking;
}

// What Claude is composing right now: a tool call it has not finished writing, or a thought and its words so far.
const writes:Record<string,string>={command:'Writing a command',write:'Writing a file',edit:'Writing an edit',agent:'Briefing a subagent',workflow:'Writing a workflow'};
export function composing(events:RunEvent[]):{label:string;since?:number;detail?:string}|undefined{
 // Read back to the newest block that has not ended. An earlier call of the same message can run and return meanwhile.
 let words='',arguing=false;const ended=new Set<number>();
 for(let i=events.length-1;i>=0;i--){
  const {event,data,ts}=events[i],native=data?.event;
  if(['start','steered','done'].includes(event))return undefined;
  if(event!=='provider_event'||native?.parent_tool_use_id)continue;
  if(native?.type==='result')return undefined;
  if(native?.type!=='stream_event')continue;
  const body=native.event||{};
  if(['message_start','message_delta','message_stop'].includes(body.type))return undefined;
  if(body.type==='content_block_stop')ended.add(body.index);
  if(body.type==='content_block_delta'&&!ended.has(body.index)){if(body.delta?.type==='thinking_delta')words=(body.delta.thinking||'')+words;if(body.delta?.type==='input_json_delta')arguing=true}
  if(body.type!=='content_block_start'||ended.has(body.index))continue;
  const block=body.content_block||{};
  if(block.type==='tool_use')return {label:writes[stepKind(block.name)]||'Preparing the next step',since:time(ts)};
  return block.type==='thinking'?{label:'Thinking',since:time(ts),detail:firstWords((block.thinking||'')+words)}:undefined;
 }
 // A very long call: only its newest pieces are kept, so its name and start are gone.
 return arguing?{label:'Preparing the next step'}:undefined;
}
const firstWords=(text:string)=>{const said=text.trim().split(/\n/)[0];return !said||text.length>NOTE?undefined:said.length<=140?said:said.slice(0,139).trimEnd()+'…'};
// What the provider last said about its turn, and when the present stretch of work began.
function turnState(events:RunEvent[]){
 let state='',since:number|undefined,retry='';
 for(const {event,data,ts} of events){
  const native=data?.event,own=!native?.parent_tool_use_id&&!data?.parent_tool_use_id;
  if(event==='provider_event'&&own&&native?.type==='system'&&native.subtype==='api_retry'){retry=`Claude is not answering, retrying${native.attempt?` (${native.attempt}${native.max_retries?' of '+native.max_retries:''})`:''}`;since=time(ts);continue}
  if(event==='provider_event'&&own&&['stream_event','assistant','result'].includes(native?.type))retry='';
  if(event==='start'||event==='steered'||event==='tool_result'&&own){state='working';since=time(ts)}
  else if(event==='provider_event'&&own&&native?.type==='result')state=native.subtype==='success'&&!native.is_error?'ended':'failed';
  else if(event==='delta'||event==='tool'&&own||event==='provider_event'&&own&&['stream_event','assistant','user'].includes(native?.type)){if(state==='ended'||state==='failed')since=time(ts);state='working'}
 }
 return {state,since,retry,writing:events.at(-1)?.event==='delta'};
}
const quiet=(name:any)=>/^(mcp__\w+__update_plan|TodoWrite|Task(Create|Update|List|Get))$/.test(String(name||''));
const said=(value:any)=>typeof value==='string'&&value.trim()?value.trim().replace(/\s+/g,' ').slice(0,140):undefined;
const generic=/^(Working|Thinking|Responding|Editing|Gathering information|Running (command|tool|subagent|skill:.*)|Background task running|\d+ background tasks running)$/;
/** The status line under a Claude chat, or undefined to keep Library's own wording (waiting, stalled, failed, finished…). */
export function claudeStatus({phase,running,events,live,notes=true}:{phase:string;running:boolean;events:RunEvent[];live?:LiveSteps;notes?:boolean}):{label:string;detail?:string;since?:number;ended?:boolean;background?:boolean}|undefined{
 const background=live?.background||[],still=background.length?{label:backgroundLabel(background),since:finite(Math.min(...background.map(row=>time(row.since)??Infinity))),background:true}:undefined;
 if(!running){
  if(live?.waiting)return undefined;
  if(!live?.supported||!live.working)return /^(Failed|Stopped)$/.test(phase)?undefined:still;
  // A chat run elsewhere is read from its transcript.
  const open=openSteps(live.turns||[],live.started),now=runningLabel(open);
  return now?{label:now.label,since:finite(now.since),detail:open.length===1?open[0].doing:undefined}:{label:'Thinking',since:finite(Math.max(lastMoment(live.turns||[])??0,live.busy_since||0)||NaN)};
 }
 if(!generic.test(phase))return undefined;
 // Library's own run reports a step the moment it starts.
 const rows=groupToolEvents(events),known=new Set(rows.flatMap(row=>[row.call?.data?.id,...row.results.map(r=>r.data?.tool_use_id)]).filter(Boolean));
 const called=rows.filter(row=>row.call&&!row.results.length&&!row.call.data?.parent_tool_use_id&&!quiet(row.call.data?.name)).map(row=>({id:row.call!.data?.id,name:String(row.call!.data?.name||''),ts:row.call!.ts,said:row.call!.data?.input?.description}));
 // Of a very long run only the newest events are kept: an older call that still runs is in the transcript.
 const written=openSteps(live?.turns||[],live?.started),open=[...written.filter(step=>!known.has(step.id)).map(step=>({id:step.id,name:step.name,ts:step.ts,said:step.doing})),...called];
 const now=runningLabel(open);
 // One step is named in Claude's own words, from the transcript or, a moment earlier, from the call itself.
 if(now)return {label:now.label,since:finite(now.since),detail:open.length===1?written.find(step=>step.id===open[0].id)?.doing||said(open[0].said):undefined};
 const {state,since,writing,retry}=turnState(events);
 if(/background task/i.test(phase)&&state!=='working')return still;
 // The provider reports the end of a turn a few seconds before Library closes the run.
 if(state==='ended')return still||{label:'Finished',ended:true};
 if(retry)return {label:retry,since};
 const draft=composing(events);
 return draft?{...draft,detail:notes?draft.detail:undefined}:{label:phase==='Responding'||writing?'Writing':'Thinking',since};
}
