'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createChatHistory}=require('../chat-history.cjs');
const path=key=>'/api/chat?'+new URLSearchParams({key});
function setup(answer=key=>({key,turns:[{text:'reply'}]})){let time=0;const asked=[];
 const history=createChatHistory(async p=>{asked.push(p);return answer(new URLSearchParams(p.split('?')[1]).get('key'))},{now:()=>time});
 return {history,asked,wait:ms=>{time+=ms}};
}
test('a first opening is read once, before the view asks',async()=>{
 const {history,asked}=setup();
 assert.equal(history.opening('a b'),undefined);assert.equal((await history.request(path('a b'))).key,'a b');assert.deepEqual(asked,[path('a b')]);
});
test('a chat opened again shows at once and is still read again',async()=>{
 let text='old';const {history,asked}=setup(key=>({key,turns:[{text}]}));
 history.opening('a');await history.request(path('a'));text='new';
 assert.equal(history.opening('a').turns[0].text,'old');assert.equal((await history.request(path('a'))).turns[0].text,'new');assert.equal(asked.length,2);
 assert.equal(history.opening('a').turns[0].text,'new');
});
test('later reads and a view that asks late get a fresh answer',async()=>{
 const {history,asked,wait}=setup();history.opening('a');await history.request(path('a'));await history.request(path('a'));assert.equal(asked.length,2);
 history.opening('a');wait(10_000);await history.request(path('a'));assert.equal(asked.length,4);
});
test('a failed first read reaches the view, and the next try can succeed',async()=>{
 let fail=true;const {history}=setup(key=>{if(fail)throw Error('offline');return {key,turns:[]}});
 history.opening('a');await assert.rejects(history.request(path('a')),/offline/);assert.equal(history.opening('a'),undefined);
 await assert.rejects(history.request(path('a')));fail=false;assert.equal((await history.request(path('a'))).key,'a');
});
test('a chat that can no longer be read is dropped, and only 40 are held',async()=>{
 let gone=false;const {history}=setup(key=>{if(gone)throw Error('deleted');return {key,turns:[]}});
 for(let i=0;i<41;i++)await history.request(path('k'+i));
 assert.equal(history.opening('k0'),undefined);assert.equal(history.opening('k40').key,'k40');
 history.forget('k40');assert.equal(history.opening('k40'),undefined);
});
test('a very long chat is not held',async()=>{
 const {history}=setup(key=>({key,turns:[{text:'x'.repeat(4_000_000)}]}));await history.request(path('a'));assert.equal(history.opening('a'),undefined);
});
