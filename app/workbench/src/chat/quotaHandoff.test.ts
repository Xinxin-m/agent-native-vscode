import {describe,it,expect} from 'vitest';
import {providerSwitchDivider,showPreviousConversation,switchStatusNotice} from './quotaHandoff';
import {sharedRunPatch,submittedMessages} from './sharedRuns';
describe('quota handoff',()=>{
 it('says nothing when a chat only moved to another account',()=>{
  for(const run of [{account_id:'b',continuation:{mode:'native_resume',reason:'account'}},{account_id:'b',continuation:{mode:'linked_handoff',reason:'account'}},{quota_failover:{status:'continued',to_account_id:'b'}},{quota_failover_from:{account_id:'a'},account_id:'b'}]){
   expect(switchStatusNotice(run)).toBe('');
   expect(providerSwitchDivider(run,{source:'claude',source_key:'claude-a',source_provider:'claude'})).toBe('');
  }
 });
 it('marks a linked chat that changed provider, on the first run and later',()=>{
  expect(providerSwitchDivider({provider:'codex',continuation:{reason:'provider',from_provider:'claude'}},undefined)).toBe('Switched from Claude to Codex');
  expect(providerSwitchDivider({},{source:'codex',source_provider:'claude'})).toBe('Switched from Claude to Codex');
  expect(providerSwitchDivider({provider:'codex',provider_switch_from:{provider:'claude',run_id:'old'}},undefined)).toBe('Switched from Claude to Codex');
 });
 it('reports switching, blocked and offered truthfully',()=>{
  expect(switchStatusNotice({quota_failover:{status:'switching',from_account_id:'a',to_account_id:'b'}})).toContain('Switching');
  expect(switchStatusNotice({quota_failover:{status:'blocked',reason:'unsafe'}})).toContain('unsafe');
  expect(switchStatusNotice({status:'failed',provider_switch:{status:'offered',to:'codex',automatic:false,reason:'Every Claude account has reached its usage limit.'}}))
   .toBe('Every Claude account has reached its usage limit. Use Continue in Codex below to keep going in this chat.');
  expect(switchStatusNotice({provider_switch:{status:'offered',to:'claude',automatic:true,reason:'Every Codex account has reached its usage limit.'}})).toContain('Continuing this chat in Claude.');
 });
 it('shows the user message of a provider continuation',()=>{
  expect(submittedMessages([],[],{id:'new',message:'Now the table',provider_switch_from:{run_id:'old'}}).map((m:any)=>m.text)).toEqual(['Now the table']);
 });
 it('does not present the continuation directive as a user message',()=>{
  expect(submittedMessages([],[],{id:'new',message:'internal continuation',quota_failover_from:{run_id:'old'}})).toEqual([]);
 });
 it('never links native resume to its own history',()=>{
  expect(showPreviousConversation({key:'claude-s',source_key:'claude-s',quota_failover_from:{mode:'native_resume'}})).toBe(false);
  expect(showPreviousConversation({key:'claude-b',source_key:'claude-a',quota_failover_from:{mode:'linked_handoff'}})).toBe(true);
 });
 it('follows only after current terminal and retains draft',()=>{
  const state={runId:'old',text:'draft',attachments:['a']};
  expect(sharedRunPatch(state,{id:'old',status:'running'},{id:'new',key:'k'})).toEqual({});
  expect(sharedRunPatch(state,{id:'old',status:'failed'},{id:'new',key:'k'})).toEqual({runId:'new',nativeKey:'k',nativeProvider:undefined});
 });
});
