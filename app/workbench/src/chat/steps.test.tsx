import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {agentsByPhase,backgroundLabel,chatRows,claudeStatus,composing,currentFrom,groupLabel,mergeLive,openSteps,runningLabel,savedTurn,splitWorkflows,turnParts,unrecordedThinking,withLiveTurns,type Step} from './steps';
import {ActivitySummary} from './ActivitySummary';
import {BackgroundList,PlanCard,StepGroup,StepNote,WorkflowCard} from './StepViews';

const step=(id:string,name:string,at=0,more={}):Step=>({id,name,label:'Did '+id,ts:'2026-12-01T10:00:00Z',end:'2026-12-01T10:00:05Z',at,...more});
const none=new Set<string>();
describe('steps between messages',()=>{
 it('places each step where it happened and never cuts a message',()=>{
  const turn={role:'assistant',text:'First.\n\nSecond.',steps:[step('a','Bash',6),step('b','Read',6),step('c','Bash',15)]};
  expect(turnParts(turn).map((p:any)=>p.text??p.items.length)).toEqual(['First.',2,'Second.',1]);
  expect(turnParts({text:'Plain'})).toEqual([{text:'Plain'}]);
  expect(turnParts({text:'',steps:[step('a','Bash')]})).toHaveLength(1);
 });
 it('shows short notes between the steps, and folds long reasoning into them',()=>{
  const long='Hmm '.repeat(200).trim();
  const turns=[{role:'user',text:'Go'},{role:'assistant',channel:'analysis',text:long,steps:[step('a','Bash',long.length)]},{role:'assistant',channel:'analysis',text:'The tests pass, now the build.',steps:[step('b','Bash',30)]},{role:'assistant',text:'Done.'},{role:'assistant',channel:'analysis',text:'Well'},{role:'assistant',text:'More.'}];
  const folded=chatRows(turns,'collapsed');
  expect(folded.map(r=>r.turn.text)).toEqual(['Go','Done.','More.']);
  expect(folded[0].parts.slice(1)).toEqual([{items:[{thought:long},{step:turns[1].steps![0]}]},{note:'The tests pass, now the build.'},{items:[{step:turns[2].steps![0]}]}]);
  expect(folded[1].parts).toEqual([{text:'Done.'},{note:'Well'}]);
  expect(folded.map(r=>Boolean(r.continued))).toEqual([false,false,true]);
  expect(chatRows(turns,'hidden')[0].parts.slice(1)).toEqual([{items:[{step:turns[1].steps![0]},{step:turns[2].steps![0]}]}]);
  expect(chatRows(turns,'hidden')[1].parts).toEqual([{text:'Done.'}]);
  expect(chatRows(turns,'expanded')).toHaveLength(6);
  expect(turns[1].steps).toHaveLength(1);
  expect(chatRows([{role:'assistant',channel:'analysis',text:'First'},{role:'assistant',channel:'analysis',text:'Second'}],'collapsed')[0].parts).toEqual([{note:'First'},{note:'Second'}]);
 });
 it('shows the live transcript whole and never mixes the archive into it',()=>{
  const saved=[{role:'user',text:'u1'},{role:'assistant',text:'Done.'}],turns=[{role:'user',text:'u1'},{role:'assistant',text:'Looking.'},{role:'user',text:'u2'},{role:'assistant',text:'x'}];
  expect(withLiveTurns(saved,{supported:true,turns})).toBe(turns);
  expect(withLiveTurns(saved,{supported:false})).toBe(saved);
  expect(withLiveTurns(saved,{supported:true,turns:[]})).toBe(saved);
  expect(currentFrom([...turns,{role:'user',text:'also',steer:true}])).toBe(2);
  const next=mergeLive({supported:true,turns},{supported:true,from:2,turns:[{text:'u2'},{text:'xy'},{text:'z'}]});
  expect(next.turns!.map(t=>t.text)).toEqual(['u1','Looking.','u2','xy','z']);
  expect(mergeLive({supported:true,turns},{supported:true,from:0,turns:[{text:'new'}]}).turns).toHaveLength(1);
 });
 const at=(m:number,sec=0)=>`2026-12-01T10:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}Z`;
 const user=(text:string,m:number,more={})=>({role:'user',text,ts:at(m),...more}),reply=(text:string,m:number,more={})=>({role:'assistant',text,ts:at(m),...more});
 it('finds the archive number of a turn for forks and edits',()=>{
  const saved=[user('Go',0),reply('Done.',1),user('Go',2),reply('Done.',3)];
  const turns=[user('Go',0),reply('Looking.',0),reply('Hm',0,{channel:'analysis'}),reply('Ran it.\n\nDone.',1),user('Go',2),reply('Done.',3),user('New',4)];
  expect(turns.map(t=>savedTurn(saved,turns,t))).toEqual([0,-1,-1,1,2,3,-1]);
  expect(savedTurn(saved,saved,saved[2])).toBe(2);
 });
 it('never takes an older turn with the same words for one the archive does not hold',()=>{
  const saved=[user('Plan',0),reply('Ready.',1),user('continue',2),reply('Done.',3)];
  const turns=[...saved.map(t=>({...t})),user('Beds',4),reply('Drawn.',5),user('continue',6),reply('Checked.\n\nDone.',7)];
  expect(turns.map(t=>savedTurn(saved,turns,t))).toEqual([0,1,2,3,-1,-1,-1,-1]);
  const quick=[...saved.map(t=>({...t})),{...user('continue',2),ts:at(2,40)},reply('Done.',3)];
  expect(quick.map(t=>savedTurn(saved,quick,t))).toEqual([0,1,2,3,-1,-1]);
 });
 it('does not take an older reply of the same request for the newest one',()=>{
  const saved=[user('Go',0),reply('Done.',1)],steer=user('And beds',2,{steer:true}),hm=reply('Hm',2,{channel:'analysis'});
  for(const [turns,want] of [
   [[user('Go',0),reply('Done.',1),steer,reply('Done.',6)],[0,1,-1,-1]],
   [[user('Go',0),reply('Done.',1),hm,reply('Done.',6)],[0,1,-1,-1]],
   [[user('Go',0),reply('Done.\n\nAlso fixed X.\n\nDone.',6)],[0,-1]],
   [[user('Go',0),reply('Done.',1),steer,reply('Fixed X. Done.',6)],[0,1,-1,-1]],
  ] as any)expect(turns.map((t:any)=>savedTurn(saved,turns,t))).toEqual(want);
 });
 it('knows a message the archive keeps as the agent got it',()=>{
  const saved=[user('Continue work handed off from codex session x.\n<context>\nold\n</context>\n\nCurrent user request:\nMake it shorter',0),reply('Ok.',1),user('Read it\n\nAttached local files (read these paths using file tools):\na.pdf: /tmp/a.pdf\n\nOnly page 2',2)];
  const turns=[user('Make it shorter',0),reply('Ok.',1),user('Read it\n\nOnly page 2',2)];
  expect(turns.map(t=>savedTurn(saved,turns,t))).toEqual([0,1,2]);
 });
 it('counts only steps of this request and this process as open',()=>{
  const open=(id:string,ts:string)=>({...step(id,'Bash'),ts,end:undefined});
  const turns=[{role:'user',text:'a',steps:[open('old','2026-12-01T09:00:00Z')]},{role:'user',text:'b',steps:[open('cut','2026-12-01T09:30:00Z'),open('now','2026-12-01T10:00:00Z')]}];
  expect(openSteps(turns).map(s=>s.id)).toEqual(['cut','now']);
  expect(openSteps(turns,Date.parse('2026-12-01T09:59:00Z')).map(s=>s.id)).toEqual(['now']);
 });
 it('sums up a group in the words of the Claude app',()=>{
  expect(groupLabel([step('a','Bash'),step('b','Bash'),step('c','Read')])).toBe('Ran 2 commands, read a file');
  expect(groupLabel([step('a','Edit',0,{error:true}),step('b','mcp__Claude_Browser__find')],1)).toBe('Made an edit, used the browser · 1 failed · 1 still running');
  expect(runningLabel([{name:'Read'},{name:'Agent'},{name:'Agent'}])?.label).toBe('Running 2 subagents');
  expect(backgroundLabel([{id:'1',kind:'command',label:''},{id:'2',kind:'agent',label:''},{id:'3',kind:'agent',label:''}])).toBe('1 background command, 2 subagents running');
 });
});
describe('Claude status line',()=>{
 const event=(seq:number,name:string,data:any)=>({seq,event:name,data,ts:`2026-12-01T10:00:0${seq}Z`}) as any;
 const call=event(2,'tool',{id:'t1',name:'Bash',input:{}});
 it('names the step of a Library run and times it',()=>{
  expect(claudeStatus({phase:'Running command',running:true,events:[event(1,'start',{}),call]})).toEqual({label:'Running a command',since:Date.parse(call.ts),detail:undefined});
  expect(claudeStatus({phase:'Thinking',running:true,events:[call,event(3,'tool_result',{tool_use_id:'t1'})]})).toEqual({label:'Thinking',since:Date.parse('2026-12-01T10:00:03Z')});
  expect(claudeStatus({phase:'Responding',running:true,events:[]})?.label).toBe('Writing');
 });
 it('names the one running step in the words Claude gave it',()=>{
  const named=event(2,'tool',{id:'t1',name:'Bash',input:{description:'Check  the build'}}),turns=[{role:'user',text:'a',steps:[{...step('t1','Bash'),doing:'Checking the build',end:undefined}]}];
  expect(claudeStatus({phase:'Running command',running:true,events:[named],live:{supported:true,turns}})).toMatchObject({label:'Running a command',detail:'Checking the build'});
  expect(claudeStatus({phase:'Running command',running:true,events:[named]})?.detail).toBe('Check the build');
  expect(claudeStatus({phase:'Running command',running:true,events:[named,event(3,'tool',{id:'t2',name:'Bash',input:{}})]})).toMatchObject({label:'Running 2 commands',detail:undefined});
  expect(claudeStatus({phase:'Idle',running:false,events:[],live:{supported:true,working:true,turns}})?.detail).toBe('Checking the build');
  expect(claudeStatus({phase:'Running tool',running:true,events:[event(2,'tool',{id:'p',name:'mcp__library_code__update_plan',input:{advance:true}})]})?.label).toBe('Thinking');
 });
 it('says what Claude is writing before a step starts, and what it thinks',()=>{
  const stream=(seq:number,body:any,more={})=>event(seq,'provider_event',{event:{type:'stream_event',event:body,...more}});
  const start=(seq:number,block:any,more={})=>stream(seq,{type:'content_block_start',index:0,content_block:block},more),part=(seq:number)=>stream(seq,{type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:'x'}});
  const says=(...events:any[])=>claudeStatus({phase:'Thinking',running:true,events:[event(1,'start',{}),...events]});
  expect(says(start(2,{type:'tool_use',name:'Bash'}),part(3),part(4))).toEqual({label:'Writing a command',since:Date.parse('2026-12-01T10:00:02Z')});
  expect(says(start(2,{type:'tool_use',name:'Write'}))?.label).toBe('Writing a file');
  const plan={id:'p',name:'mcp__library_code__update_plan',input:{advance:true}},second=stream(4,{type:'content_block_start',index:1,content_block:{type:'tool_use',name:'Bash'}});
  expect(says(start(2,{type:'tool_use',name:plan.name}),stream(3,{type:'content_block_stop',index:0}),second,event(5,'tool',plan),event(6,'tool_result',{tool_use_id:'p'}))).toEqual({label:'Writing a command',since:Date.parse(second.ts)});
  expect(says(second,stream(5,{type:'content_block_stop',index:1}),stream(6,{type:'message_stop'}))?.label).toBe('Thinking');
  expect(says(start(2,{type:'tool_use',name:'mcp__x__y'}))?.label).toBe('Preparing the next step');
  expect(says(start(2,{type:'tool_use',name:'Bash'}),stream(3,{type:'content_block_stop',index:0}))?.label).toBe('Thinking');
  expect(says(start(2,{type:'tool_use',name:'Bash'}),part(3),event(4,'tool',{id:'t',name:'Bash',input:{}}))?.label).toBe('Running a command');
  expect(says(start(2,{type:'tool_use',name:'Bash'},{parent_tool_use_id:'a'}))?.label).toBe('Thinking');
  const thought=(text:string)=>stream(3,{type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:text}});
  expect(says(start(2,{type:'thinking',thinking:''}),thought('Tests pass. '),thought('Now the build.'))).toMatchObject({label:'Thinking',detail:'Tests pass. Now the build.'});
  expect(says(start(2,{type:'thinking',thinking:''}))?.detail).toBeUndefined();
  expect(composing([start(2,{type:'thinking',thinking:''}),thought('x'.repeat(700))])?.detail).toBeUndefined();
  expect(composing([start(2,{type:'thinking',thinking:''}),thought('Short start.\n\n'+'More. '.repeat(120))])?.detail).toBeUndefined();
  expect(claudeStatus({phase:'Thinking',running:true,notes:false,events:[start(2,{type:'thinking',thinking:''}),thought('Private.')]})).toEqual({label:'Thinking',since:Date.parse('2026-12-01T10:00:02Z'),detail:undefined});
  expect(composing([])).toBeUndefined();
 });
 it('stays true in a very long run, of which only the newest events are kept',()=>{
  const provider=(seq:number,body:any,more={})=>event(seq,'provider_event',{event:{type:'stream_event',event:body,...more}}),piece=provider(5,{type:'content_block_delta',index:1,delta:{type:'input_json_delta',partial_json:'x'}});
  expect(claudeStatus({phase:'Thinking',running:true,events:[piece]})).toEqual({label:'Preparing the next step',detail:undefined});
  const live={supported:true,turns:[{role:'user',text:'a',steps:[{...step('sub','Agent'),doing:'Reviewing the plan',end:undefined}]}]},child=provider(5,{type:'content_block_delta',index:0},{parent_tool_use_id:'sub'});
  expect(claudeStatus({phase:'Thinking',running:true,events:[child],live})).toMatchObject({label:'Running a subagent',detail:'Reviewing the plan'});
  expect(claudeStatus({phase:'Thinking',running:true,events:[child,event(6,'tool_result',{tool_use_id:'sub'})],live})?.label).toBe('Thinking');
 });
 it('says when the service does not answer',()=>{
  const retry=event(3,'provider_event',{event:{type:'system',subtype:'api_retry',attempt:3,max_retries:10}}),status=(events:any[])=>claudeStatus({phase:'Thinking',running:true,events:[event(1,'start',{}),...events]});
  expect(status([retry])).toEqual({label:'Claude is not answering, retrying (3 of 10)',since:Date.parse(retry.ts)});
  expect(status([retry,event(4,'provider_event',{event:{type:'stream_event',event:{type:'message_start'}}})])?.label).toBe('Thinking');
 });
 it('leaves waiting, stalled and failed runs to Library',()=>{
  for(const phase of ['Waiting for you','Stalled','Failed','Stopped','Queued','Compacting','Stopping'])expect(claudeStatus({phase,running:true,events:[call]})).toBeUndefined();
 });
 it('ignores the steps of subagents',()=>{
  expect(claudeStatus({phase:'Running command',running:true,events:[event(1,'tool',{id:'a',name:'Agent'}),event(2,'tool',{id:'b',name:'Bash',parent_tool_use_id:'a'})]})?.label).toBe('Running a subagent');
 });
 it('is finished once Claude reports the end of the turn',()=>{
  const result=event(3,'provider_event',{event:{type:'result',subtype:'success'}});
  expect(claudeStatus({phase:'Thinking',running:true,events:[event(1,'delta',{}),result]})).toEqual({label:'Finished',ended:true});
  expect(claudeStatus({phase:'Thinking',running:true,events:[event(1,'delta',{}),result],live:{supported:true,background:[{id:'b',kind:'command',label:'Building'}]}})?.label).toBe('1 background command running');
  expect(claudeStatus({phase:'Thinking',running:true,events:[event(1,'delta',{}),result,event(4,'steered',{})]})?.label).toBe('Thinking');
  expect(claudeStatus({phase:'Thinking',running:true,events:[event(3,'provider_event',{event:{type:'result',subtype:'error_during_execution'}})]})?.label).toBe('Thinking');
 });
 it('says what Claude does after background work woke it, timed from then',()=>{
  const provider=(seq:number,type:string,more={})=>event(seq,'provider_event',{event:{type,...more}});
  const live={supported:true,background:[{id:'b',kind:'command',label:'Serving'}]},before=[event(1,'tool_result',{tool_use_id:'x'}),provider(2,'result',{subtype:'success'})];
  const status=(events:any[])=>claudeStatus({phase:'Background task running',running:true,events,live});
  expect(status(before)?.label).toBe('1 background command running');
  expect(status([...before,provider(3,'assistant',{parent_tool_use_id:'a'})])?.label).toBe('1 background command running');
  expect(status([...before,provider(4,'stream_event')])).toEqual({label:'Thinking',since:Date.parse('2026-12-01T10:00:04Z')});
  expect(status([...before,provider(4,'stream_event'),event(5,'tool',{id:'n',name:'Bash'})])?.label).toBe('Running a command');
 });
 it('keeps a failure in sight while background work goes on, and marks waiting as not working',()=>{
  const live={supported:true,working:false,background:[{id:'b',kind:'command',label:'Serving'}]};
  for(const phase of ['Failed','Stopped'])expect(claudeStatus({phase,running:false,events:[],live})).toBeUndefined();
  expect(claudeStatus({phase:'Idle',running:false,events:[],live})?.background).toBe(true);
  expect(claudeStatus({phase:'Failed',running:false,events:[],live:{...live,working:true,turns:[]}})?.label).toBe('Thinking');
 });
 it('reads a chat run elsewhere from its transcript, and says nothing when it is idle',()=>{
  const turns=[{role:'assistant',text:'x',ts:'2026-12-01T10:00:01Z',steps:[{...step('a','Bash'),end:undefined}]}];
  expect(claudeStatus({phase:'Idle',running:false,events:[],live:{supported:true,working:false,waiting:true,turns,background:[{id:'b',kind:'command',label:''}]}})).toBeUndefined();
  expect(claudeStatus({phase:'Idle',running:false,events:[],live:{supported:true,working:true,busy_since:Date.parse('2026-12-01T11:00:00Z'),turns:[{role:'assistant',text:'x',ts:'2026-12-01T10:00:01Z'}]}})).toEqual({label:'Thinking',since:Date.parse('2026-12-01T11:00:00Z')});
  expect(claudeStatus({phase:'Finished',running:false,events:[],live:{supported:true,working:true,turns}})?.label).toBe('Running a command');
  expect(claudeStatus({phase:'Finished',running:false,events:[],live:{supported:true,working:false,turns}})).toBeUndefined();
  expect(claudeStatus({phase:'Idle',running:false,events:[],live:{supported:true,working:false,background:[{id:'b',kind:'command',label:'Building'}]}})?.label).toBe('1 background command running');
 });
 it('does not repeat reasoning the transcript already shows',()=>{
  expect(unrecordedThinking([{channel:'analysis',text:'One  two'}],'One two\n\nThree')).toBe('Three');
  expect(unrecordedThinking([],'One')).toBe('One');
 });
});
describe('drawing',()=>{
 it('shows running wording only while it runs, and a failure',()=>{
  const open={...step('a','Bash'),doing:'Doing a',end:undefined};
  const draw=(items:any[],mode:any='',background=none,all=false)=>renderToStaticMarkup(<StepGroup items={items} mode={mode} background={background} open={all}/>);
  expect(draw([{step:open}],'running')).toMatch(/is-running.*Doing a/);
  expect(draw([{step:open}],'waiting')).toMatch(/Doing a.*waiting for you/);
  expect(draw([{step:open}],'waiting')).not.toMatch(/is-running/);
  expect(draw([{step:open}])).toMatch(/Doing a.*not finished/);
  expect(draw([{step:open},{step:step('b','Read')}])).toMatch(/Ran a command, read a file · 1 not finished/);
  expect(draw([{step:step('a','Bash')}],'',new Set(['a']))).toMatch(/is-running/);
  expect(draw([{thought:'Hm'},{step:{...step('a','Bash'),doing:'Doing a'}}],'',new Set(['a']))).toMatch(/is-running.*Doing a/);
  expect(draw([{step:step('a','Bash',0,{error:true})}])).toMatch(/failed.*5s/);
  expect(draw([{step:step('a','Bash')},{step:step('b','Read')}],'',none,true)).toMatch(/Ran a command, read a file.*Did a.*Did b/);
 });
 it('draws the task list, folding a long finished start',()=>{
  const plan=Array.from({length:9},(_,i)=>({content:'Task '+i,status:i<5?'completed':i===5?'in_progress':'pending'})) as any;
  const html=renderToStaticMarkup(<PlanCard plan={plan} working/>);
  expect(html).toMatch(/5 of 9/);expect(html).toMatch(/Show 4 earlier steps/);expect(html).not.toMatch(/Task 3/);expect(html).toMatch(/In progress/);
  expect(renderToStaticMarkup(<PlanCard plan={plan.slice(4,7)} working={false}/>)).toMatch(/Stopped/);
 });
 it('shows the detail on screen and lets a screen reader hear the phase only',()=>{
  expect(renderToStaticMarkup(<ActivitySummary phase="Running a command" detail="Checking the build" active startedAt={Date.now()}/>)).toMatch(/role="status".*activity-summary-heard">Running a command<\/span><\/div><span class="activity-summary-detail" aria-hidden="true">Checking the build/);
  expect(renderToStaticMarkup(<ActivitySummary phase="Finished" active={false} elapsed="3s"/>)).not.toMatch(/activity-summary-(heard|detail)/);
 });
 it('draws a note as plain text',()=>{expect(renderToStaticMarkup(<StepNote text="Now the **build**"/>)).toBe('<p class="chat-note">Now the **build**</p>')});
 it('lists background work with its progress',()=>{
  expect(renderToStaticMarkup(<BackgroundList rows={[{id:'w',kind:'workflow',label:'Review the plan',agents:{done:1,total:3,running:['soil','sun']}}]}/>)).toMatch(/Review the plan.*1 of 3 agents done · running soil, sun/);
 });
 const card=(state:any,agents:any[],more={})=>renderToStaticMarkup(<WorkflowCard workflow={{name:'review-plan',state,agents,since:new Date(Date.now()-91000).toISOString(),...more}}/>);
 it('draws a workflow as a card with a square per agent',()=>{
  const agents=[{label:'review:soil',phase:'Review',state:'done',ms:61000},{label:'review:sun',phase:'Review',state:'running',since:Date.now()-5000}];
  const html=card('running',agents);
  expect(html).toMatch(/review-plan.*Workflow.*2 agents.*1m 31s/);
  expect(html.match(/<i class="is-[a-z]+"/g)).toEqual(['<i class="is-done"','<i class="is-running"','<i class="is-more"']);
  expect(html).toMatch(/aria-label="1 of 2 agents done, 1 running"/);
  const done=card('done',[agents[0]],{ms:62000});
  expect(done).toMatch(/1 agent<.*1m 2s/);expect(done).not.toMatch(/is-more/);
  expect(card('stopped',[{...agents[1],state:'stopped'}],{ms:1000})).toMatch(/Stopped/);
  expect(card('running',[])).toMatch(/0 agents.*Waiting for agents to start/);
 });
 it('takes a workflow out of its group of steps and keeps the order',()=>{
  const items=[{step:step('a','Bash')},{step:step('w','Workflow')},{thought:'Hm'},{step:step('b','Read')}],workflow={name:'x',state:'done',agents:[]} as any;
  expect(splitWorkflows(items,{w:workflow}).map(p=>'workflow' in p?p.id:p.items.length)).toEqual([1,'w',2]);
  expect(splitWorkflows(items)).toEqual([{items}]);
  expect(agentsByPhase([{label:'a',phase:'One',state:'done'},{label:'b',phase:'Two',state:'done'},{label:'c',phase:'One',state:'done'}]).map(p=>[p.title,p.agents.map(a=>a.label).join('')])).toEqual([['One','ac'],['Two','b']]);
 });
 it('keeps finished cards when only moving ones are sent',()=>{
  const held={supported:true,turns:[{text:'a'}],workflows:{a:{name:'a',state:'done',agents:[]},b:{name:'b',state:'running',agents:[]}}} as any;
  const next=mergeLive(held,{supported:true,workflows:{b:{name:'b',state:'done',agents:[]}}} as any);
  expect([next.turns,next.workflows!.a.state,next.workflows!.b.state]).toEqual([held.turns,'done','done']);
  expect(Object.keys(mergeLive(held,{supported:true,from:0,turns:[],workflows:{}}).workflows!)).toEqual([]);
  expect(mergeLive({...held,waiting:true,background:[{id:'b',kind:'workflow',label:''}]},{supported:false})).toEqual({supported:false});
 });
});
