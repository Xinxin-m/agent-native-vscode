import type {RunEvent} from '../state/runs';
import {groupToolEvents} from './toolEvents';
import {recordedOutputContains} from './recordedOutput';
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
 return {tools:groupToolEvents(events),thinking:runThinking(events,rootId),answer:unrecordedOutput(turns,events,output,runStart)};
}
// Match saved text, never cut deltas at a transcript timestamp: provider timestamps and delivery times differ,
// and reasoning can be recorded while an answer is still streaming. Keep the snapshot when events are paginated.
function unrecordedOutput(turns:any[],events:RunEvent[],output:string,runStart?:string){
 if(!output||recordedOutputContains(turns,output))return '';
 const since=Date.parse(runStart||events.find(e=>e.event==='delta')?.ts||'');
 const lastUser=turns.map(t=>t.role).lastIndexOf('user');
 const replies=turns.filter((t,i)=>t.role==='assistant'&&t.channel!=='analysis'&&
  (Number.isFinite(since)?!(Date.parse(t.ts||'')<since-1000):i>lastUser));
 // Index non-whitespace characters back to their original offsets so Markdown is never reformatted.
 const chars=[...output.matchAll(/\S/g)],compact=chars.map(c=>c[0]).join('');let consumed=0;
 // Match paragraph by paragraph: the run text can skip progress lines the index keeps between tool calls.
 const saved=replies.flatMap(t=>String(t.text||'').split(/\n\s*\n/)).map(p=>p.replace(/\s/g,'')).filter(Boolean);
 for(const paragraph of saved){
  const rest=compact.slice(consumed);
  if(!rest)return '';
  if(rest.startsWith(paragraph))consumed+=paragraph.length;
  // The index may already contain the completed version of the message whose deltas are still arriving.
  else if(paragraph.startsWith(rest))return '';
 }
 if(consumed===compact.length)return '';
 return consumed?output.slice(chars[consumed-1].index!+1):output;
}
// Where a sent prompt sits in the run's event order: the receipt that shows the agent read it, the queue event that
// delivered it at a turn end, or the start for the message that began the run. Not read yet: after all text so far.
const promptSeq=(s:any):number=>s.receiptSeq??s.queueSeq??(['steer','queue'].includes(s.operation)?Infinity:-1);
// The live answer as text and her prompts in event order, so a steered prompt sits where the indexed transcript will
// put it. Null when the streamed deltas do not add up to the shown answer (events cut off, or a different final text).
export function liveSegments(events:RunEvent[],answer:string,prompts:any[]){
 if(!answer)return null;
 // The answer is the text of the newest deltas: the whole run, or only what the transcript has not recorded yet.
 const all=events.filter(e=>e.event==='delta');let from=all.length,length=0;
 while(from>0&&length<answer.length)length+=String(all[--from].data?.text||'').length;
 const deltas=all.slice(from);if(deltas.map(e=>e.data?.text||'').join('')!==answer)return null;
 const order=prompts.map((p,i)=>({i,seq:promptSeq(p)})).sort((a,b)=>a.seq-b.seq||a.i-b.i);
 const parts:({text:string}|{prompt:number})[]=[];let next=0,text='';
 const flush=(seq:number)=>{while(next<order.length&&order[next].seq<seq){if(text)parts.push({text});text='';parts.push({prompt:order[next++].i})}};
 for(const d of deltas){flush(d.seq);text+=d.data?.text||''}
 flush(Infinity);if(text)parts.push({text});
 while(next<order.length)parts.push({prompt:order[next++].i});
 return parts;
}
