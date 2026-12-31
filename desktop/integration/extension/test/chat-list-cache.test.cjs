'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createChatListCache}=require('../chat-list-cache.cjs');
const base='http://127.0.0.1:1',at=Date.parse('2026-12-31T10:00:00Z');
const chat=(key,extra)=>({key,title:'Chat '+key,sidebar_visible:true,ts_last:'2026-12-31T09:00:00Z',first_prompt:'private text',live_status:'working',...extra});
const state=(chats,assignments={})=>({revision:'r1',chats,projects:{projects:[{id:'p',name:'P'}],assignments,manual_assignments:{x:'p'}},config:{sidebar_list:'recent',user_context:'private'}});
function folder(t){const dir=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'lc-list-')),'storage');t.after(()=>fs.rmSync(path.dirname(dir),{recursive:true}));return dir}
const open=(dir,now=at)=>createChatListCache(dir,{now:()=>now});
const save=(dir,value)=>{const cache=open(dir);cache.update(base,value);cache.flush()};

test('the next start shows the chats, projects and time of the last list',t=>{
 const dir=folder(t),cache=open(dir);
 cache.updateTasks({managed_projects:[{id:'p',name:'P'}],project_aliases:{old:'p'},tasks:['large']});
 cache.update(base,state([chat('a')],{a:'p',hidden:'p'}));cache.flush();
 const saved=open(dir).load(base);
 assert.deepEqual(saved.chats.map(c=>c.title),['Chat a']);assert.equal(saved.saved_at,at);
 assert.deepEqual(saved.projects.assignments,{a:'p'});assert.deepEqual(saved.tasks,{managed_projects:[{id:'p',name:'P'}],project_aliases:{old:'p'}});
 assert.deepEqual(fs.readdirSync(dir),['chat-list.json'],'no temporary file is left');
 assert.equal(fs.statSync(path.join(dir,'chat-list.json')).mode&0o077,0,'only she can read it');
});
test('subagent rows, prompts, settings and running marks are not saved',t=>{
 const dir=folder(t);save(dir,state([chat('a'),chat('child',{sidebar_visible:false})]));
 const text=fs.readFileSync(path.join(dir,'chat-list.json'),'utf8');
 for(const word of ['child','private','working','manual_assignments'])assert.ok(!text.includes(word),word);
});
test('a chat deleted or archived on the server leaves the saved list with the next list',t=>{
 const dir=folder(t);save(dir,state([chat('a'),chat('b'),chat('c')]));save(dir,state([chat('a'),chat('b',{archived:true})]));
 assert.deepEqual(open(dir).load(base).chats.map(c=>[c.key,!!c.archived]),[['a',false],['b',true]]);
});
test('a long history keeps flagged chats and the newest 3,000',t=>{
 const dir=folder(t),many=Array.from({length:3500},(_,i)=>chat('k'+i,{ts_last:new Date(at-i*60000).toISOString()}));
 many.at(-1).flagged=true;save(dir,state(many));
 const keys=open(dir).load(base).chats.map(c=>c.key);
 assert.equal(keys.length,3000);assert.equal(keys[0],'k3499');assert.ok(keys.includes('k0')&&!keys.includes('k3400'));
});
test('a missing, broken, foreign, old or future list is ignored',t=>{
 const dir=folder(t),file=path.join(dir,'chat-list.json');
 assert.equal(open(dir).load(base),undefined);save(dir,state([chat('a')]));
 assert.equal(open(dir).load('http://127.0.0.1:2'),undefined);
 assert.equal(open(dir,at+15*86400000).load(base),undefined);assert.equal(open(dir,at-1000).load(base),undefined);
 const good=JSON.parse(fs.readFileSync(file));assert.ok(open(dir).load(base));
 for(const text of ['','{"version":1',JSON.stringify({...good,version:0}),JSON.stringify({...good,chats:[{key:'a'}]}),JSON.stringify({...good,projects:null}),'null']){
  fs.writeFileSync(file,text);assert.equal(open(dir).load(base),undefined,text.slice(0,40));
 }
});
test('a folder that cannot be written does not stop the app',t=>{
 const dir=folder(t);fs.writeFileSync(dir,'a file is in the way');t.mock.method(console,'error',()=>{});
 assert.doesNotThrow(()=>save(dir,state([chat('a')])));assert.equal(console.error.mock.callCount(),1);
});
test('the first list is saved after 2 seconds, later ones at most every 30',t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:at});const dir=folder(t),cache=createChatListCache(dir,{now:Date.now});
 const titles=()=>open(dir,Date.now()).load(base)?.chats[0].title;
 cache.update(base,state([chat('a',{title:'one'})]));t.mock.timers.tick(1999);assert.equal(titles(),undefined);t.mock.timers.tick(1);assert.equal(titles(),'one');
 cache.update(base,state([chat('a',{title:'two'})]));cache.update(base,state([chat('a',{title:'three'})]));
 t.mock.timers.tick(29999);assert.equal(titles(),'one');t.mock.timers.tick(1);assert.equal(titles(),'three');
});
