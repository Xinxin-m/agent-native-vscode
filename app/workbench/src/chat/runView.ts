import type {RunEvent} from '../state/runs';
import {groupToolEvents} from './toolEvents';
import {unrecordedOutput} from './recordedOutput';
// Reasoning the provider streamed: Claude thinking blocks or Codex reasoning summaries.
export function runThinking(events:RunEvent[],rootId?:string){
 const blocks=new Map();
 let claudeId='',anonymous=0;
 for(const entry of events){
  if(entry.event!=='provider_event')continue;
  const ev=entry.data?.event||{},params=ev.params||{},body=ev.type==='stream_event'?ev.event:ev;
  if(ev.parent_tool_use_id||(rootId&&params.threadId&&params.threadId!==rootId))continue;
  if(body?.type==='message_start')claudeId=body.message?.id||'stream-'+(++anonymous);
  if(body?.type==='content_block_delta'&&body.delta?.type==='thinking_delta'){
   const key='claude:'+claudeId+':'+(body.index||0);
   blocks.set(key,(blocks.get(key)||'')+(body.delta.thinking||''));
  }
  if(ev.type==='assistant'&&Array.isArray(ev.message?.content)){
   ev.message.content.forEach((block,index)=>{
    if(block.type==='thinking'&&block.thinking)blocks.set('claude:'+(ev.message.id||claudeId)+':'+index,block.thinking);
   });
  }
  const key='codex:'+(params.itemId||params.item?.id||'current');
  if(ev.method==='item/reasoning/summaryTextDelta'){
   const parts=blocks.get(key)||[];
   const i=params.summaryIndex||0;
   parts[i]=(parts[i]||'')+(params.delta||'');blocks.set(key,parts);
  }
  if(ev.method==='item/completed'&&params.item?.type==='reasoning'){
   const summary=(params.item.summary||[]).map(part=>typeof part==='string'?part:part?.text||'').filter(Boolean);
   if(summary.length)blocks.set(key,summary);
  }
 }
 return Array.from(blocks.values(),value=>Array.isArray(value)?value.join('\n\n'):value).filter(Boolean).join('\n\n').trim();
}
// Codex can stream a message and then accept a steer before sending item/completed.
// The journal still has the text even when the broker snapshot and native history omit it.
export function mergeCodexMessages(turns:any[],events:RunEvent[],rootId?:string,runStart?:string){
 const items=new Map<string,{text:string;ts?:string;channel?:string;completed?:boolean}>();
 for(const entry of events){
  if(entry.event==='delta'&&entry.data?.item_id){
   const item=items.get(entry.data.item_id);
   if(item&&!item.completed)item.text+=entry.data.text||'';
   continue;
  }
  if(entry.event!=='provider_event')continue;
  const event=entry.data?.event,params=event?.params,record=params?.item;
  if(!['item/started','item/completed'].includes(event?.method)||record?.type!=='agentMessage'||!record.id||
     (rootId&&params.threadId!==rootId))continue;
  const item=items.get(record.id)||{text:'',ts:entry.ts};
  if(record.phase)item.channel=record.phase;
  if(event.method==='item/completed'){
   if(record.text)item.text=record.text;
   item.completed=true;
  }
  items.set(record.id,item);
 }
 if(!items.size)return turns;
 const normalize=(text:string)=>text.replace(/\s+/g,'').trim(),start=Date.parse(runStart||'');
 const indexed=turns.filter(turn=>turn.role==='assistant'&&turn.channel!=='analysis'&&
  !(Date.parse(turn.ts||'')<start-1000)).map(turn=>{
   // The index joins consecutive messages of the same channel with a blank line.
   const boundaries=new Set([0]);
   let text='';
   for(const paragraph of String(turn.text||'').split(/\r?\n\r?\n/)){
    text+=normalize(paragraph);
    boundaries.add(text.length);
   }
   return {channel:turn.channel,text,boundaries,consumed:0};
  });
 const merged=turns.slice();
 for(const item of items.values()){
  const text=normalize(item.text);
  if(!text)continue;
  const matched=indexed.some(saved=>{
   if(item.channel&&saved.channel&&saved.channel!==item.channel)return false;
   for(const from of saved.boundaries){
    if(from<saved.consumed||!saved.text.startsWith(text,from))continue;
    const end=from+text.length;
    if(item.completed&&!saved.boundaries.has(end))continue;
    saved.consumed=end;
    return true;
   }
   return false;
  });
  if(matched)continue;
  const time=Date.parse(item.ts||'');
  const next=merged.findIndex(turn=>Date.parse(turn.ts||'')>time);
  merged.splice(next<0?merged.length:next,0,{role:'assistant',text:item.text.trim(),channel:item.channel,ts:item.ts});
 }
 return merged;
}

// What a run adds below the transcript. Tool calls fold into one group; the answer is never inside it.
export function runView(turns:any[],events:RunEvent[],output:string,runStart?:string,rootId?:string){
 const since=Date.parse(runStart||events.find(e=>e.event==='delta')?.ts||'');
 return {tools:groupToolEvents(events),thinking:runThinking(events,rootId),answer:unrecordedOutput(turns,output,since)};
}
// Where a sent prompt sits in the run's event order: the last event before she sent it, the queue event that delivered
// it at a turn end, or the start for the message that began the run. The receipt can come minutes after she sent it.
function promptSeq(s:any,events:RunEvent[]):number{
 if(!['steer','queue'].includes(s.operation))return -1;
 if(s.resend)return Infinity;
 if(s.queueSeq!==undefined)return s.queueSeq;
 const at=s.steerSeq??s.cursor,sent=Date.parse(s.sentAt||'');
 if(at!==undefined)return at;
 if(Number.isFinite(sent)&&events.some(e=>Date.parse(e.ts||'')>sent))return events.reduce((seq,e)=>Date.parse(e.ts||'')<=sent?Math.max(seq,e.seq):seq,-1);
 return s.receiptSeq??Infinity;
}
export function lastPromptSeq(events:RunEvent[],prompts:any[]){
 const seqs=prompts.map(p=>promptSeq(p,events)).filter(seq=>seq>=0);
 return seqs.length?Math.max(...seqs):undefined;
}
// How much of the live text stays above a prompt sent now: up to the last whole paragraph, never inside a code block.
function paragraphEnd(text:string){
 for(let at=text.lastIndexOf('\n\n');at>=0;at=at?text.lastIndexOf('\n\n',at-1):-1)if(text.slice(0,at).split('```').length%2)return at+2;
 return 0;
}
// The live answer as text and her prompts in event order, so a steered prompt sits where the indexed transcript will
// put it. Null when the streamed deltas do not add up to the shown answer (events cut off, or a different final text).
export function liveSegments(events:RunEvent[],answer:string,prompts:any[]){
 if(!answer)return null;
 // The answer is the text of the newest deltas: the whole run, or only what the transcript has not recorded yet.
 const all=events.filter(e=>e.event==='delta');let from=all.length,length=0;
 while(from>0&&length<answer.length)length+=String(all[--from].data?.text||'').length;
 const deltas=all.slice(from);if(deltas.map(e=>e.data?.text||'').join('')!==answer)return null;
 const order=prompts.map((p,i)=>({i,seq:promptSeq(p,events)})).sort((a,b)=>a.seq-b.seq||a.i-b.i);
 // A provider message ends at its stop event, or when the next text belongs to another item.
 const stops=events.filter(e=>e.event==='tool'||(e.event==='provider_event'&&e.data?.event?.event?.type==='content_block_stop')).map(e=>e.seq);
 const parts:({text:string}|{prompt:number})[]=[];let next=0,text='';
 const flush=(d?:RunEvent,last?:RunEvent)=>{while(next<order.length&&order[next].seq<(d?.seq??Infinity)){
  const whole=!d||!last||/^\n\n/.test(d.data?.text||'')||/\n\n$/.test(text)||last.data?.item_id!==d.data?.item_id||stops.some(seq=>seq>last.seq&&seq<d.seq);
  const end=whole?text.length:paragraphEnd(text);
  if(end)parts.push({text:text.slice(0,end)});text=text.slice(end);parts.push({prompt:order[next++].i})}};
 deltas.forEach((d,i)=>{flush(d,deltas[i-1]);text+=d.data?.text||''});
 flush();if(text)parts.push({text});
 while(next<order.length)parts.push({prompt:order[next++].i});
 return parts;
}
