"use strict";
(function(root){
 const normalized=text=>String(text||'').replace(/\s+/g,' ').trim();
 function appendRecovery(current,message){if(!message||current===message)return current;return current?current+'\n\n'+message:message;}
 // Consume transcript turns once, bounded by the send time so an old identical prompt cannot hide a new one.
 function unrecorded(turns,messages,runStart){const used=new Set();return messages.filter(message=>{const sent=Date.parse(message.sentAt||''),from=Number.isFinite(sent)?sent-60000:runStart-1000;const i=turns.findIndex((turn,j)=>!used.has(j)&&turn.role==='user'&&(normalized(turn.text)===normalized(message.text)||(message.claudeRunPrompt&&normalized(String(turn.text||'').replace(/^\s*\/compact[^\S\r\n]*\r?\n/,''))===normalized(message.text)))&&!(Date.parse(turn.ts)<from));if(i<0)return true;used.add(i);return false;});}
 // What the run received after its prompt, in order, one entry per message: direct steers, queued
 // messages sent with Steer now (queue event and receipt are one message) and queued messages
 // delivered at a turn end. Same rule as web/sent-echo.js.
 function sentFromEvents(events){
  const out=[],delivered=new Set(),listed=new Map();
  // A steer change from the broker before 2026-11-23 16:34 names only the item id; an earlier queue list has the item.
  for(const e of events||[]){const change=e.event==='queue'&&e.data?.change,item=change&&(change.item||listed.get(change.item_id));
   if(e.event==='queue')for(const listedItem of e.data?.items||[])listed.set(listedItem.id,listedItem);
   if(e.event==='steered'&&e.data?.message){const queued=out.find(o=>o.queued&&!o.receipt&&normalized(o.text)===normalized(e.data.message));if(queued)queued.receipt=true;else out.push({text:e.data.message,sentAt:e.ts||e.data.at,receipt:true,direct:Boolean(e.data.request_id)});}
   else if(item?.text&&(change.state==='steered'||change.action==='steer')){const early=out.find(o=>o.receipt&&!o.direct&&!o.queued&&normalized(o.text)===normalized(item.text));if(early)early.queued=true;else out.push({text:item.text,sentAt:item.updated_at||e.ts,queued:true});}
   else if(item?.text&&(change.state==='delivered'||change.action==='delivered')&&!delivered.has(item.id)){delivered.add(item.id);out.push({text:item.text,sentAt:item.updated_at||e.ts});}
  }
  return out.map(({text,sentAt})=>({text,sentAt}));
 }
 // One status per queued message: Sending, Queued (with when it goes) or Not delivered.
 function queueLabel(item,held,phase){
  if(item.state==='failed')return 'Not delivered'+(item.error?': '+item.error:'');
  if(item.state==='delivering'||item.state==='sending')return 'Sending…';
  return held?'Queued · no agent is running':phase==='background'?'Queued · sends when the background work ends':'Queued · sends when this turn ends';
 }
 const compact = (text) => text.replace(/\s/g, '');
 const paragraphs = /\r?\n[^\S\r\n]*\r?\n/;

 // Older harnesses copied internal thread-routing forms into assistant replies.
 function displayAssistantText(text) {
  return text.replace(/^(?:New-thread|Thread) question \([0-9a-f]{8}\):[^\r\n]*(?:\r?\n|$)/gm, '');
 }

 function unrecordedOutput(turns, output, since = NaN) {
  output = displayAssistantText(output);
  if (!output) return '';
  let lastUser = turns.length - 1;
  while (lastUser >= 0 && turns[lastUser].role !== 'user') lastUser--;
  const replies = turns.filter((turn, i) =>
   turn.role === 'assistant' && turn.channel !== 'analysis' && !turn.error &&
   (Number.isFinite(since) ? !(Date.parse(turn.ts || '') < since - 1000) : i > lastUser)
  );

  // Track offsets in the original text to keep Markdown indentation and line breaks intact.
  const chars = [...output.matchAll(/\S/g)];
  const text = chars.map(char => char[0]).join('');
  const remaining = [];
  let consumed = 0;
  for (const reply of replies) {
   const saved = displayAssistantText(reply.text || '').split(paragraphs).map(compact).filter(Boolean);
   const before = consumed;
   for (const paragraph of saved) {
    const tail = text.slice(consumed);
    if (tail.startsWith(paragraph)) consumed += paragraph.length;
    // The transcript can already have the completed version of a streaming paragraph.
    else if (paragraph.startsWith(tail)) return '';
   }
   if (consumed > before) remaining.length = 0;
   else if (saved.length) remaining.push(saved.join(''));
  }
  if (consumed === text.length) return '';

  // A broker snapshot can contain progress the transcript never records. Past a gap,
  // remove only whole saved replies at paragraph boundaries, in order and once each.
  const boundaries = new Set([0]);
  let offset = 0;
  for (const paragraph of output.split(paragraphs)) {
   offset += compact(paragraph).length;
   boundaries.add(offset);
  }
  const after = (index) => index ? chars[index - 1].index + 1 : 0;
  let kept = '', next = consumed;
  for (const reply of remaining) {
   let start = text.indexOf(reply, next);
   while (start !== -1 && (!boundaries.has(start) || !boundaries.has(start + reply.length))) {
    start = text.indexOf(reply, start + 1);
   }
   if (start === -1) continue;
   kept += output.slice(after(next), after(start));
   next = start + reply.length;
  }
  return kept + output.slice(after(next));
 }
 function historyTurns(state){
  const rs=state.run,events=rs?.events||[],turns=[...(state.chat?.turns||[])],run=rs?.run||{};
  const since=Date.parse(run.created_at||run.started_at||events.find(e=>e.event==='delta')?.ts||'');
  const messages=[];
  if(run.message)messages.push({text:run.message,sentAt:run.created_at||run.started_at,claudeRunPrompt:run.provider==='claude'});
  messages.push(...sentFromEvents(events));
  for(const message of unrecorded(turns,messages,Date.parse(run.created_at||run.started_at||'')||0))turns.push({role:'user',text:message.text});
  for(const message of state.steers||[])turns.push({role:'user',text:message.message,label:message.label});
  const output=typeof run.text==='string'?run.text:String([...events].reverse().find(e=>e.event==='done')?.data?.text||run.output||events.filter(e=>e.event==='delta').map(e=>e.data?.text||'').join('')||'');
  const answer=unrecordedOutput(state.chat?.turns||[],output,since);
  if(answer.trim())turns.push({role:'assistant',text:answer});
  return turns.flatMap(turn => {
   if (turn.role !== 'assistant' || !turn.text) return [turn];
   const text = displayAssistantText(turn.text);
   return text.trim() || turn.attachments?.length ? [{...turn,text}] : [];
  });
 }
 const api={appendRecovery,normalized,unrecorded,historyTurns,sentFromEvents,queueLabel};if(typeof module==='object')module.exports=api;else root.LibraryState=api;
})(globalThis);
