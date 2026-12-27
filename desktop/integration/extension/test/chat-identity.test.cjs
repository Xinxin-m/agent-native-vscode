'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const identity=require('../chat-identity.cjs'),{splitStorage,linkedKey,hasUserContent,nativeChatKey}=identity;
const {resourceKey}=require('../panes.cjs');
const PREFIX='library.workbench.conversation.',ALIASES='library.workbench.conversation-aliases';
const aliases={'claude-a':'chat:claude-a','codex-b':'chat:claude-a','claude-c':'chat:claude-a'};
const saved=(record,map=aliases,id='chat:claude-a')=>({[PREFIX+id]:JSON.stringify({version:1,record:{id,text:'',attachments:[],...record}}),...(map?{[ALIASES]:JSON.stringify(map)}:{}),'library.last-model.claude':'"opus"'});
const clean={'library.last-model.claude':'"opus"'},own=values=>JSON.parse(values[PREFIX+'chat:claude-a']).record;

test('state showing a linked chat moves to that chat under its own name, and the source chat opens clean',()=>{
 const record={nativeKey:'claude-c',runId:'r3',text:'typed for c',pending:{payload:{request_id:'q'}},conflicts:[{text:'old'}]},stuck=saved(record);
 assert.equal(linkedKey('claude-a',stuck),'claude-c');
 const split=splitStorage('claude-a',stuck);assert.deepEqual(split.values,clean);
 assert.equal(split.linked.key,'claude-c');assert.deepEqual(split.linked.values,{...clean,...saved(record,null,'chat:claude-c')});
 assert.equal(splitStorage('claude-c',split.linked.values).values,split.linked.values,'the moved state is that chat\'s own');
});
test('a linked chat that is open or has unsent content is left alone; the text becomes a saved draft, never composer text',()=>{
 const stuck=saved({nativeKey:'claude-c',runId:'r3',text:'typed for c',attachments:[{id:'f'}],revision:4,conflicts:[{text:'old'}]});
 const split=splitStorage('claude-a',stuck,()=>false,9);assert.equal(split.linked,undefined);
 assert.deepEqual(own(split.values),{id:'chat:claude-a',text:'',attachments:[],revision:4,conflicts:[{text:'old'},{text:'typed for c',attachments:[{id:'f'}],at:9,source:'Unsent draft from a linked chat.'}]});
});
test('state that belongs to the chat, a switch without an ID yet, and unreadable state are untouched',()=>{
 for(const record of [{nativeKey:'claude-a',runId:'r1',text:'draft'},{nativeKey:'claude-a',runId:'r2',pending:{payload:{}},sent:[{runId:'r2',text:'x'}]}]){const mine=saved(record);assert.equal(splitStorage('claude-a',mine).values,mine);}
 for(const values of [{},{[PREFIX+'chat:claude-a']:'not json',[ALIASES]:'{'}])assert.equal(splitStorage('claude-a',values).values,values);
 assert.deepEqual(splitStorage('claude-a').values,{});
});
test('user content and native keys are recognized',()=>{
 for(const record of [{text:'x'},{attachments:[1]},{pending:{}},{steering:{}},{remotePending:{}},{conflicts:[1]},{answerDrafts:{q:'y'}}])assert.equal(hasUserContent(saved(record)),true);
 for(const values of [undefined,{},saved({runId:'r',nativeKey:'claude-c',conflicts:[],answerDrafts:{q:''}}),{[PREFIX+'x']:'bad'}])assert.equal(hasUserContent(values),false);
 for(const key of ['claude-0e304884-d4cd','codex-01a2b60a'])assert.equal(nativeChatKey(key),true);
 for(const key of ['',null,'claude-','other-1','claude-a/../b','claude-a b'])assert.equal(nativeChatKey(key),false);
});
const source=fs.readFileSync(path.join(__dirname,'../extension.cjs'),'utf8');
const between=(from,to)=>{const start=source.indexOf(from),end=source.indexOf(to,start);assert.ok(start>0&&end>start,from);return source.slice(start,end);};
const memento=state=>({get:(k,d)=>k in state?state[k]:d,update:async(k,v)=>{if(v===undefined)delete state[k];else state[k]=v;}});
function tab(state,panels=new Map()){
 const view={},commands=[],scope={...identity,panels,view,resourceKey,Error,Promise,vscode:{commands:{executeCommand:async(...args)=>{commands.push(args);}}},context:{workspaceState:memento(state)}};
 vm.runInNewContext(`let kind='chat',resource={kind:'chat',key:'claude-a',title:'A'},key='chat:claude-a',storageKey='draft:'+key;panels.set(key,view);this.move=async m=>{${between("   if(m.action==='chatMoved'){","   if(m.action==='api'){")}};this.now=()=>({resource,key,storageKey});`,scope);
 return {view,panels,commands,move:key=>scope.move({action:'chatMoved',key}),now:scope.now};
}
test('a tab that switched model takes the linked chat identity, keeps its tab group, and frees the source chat',async()=>{
 const state={'draft:chat:claude-a':{v:'state'}},t=tab(state);
 assert.equal(await t.move('codex-b'),true);
 assert.equal(t.panels.has('chat:claude-a'),false);assert.equal(t.panels.get('chat:codex-b'),t.view);
 assert.deepEqual(state,{'draft:chat:codex-b':{v:'state'}});assert.deepEqual(t.commands,[['_library.renameTabKey','chat:claude-a','chat:codex-b']]);
 assert.equal(t.now().resource.key,'codex-b');assert.equal(t.now().storageKey,'draft:chat:codex-b');
 assert.equal(await t.move('codex-b'),true,'repeating the move changes nothing');assert.equal(t.commands.length,1);
 await assert.rejects(t.move('../x'),/Invalid linked chat/);
});
test('another open tab, an unsent draft of the linked chat, and a closed tab are never overwritten',async()=>{
 const other={},open=tab({'draft:chat:claude-a':{v:1}},new Map([['chat:codex-b',other]]));
 assert.equal(await open.move('codex-b'),false);assert.equal(open.panels.get('chat:codex-b'),other);assert.equal(open.panels.get('chat:claude-a'),open.view);
 const draft=saved({text:'unsent'}),state={'draft:chat:claude-a':{v:1},'draft:chat:codex-b':draft},drafted=tab(state);
 assert.equal(await drafted.move('codex-b'),false);assert.equal(state['draft:chat:codex-b'],draft);
 const closed=tab({'draft:chat:claude-a':{v:1}});closed.panels.delete('chat:claude-a');
 assert.equal(await closed.move('codex-b'),false);assert.equal(closed.panels.size,0,'a disposed panel is not registered again');
});
function host(state,panels=new Map()){
 const connected=[],scope={...identity,panels,resourceKey,context:{subscriptions:[],workspaceState:memento(state)},connect:(panel,kind,resource,key)=>connected.push([resource.key,key]),vscode:{window:{registerWebviewPanelSerializer:(_id,s)=>s}}};
 vm.runInNewContext(between(' const chatStateName=',' function connect(view,kind,resource,key){')+between(" context.subscriptions.push(vscode.window.registerWebviewPanelSerializer('library.conversation'"," require('./tab-cleanup.cjs')")+';this.chatStorage=chatStorage;',scope);
 return {connected,panels,storage:scope.chatStorage,restore:state=>scope.context.subscriptions[0].deserializeWebviewPanel({dispose(){}},state)};
}
test('opening a stuck source chat gives both chats their own saved state',()=>{
 const state={'draft:chat:claude-a':saved({nativeKey:'claude-c',runId:'r3',text:'typed for c'})},h=host(state);
 assert.deepEqual(h.storage('claude-a'),clean);assert.equal(JSON.parse(state['draft:chat:claude-c'][PREFIX+'chat:claude-c']).record.text,'typed for c');
 const open=host({'draft:chat:claude-a':saved({nativeKey:'claude-c',text:'typed for c'})},new Map([['chat:claude-c',{}]]));
 assert.equal(own(open.storage('claude-a')).conflicts[0].text,'typed for c','an open tab of the linked chat is not written behind its back');
});
test('a restored stuck tab comes back as the linked chat it shows, unless that chat is open or has its own draft',async()=>{
 const stuck=saved({nativeKey:'claude-c',runId:'r3',text:'old'}),tabState={resource:{kind:'chat',key:'claude-a'},storage:stuck};
 const h=host({'draft:chat:claude-a':stuck});await h.restore(tabState);assert.deepEqual(h.connected,[['claude-c','chat:claude-c']]);
 for(const taken of [host({},new Map([['chat:claude-c',{}]])),host({'draft:chat:claude-c':saved({text:'newer draft'},null,'chat:claude-c')})]){await taken.restore(tabState);assert.deepEqual(taken.connected,[['claude-a','chat:claude-a']]);assert.equal(own(taken.storage('claude-a')).conflicts[0].text,'old');}
 const plain=host({});await plain.restore({resource:{kind:'chat',draftId:'d'}});assert.deepEqual(plain.connected,[[undefined,'chat:d']]);
});
