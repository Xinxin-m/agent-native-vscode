import {describe,it,expect} from 'vitest';
import {runView,runThinking,liveSegments,lastPromptSeq,mergeCodexMessages} from './runView';
import {submittedMessages} from './sharedRuns';
import {runOutput} from '../state/runs';
const e=(seq:number,event:string,data:any)=>({seq,event,data});
const answerOf=(events:any[],turns:any[]=[{role:'user',text:'go'}])=>runView(turns,events,runOutput({id:'r',run:{status:'completed'},events,cursor:0} as any));
describe('final answer stays outside the folded tool group',()=>{
 it('preserves Markdown indentation after a recorded prefix',()=>{
  const turns=[{role:'user',text:'go'},{role:'assistant',text:'Progress.'}];
  expect(runView(turns,[],'Progress.\n\n    code()').answer).toBe('\n\n    code()');
 });
 it('does not match an older run before a new identical reply',()=>{
  const turns=[{role:'user',text:'before'},{role:'assistant',text:'Repeated reply.',ts:'2026-11-24T09:00:00Z'},{role:'user',text:'again'}];
  expect(runView(turns,[],'Repeated reply.','2026-11-24T10:00:00Z').answer).toBe('Repeated reply.');
 });
 it('does not cut a new answer at the timestamp of recorded reasoning',()=>{
  const events=[{...e(1,'delta',{text:'The complete '}),ts:'2026-11-24T10:00:01Z'},{...e(2,'delta',{text:'answer.'}),ts:'2026-11-24T10:00:03Z'}];
  const turns=[{role:'user',text:'go'},{role:'assistant',channel:'analysis',text:'Check first.',ts:'2026-11-24T10:00:02Z'}];
  expect(runView(turns,events,'The complete answer.').answer).toBe('The complete answer.');
 });
 it('deduplicates completed progress across a steer without leaving its delayed stream tail',()=>{
  const events=[{...e(1,'delta',{text:'Earlier progress.\n\n'}),ts:'2026-11-24T10:00:01Z'},e(2,'steered',{message:'Also B'}),{...e(3,'delta',{text:'Full progress. '}),ts:'2026-11-24T10:00:03Z'},{...e(4,'delta',{text:'The last sentence.'}),ts:'2026-11-24T10:00:05Z'}];
  const turns=[{role:'user',text:'go'},{role:'assistant',text:'Earlier progress.',ts:'2026-11-24T10:00:01Z'},{role:'user',text:'Also B'},{role:'assistant',channel:'commentary',text:'Full progress. The last sentence.',ts:'2026-11-24T10:00:04Z'}];
  expect(runView(turns,events,'Earlier progress.\n\nFull progress. The last sentence.').answer).toBe('');
 });
 it('keeps a full snapshot answer when its deltas have fallen out of the event window',()=>{
  const turns=[{role:'assistant',channel:'commentary',text:'Still working.',ts:'2026-11-24T10:00:04Z'}];
  const events=[{...e(1,'delta',{text:'Old activity.'}),ts:'2026-11-24T10:00:01Z'}];
  expect(runView(turns,events,'The full saved answer.').answer).toBe('The full saved answer.');
 });
 it('shows the answer when the run ends with a tool group followed by the answer',()=>{
  const view=answerOf([e(1,'tool',{id:'a',name:'Bash'}),e(2,'tool_result',{tool_use_id:'a'}),e(3,'tool',{id:'b',name:'Read'}),e(4,'tool_result',{tool_use_id:'b'}),e(5,'delta',{text:'The answer.'}),e(6,'done',{status:'completed',text:'The answer.'})]);
  expect(view.tools).toHaveLength(2);expect(view.answer).toBe('The answer.');
  expect(view.tools.flatMap(r=>[r.call,...r.results]).some(x=>x?.event==='delta')).toBe(false);
 });
 it('shows the answer when trailing tool output follows it',()=>{
  const view=answerOf([e(1,'delta',{text:'The answer.'}),e(2,'tool',{id:'a',name:'Bash'}),e(3,'tool_result',{tool_use_id:'a'}),e(4,'done',{status:'completed'})]);
  expect(view.tools).toHaveLength(1);expect(view.answer).toBe('The answer.');
 });
 it('leaves the answer to the transcript once it is recorded there',()=>{
  const turns=[{role:'user',text:'go'},{role:'assistant',text:'The answer.'}];
  expect(answerOf([e(1,'tool',{id:'a',name:'Bash'}),e(2,'tool_result',{tool_use_id:'a'}),e(3,'delta',{text:'The answer.'}),e(4,'done',{status:'completed'})],turns).answer).toBe('');
 });
 it('shows only the text streamed after the newest recorded reply when one run spans several turns',()=>{
  // A steered run keeps one output across turns; the transcript already shows the replies it has indexed.
  const t=(m:number)=>`2026-11-23T10:0${m}:00.000Z`,d=(seq:number,text:string,m:number)=>({seq,event:'delta',data:{text},ts:t(m)});
  const events=[d(1,'First reply.',1),e(2,'steered',{message:'Also B'}),d(3,'Second ',4),d(4,'reply.',5)];
  const turns=[{role:'user',text:'go',ts:t(0)},{role:'assistant',text:'First reply.',ts:t(2)},{role:'user',text:'Also B',ts:t(3)}];
  const output='First reply.Second reply.';
  expect(runView(turns,events,output).answer).toBe('Second reply.');
  expect(liveSegments(events,'Second reply.',[])).toEqual([{text:'Second reply.'}]);
  expect(runView(turns.slice(0,1),events,output).answer).toBe(output);
 });
 it('leaves a recorded answer to the transcript when the run text skips progress lines the transcript kept',()=>{
  const turns=[{role:'user',text:'go'},{role:'assistant',text:'Reading the brief.\n\nThe cleanup starts later.\n\nWriting the model now.\n\nI wrote the model.\n\n- one\n- two'}];
  expect(runView(turns,[],'The cleanup starts later.\n\nI wrote the model.\n\n- one\n- two').answer).toBe('');
  expect(runView(turns,[],'The cleanup starts later.\n\nI wrote the model.\n\nA new paragraph.').answer).toBe('\n\nA new paragraph.');
 });
});
it('collects streamed thinking from Claude and Codex events',()=>{
 expect(runThinking([e(1,'provider_event',{event:{type:'assistant',message:{content:[{type:'thinking',thinking:'Plan it.'},{type:'text',text:'Hi'}]}}})])).toBe('Plan it.');
 expect(runThinking([e(1,'provider_event',{event:{type:'stream_event',event:{type:'content_block_delta',delta:{type:'thinking_delta',thinking:'Plan '}}}}),e(2,'provider_event',{event:{type:'stream_event',event:{type:'content_block_delta',delta:{type:'thinking_delta',thinking:'it.'}}}})])).toBe('Plan it.');
 expect(runThinking([e(1,'provider_event',{event:{method:'item/completed',params:{item:{type:'reasoning',summary:['Check the logs.']}}}})])).toBe('Check the logs.');
 expect(runThinking([e(1,'delta',{text:'Hi'})])).toBe('');
});
describe('live answer split at each steered prompt',()=>{
 const run={id:'r',provider:'claude',status:'running',message:'Audit the table.',created_at:'2026-11-23T10:00:00Z'};
 const queue=(seq:number,change:any,items:any[])=>e(seq,'queue',{key:'k',items,change});
 const item={id:'q1',text:'Also check B',state:'queued'};
 const enqueue=queue(2,{action:'enqueue',item_id:'q1',state:'queued'},[item]);
 const oldSteer=queue(3,{action:'steer',item_id:'q1',state:'steered'},[]),newSteer=queue(3,{action:'steer',item_id:'q1',state:'steered',item},[]);
 const layout=(events:any[])=>{const submitted=submittedMessages([],[],run,events),answer=runOutput({id:'r',run,events,cursor:0} as any);
  return liveSegments(events,answer,submitted)?.map(p=>'text' in p?'T:'+p.text:'P:'+submitted[p.prompt].text)};
 for(const [shape,steer] of [['old broker (id only)',oldSteer],['new broker (item)',newSteer]] as const){
  it(`${shape}: text that arrives after she sends goes below her prompt, before and after Claude reads it`,()=>{
   const sent=[e(1,'delta',{text:'Before.'}),enqueue,steer,e(4,'delta',{text:'\n\nAfter. '})];
   const expected=['P:Audit the table.','T:Before.','P:Also check B'];
   expect(layout(sent)).toEqual([...expected,'T:\n\nAfter. ']);
   expect(layout([...sent,e(5,'steered',{message:'Also check B'}),e(6,'delta',{text:'Later.'})])).toEqual([...expected,'T:\n\nAfter. Later.']);
  });
 }
 it('two steers in one turn each sit where she sent them',()=>{
  const two={id:'q2',text:'And C',state:'queued'};
  expect(layout([e(1,'delta',{text:'One. '}),enqueue,newSteer,e(4,'steered',{message:'Also check B'}),e(5,'delta',{text:'\n\nTwo. '}),queue(6,{action:'enqueue',item_id:'q2',state:'queued'},[two]),queue(7,{action:'steer',item_id:'q2',state:'steered'},[]),e(8,'steered',{message:'And C'}),e(9,'delta',{text:'\n\nThree.'})]))
   .toEqual(['P:Audit the table.','T:One. ','P:Also check B','T:\n\nTwo. ','P:And C','T:\n\nThree.']);
 });
 it('a direct message sits where the answer was when she sent it, however late the receipt is',()=>{
  const at=(second:number)=>`2026-11-23T10:00:${String(second).padStart(2,'0')}Z`;
  const events=[{...e(1,'delta',{text:'One.'}),ts:at(1)},{...e(4,'delta',{text:'\n\nTwo.'}),ts:at(9)},{...e(5,'steered',{message:'Also check B',request_id:'x',sent_at:at(5)}),ts:at(40)},{...e(6,'delta',{text:'\n\nThree.'}),ts:at(41)}];
  const expected=['P:Audit the table.','T:One.','P:Also check B','T:\n\nTwo.\n\nThree.'];
  expect(layout(events)).toEqual(expected);
  const sent=[{text:'Also check B',runId:'r',operation:'steer',requestId:'x',cursor:1,ts:at(5),sentAt:at(5)}];
  for(const shown of [events.slice(0,2),events]){
   const submitted=submittedMessages([],sent,run,shown),answer=runOutput({id:'r',run,events:shown,cursor:0} as any);
   expect(liveSegments(shown,answer,submitted)?.map(p=>'text' in p?'T':'P:'+submitted[p.prompt].text)).toEqual(['P:Audit the table.','T','P:Also check B','T']);
  }
 });
 it('never splits a paragraph or a code block around her prompt',()=>{
  const cut=(first:string,second:string)=>liveSegments([e(1,'delta',{text:first}),e(3,'delta',{text:second})],first+second,[{text:'x',operation:'steer',cursor:2}]);
  expect(cut('One.\n\nThe check fou','nd it.')).toEqual([{text:'One.\n\n'},{prompt:0},{text:'The check found it.'}]);
  expect(cut('One.\n\n```\na\n\nb','\n```')).toEqual([{text:'One.\n\n'},{prompt:0},{text:'```\na\n\nb\n```'}]);
 });
 it('keeps a finished message above her prompt when the next one starts without a blank line',()=>{
  const stop=e(2,'provider_event',{event:{type:'stream_event',event:{type:'content_block_stop'}}});
  expect(liveSegments([e(1,'delta',{text:'Done.'}),stop,e(4,'delta',{text:'Next.'})],'Done.Next.',[{text:'x',operation:'steer',cursor:3}])).toEqual([{text:'Done.'},{prompt:0},{text:'Next.'}]);
 });
 it('gives the place of her last mid-run prompt, so later progress is shown below it',()=>{
  expect(lastPromptSeq([e(1,'delta',{text:'a'})],[{text:'go'}])).toBeUndefined();
  expect(lastPromptSeq([e(1,'delta',{text:'a'})],[{text:'go'},{text:'x',operation:'steer',cursor:4}])).toBe(4);
 });
 it('keeps one block when the streamed text does not add up to the shown answer',()=>{
  expect(liveSegments([e(1,'delta',{text:'Part'}),e(2,'done',{text:'Different final text'})],'Different final text',[{text:'x'}])).toBeNull();
 });
});

it('shows later live root progress beside earlier completed summaries and ignores child progress',()=>{
 const event=(seq:number,method:string,params:any)=>e(seq,'provider_event',{event:{method,params}});
 const events=[event(1,'item/reasoning/summaryTextDelta',{threadId:'root',itemId:'a',delta:'First.'}),
  event(2,'item/completed',{threadId:'root',item:{id:'a',type:'reasoning',summary:['First.']}}),
  event(3,'item/reasoning/summaryTextDelta',{threadId:'child',itemId:'c',delta:'Child.'}),
  event(4,'item/reasoning/summaryTextDelta',{threadId:'root',itemId:'b',delta:'Next.'})];
 expect(runThinking(events,'root')).toBe('First.\n\nNext.');
});


it('restores a streamed Codex progress item interrupted by a follow-up',()=>{
 const event=(seq:number,method:string,params:any)=>({...e(seq,'provider_event',{event:{method,params}}),ts:'2026-11-28T19:00:0'+seq+'Z'});
 const t=(second:number)=>'2026-11-28T19:00:0'+second+'Z';
 const turns=[{role:'user',text:'Go',ts:t(0)},{role:'user',text:'Also check this',ts:t(3)},{role:'assistant',channel:'commentary',text:'Found it.',ts:t(6)}];
 const events=[
  event(1,'item/started',{threadId:'root',item:{id:'a',type:'agentMessage',phase:'commentary'}}),
  {...e(2,'delta',{item_id:'a',text:'I’m checking.'}),ts:t(2)},
  event(4,'item/started',{threadId:'child',item:{id:'child-a',type:'agentMessage',phase:'commentary'}}),
  {...e(5,'delta',{item_id:'b',text:'Found it.'}),ts:t(5)},
  event(6,'item/completed',{threadId:'root',item:{id:'b',type:'agentMessage',phase:'commentary',text:'Found it.'}}),
 ];
 const merged=mergeCodexMessages(turns,events,'root',t(0));
 expect(merged.map(turn=>turn.text)).toEqual(['Go','I’m checking.','Also check this','Found it.']);
 expect(runView(merged,events,'Found it.',t(0),'root').answer).toBe('');
});

it('matches individual Codex messages in a combined transcript row once each',()=>{
 const t=(second:number)=>'2026-11-28T19:00:0'+second+'Z';
 const completed=(seq:number,text:string,phase='commentary')=>({
  ...e(seq,'provider_event',{event:{method:'item/completed',params:{
   threadId:'root',item:{id:'msg-'+seq,type:'agentMessage',phase,text}
  }}}),ts:t(seq)
 });
 const turns=[
  {role:'assistant',channel:'commentary',text:'Checking.\n\nFound it.\n\nA second paragraph.',ts:t(3)},
  {role:'assistant',channel:'final_answer',text:'Earlier reply.\n\nDone.',ts:t(5)},
 ];
 const events=[
  completed(1,'Checking.'),completed(2,'Found it.\n\nA second paragraph.'),
  completed(4,'Done.','final_answer'),completed(6,'Checking.'),completed(7,'second paragraph.'),
 ];
 const merged=mergeCodexMessages(turns,events,'root',t(0));
 expect(merged.map(turn=>turn.text)).toEqual([
  turns[0].text,turns[1].text,'Checking.','second paragraph.'
 ]);
});

it('removes saved replies from an aggregate that also contains unindexed text',()=>{
 const turns=[
  {role:'user',text:'Check the import.'},
  {role:'assistant',channel:'commentary',text:'Checking the import.\n\nThe indexed progress has extra detail.'},
  {role:'assistant',channel:'commentary',text:'The import reached the final step.'},
  {role:'assistant',channel:'final_answer',text:'The import completed.\n\nAll rows were retained.'},
 ];
 const output='Checking the import.\n\n    log_preview()\n\nThe import reached the final step.\n\nThe import completed.\n\nAll rows were retained.';
 expect(runView(turns,[],output).answer).toBe('\n\n    log_preview()');
});

it('retains an identical reply from a subsequent prompt until that occurrence is indexed',()=>{
 const start='2026-10-01T10:00:00Z';
 const turns=[
  {role:'user',text:'Check the import.',ts:start},
  {role:'assistant',text:'The import completed.',ts:'2026-10-01T10:00:01Z'},
  {role:'user',text:'Check again.',ts:'2026-10-01T10:00:02Z'},
 ];
 const output='Unindexed progress.\n\nThe import completed.\n\nThe import completed.';
 expect(runView(turns,[],output,start).answer).toBe('Unindexed progress.\n\nThe import completed.');
});

it('keeps live text that only quotes a saved answer within a paragraph',()=>{
 const turns=[{role:'user',text:'Explain.'},{role:'assistant',text:'The import completed.'}];
 const output='The log says: The import completed. Now checking a second file.';
 expect(runView(turns,[],output).answer).toBe(output);
});
