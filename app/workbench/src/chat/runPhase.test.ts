import {it,expect} from 'vitest';import {runPhase} from './runPhase';import {submittedMessages} from './sharedRuns';
it('shows compaction progress and confirms old message-mode compactions',()=>{const events:any[]=[{event:'provider_event',data:{event:{type:'system',subtype:'status',status:'compacting'}}}];expect(runPhase({status:'running'},events)).toBe('Compacting');events.push({event:'provider_event',data:{event:{type:'system',subtype:'compact_boundary'}}},{event:'done',data:{status:'completed'}});expect(runPhase({status:'running',operation:'message'},events)).toBe('Compacted')});
it('distinguishes thinking, decisions, finished and failed',()=>{expect(runPhase({status:'running'})).toBe('Thinking');expect(runPhase({status:'running'},[],true)).toBe('Waiting for you');expect(runPhase({status:'completed'})).toBe('Finished');expect(runPhase({status:'failed'})).toBe('Failed')});
it('shows pending steering immediately then exactly once after a receipt',()=>{const run={id:'r'},pending={runId:'r',message:'Turn left',phase:'sending'};expect(submittedMessages([],[],run,[],pending)[0]).toMatchObject({text:'Turn left',delivery:'Sending…'});const events=[{seq:1,event:'steered',data:{message:'Turn left'}}];expect(submittedMessages([],[],run,events,pending)).toHaveLength(1)});

it('keeps repeated steering messages distinct by receipt',()=>{const events=[{seq:1,event:'steered',data:{message:'Continue'}},{seq:2,event:'steered',data:{message:'Continue'}}];expect(submittedMessages([],[],{id:'r'},events)).toHaveLength(2);expect(submittedMessages([{role:'user',text:'Continue'}],[],{id:'r'},events)).toHaveLength(1)});
it('keeps a second pending steer visible after an identical earlier receipt',()=>{expect(submittedMessages([],[],{id:'r'},[{seq:1,event:'steered',data:{message:'Continue'}}],{runId:'r',message:'Continue',cursor:1,phase:'sending'})).toHaveLength(2)});
it('does not hide current steering behind an older same-text transcript message',()=>{expect(submittedMessages([{role:'user',text:'Continue',ts:'2026-11-14T10:00:00Z'}],[],{id:'r',created_at:'2026-11-14T11:00:00Z'},[{seq:1,event:'steered',data:{message:'Continue'},ts:'2026-11-14T11:01:00Z'}])).toHaveLength(1)});
it('reports background work after a turn and a new turn after that',()=>{const bg={event:'state',data:{status:'running',phase:'background',background:['sleep job']}};expect(runPhase({status:'running'},[bg as any])).toBe('Background task running');expect(runPhase({status:'running'},[{...bg,data:{...bg.data,background:['a','b']}}] as any)).toBe('2 background tasks running');expect(runPhase({status:'running'},[bg,{event:'state',data:{status:'running',phase:'turn'}}] as any)).toBe('Thinking');expect(runPhase({status:'running'},[{event:'state',data:{phase:'idle'}}] as any)).toBe('Finished');});
it('does not infer success from a done event with unknown status',()=>{for(const status of ['unknown','disconnected',undefined])expect(runPhase({status:'running'},[{event:'done',data:{status}}],false,'Activity unknown')).toBe('Activity unknown');expect(runPhase({status:'running'},[{event:'done',data:{status:'stopped'}}])).toBe('Stopped')});

it('does not keep an earlier Finished phase after a subsequent reply starts',()=>{
 const idle={seq:5,event:'state',data:{phase:'idle'}};
 const reply={seq:6,event:'delta',data:{text:'Still replying'}};
 expect(runPhase({status:'running'},[idle,reply])).toBe('Thinking');
 expect(runPhase({status:'running',phase:'turn',last_seq:6},[idle])).toBe('Thinking');
 expect(runPhase({status:'running',phase:'idle',last_seq:7},[idle,reply])).toBe('Thinking');
 expect(runPhase({status:'running',phase:'idle',last_seq:7},[idle,reply,{...idle,seq:7}])).toBe('Finished');
 expect(runPhase({status:'running'},[idle,{seq:6,event:'provider_event',data:{event:{method:'turn/started'}}}])).toBe('Thinking');
 expect(runPhase({status:'running'},[idle,{seq:6,event:'steered',data:{message:'Follow-up'}}])).toBe('Thinking');
 expect(runPhase({status:'running'},[idle,{...reply,seq:4}])).toBe('Finished');
});
