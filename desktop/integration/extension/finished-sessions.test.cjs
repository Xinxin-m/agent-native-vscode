const {test}=require('node:test');const assert=require('node:assert/strict');
const {eligible}=require('./finished-sessions.cjs');
const now=Date.now();const key='codex-abc';const chat={kind:'chat',key};
const base={healthy:true,runs:[],attention:[],liveSessions:[],chats:[{key}],now};
test('healthy indexed historical chats with no observed work are idle',()=>assert.equal(eligible(chat,base),true));
test('keeps drafts, non-chat tabs, unindexed chats, and unavailable snapshots',()=>{
 for(const [resource,data] of [[{kind:'file',key},base],[{kind:'chat',draftId:'d'},base],[{...chat,draftId:'d'},base],[{kind:'chat',key:'missing'},base],[chat,{...base,healthy:false}]])assert.equal(eligible(resource,data),false);
});
test('active, waiting, unknown, or incomplete run snapshots take priority over older terminal runs',()=>{
 for(const status of ['queued','starting','running','waiting_input','waiting_approval','interrupting','mystery',undefined])assert.equal(eligible(chat,{...base,runs:[{key,status:'completed',created_at:'2020-01-01'},{key,status,created_at:'2026-01-01'}]}),false);
 assert.equal(eligible(chat,{...base,runs:Array.from({length:100},()=>({key,status:'completed'}))}),false);
 assert.equal(eligible(chat,{...base,runs:[{key,status:'completed'}]}),true);
});
test('live and attention ambiguity fails closed, fresh verified idle can close',()=>{
 const live=(status,observed_at=now/1000)=>({chat_key:key,alive:true,status,observed_at});
 for(const row of [live('running'),live('waiting'),live('unknown'),live('idle',now/1000-300),{chat_key:key,alive:true,status:'idle'}])assert.equal(eligible(chat,{...base,liveSessions:[row]}),false);
 assert.equal(eligible(chat,{...base,liveSessions:[live('idle')]}),true);
 assert.equal(eligible(chat,{...base,attention:[{key}]}),false);
});
test('preserves unrelated and mixed-pane entries independently',()=>{
 const rows=[chat,{kind:'file',key:'file'},{kind:'chat',key:'other'}, {kind:'chat',draftId:'x'}];
 const state={...base,chats:[...base.chats,{key:'other'}],runs:[{key:'other',status:'running'}]};
 assert.deepEqual(rows.map(row=>eligible(row,state)),[true,false,false,false]);
});
