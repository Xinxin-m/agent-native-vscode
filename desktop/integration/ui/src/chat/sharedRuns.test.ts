import {describe,it,expect} from 'vitest';
import {detachedState,sharedRunPatch,submittedMessages,nativeRunError} from './sharedRuns';
import {createConversationStore} from '../state/conversations';
describe('shared run following',()=>{
 it('adopts a new run after a terminal run while retaining unsent drafts and retries',()=>{
  const s=createConversationStore();s.get('x',{nativeKey:'native',runId:'old',text:'unsent'});s.prepare('x',{message:'unsent'});
  const next={id:'next',key:'native',message:'From VS Code',status:'running'};
  s.patch('x',sharedRunPatch(s.get('x'),{id:'old',status:'completed'},next));
  expect(s.get('x').runId).toBe('next');expect(s.get('x').text).toBe('unsent');expect(s.get('x').pending?.payload.message).toBe('unsent');
  expect(submittedMessages([],[],next)[0].text).toBe('From VS Code');
 });
 it('does not replace an active run, same run, or unsubmitted fork',()=>{
  expect(sharedRunPatch({runId:'old'},{id:'old',status:'running'},{id:'new'})).toEqual({});
  expect(sharedRunPatch({runId:'old'},{id:'old',status:'completed'},{id:'old'})).toEqual({});
  expect(sharedRunPatch({runId:'just-submitted'},{id:'old',status:'completed'},{id:'stale'})).toEqual({});
  expect(sharedRunPatch({forkSourceKey:'source'},{},{id:'new'})).toEqual({});
 });
 it('keeps the source chat open when a linked chat shares its conversation, but follows an automatic continuation',()=>{
  const source={nativeKey:'claude-a'},linked={id:'r2',key:'codex-b',conversation_key:'claude-a',source_key:'claude-a',status:'completed'};
  expect(sharedRunPatch(source,{},linked)).toEqual({});
  expect(sharedRunPatch({...source,runId:'r1'},{id:'r1',status:'completed'},linked)).toEqual({});
  expect(sharedRunPatch(source,{},{id:'r1',key:'claude-a'})).toMatchObject({runId:'r1'});
  expect(sharedRunPatch(source,{},{...linked,key:'',status:'starting'})).toEqual({});
  const failed=[{...source,runId:'r1'},{id:'r1',status:'failed'}] as const;
  for(const field of ['provider_switch_from','quota_failover_from']){
   expect(sharedRunPatch(...failed,{...linked,[field]:{run_id:'r1'}})).toMatchObject({nativeKey:'codex-b'});
   expect(sharedRunPatch(...failed,{...linked,key:'',[field]:{run_id:'r1'}})).toMatchObject({runId:'r2'});
   expect(sharedRunPatch(source,{},{...linked,[field]:{run_id:'r1'}})).toEqual({});
   expect(sharedRunPatch(...failed,{...linked,source_key:'codex-x',[field]:{run_id:'other'}})).toEqual({});
  }
 });
 it('a hidden pane follows an automatic continuation it missed a step of, and a detached source chat is back on its own provider',()=>{
  const third={id:'r3',key:'codex-b',source_key:'claude-a',provider_switch_from:{run_id:'r2'}};
  expect(sharedRunPatch({nativeKey:'claude-a',runId:'r1'},{id:'r1',status:'failed'},third)).toMatchObject({nativeKey:'codex-b'});
  expect(sharedRunPatch({nativeKey:'claude-a',runId:'r1'},{id:'r1',status:'completed'},third)).toEqual({});
  expect(detachedState('claude-a')).toMatchObject({nativeKey:'claude-a',provider:'claude',runId:undefined,executionOverrides:{}});
 });
 it('deduplicates submitted prompt against saved transcript and local sends',()=>{
  const r={id:'r',message:'hello'};
  expect(submittedMessages([{role:'user',text:'hello'}],[],r)).toEqual([]);
  expect(submittedMessages([],[{runId:'r',text:'hello'}],r)).toHaveLength(1);
 });
 it('shows a whitespace-normalized broker receipt only once before indexing',()=>{
  const run={id:'r',message:'hello',created_at:'2026-11-15T09:00:00Z'};
  const sent=[{runId:'r',text:'  hello  ',ts:'2026-11-15T09:00:01Z'}];
  expect(submittedMessages([],sent,run)).toHaveLength(1);
  expect(submittedMessages([{role:'user',text:'hello',ts:'2026-11-15T09:00:02Z'}],sent,run)).toHaveLength(0);
 });
 it('explains native writer collisions while raw error remains available',()=>{
  expect(nativeRunError('thread already has an active writer')).toContain('native Codex client');
  expect(nativeRunError('Something else')).toBe('Something else');
 });
});
