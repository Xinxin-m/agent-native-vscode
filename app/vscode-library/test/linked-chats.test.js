'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{ownRun,moveDraft}=require('../core');
const linked={id:'r2',key:'codex-b',conversation_key:'claude-a',source_key:'claude-a',handoff:true};
test('a chat never shows the run of a linked chat that a model switch started',()=>{
 assert.equal(ownRun('claude-a',undefined,linked),false);assert.equal(ownRun('claude-a',{id:'r1',key:'claude-a'},linked),false);
 assert.equal(ownRun('claude-a',undefined,{...linked,key:''}),false,'also before the linked chat has an ID');assert.equal(ownRun('codex-b',undefined,linked),true);
});
test('its own runs, a first run without an ID, and the automatic continuation of the shown run are shown',()=>{
 assert.equal(ownRun('claude-a',undefined,{id:'r1',key:'claude-a'}),true);assert.equal(ownRun('new',undefined,{id:'r1',key:''}),true);
 const next={...linked,provider_switch_from:{run_id:'r1'}};
 assert.equal(ownRun('claude-a',{id:'r1',key:'claude-a'},next),true);assert.equal(ownRun('claude-a',undefined,next),false);
 assert.equal(ownRun('claude-a',next,{id:'r3',key:'codex-b'}),true,'follow-up turns of the continuation');assert.equal(ownRun('claude-a',undefined,null),false);
});
test('a draft follows the continuation, but never replaces another draft or retargets an unconfirmed request',()=>{
 const empty=()=>({text:'',attachments:[],pending:null}),typed=text=>({...empty(),text});
 const drafts={a:typed('next'),b:empty()};assert.equal(moveDraft(drafts,'a','b'),true);assert.equal(drafts.b.text,'next');assert.equal(drafts.a,undefined);
 const both={a:typed('one'),b:typed('two')};assert.equal(moveDraft(both,'a','b'),false);assert.deepEqual([both.a.text,both.b.text],['one','two']);
 const waiting={a:{...typed('sent'),pending:{key:'a'}}};assert.equal(moveDraft(waiting,'a','b'),false);assert.equal(waiting.a.text,'sent');
 const kept={a:empty(),b:typed('two')};assert.equal(moveDraft(kept,'a','b'),true);assert.equal(kept.b.text,'two');assert.equal(moveDraft({},'a','b'),true);
});
