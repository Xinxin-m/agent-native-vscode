'use strict';
// Random tab sequences through the real host and webview code: unsent text is never lost and never lands in another chat's composer.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ts=require('../../../vscode/node_modules/typescript'),identity=require('../chat-identity.cjs'),{resourceKey}=require('../panes.cjs');
const read=p=>fs.readFileSync(path.join(__dirname,p),'utf8'),host=read('../extension.cjs');
const between=(from,to)=>{const start=host.indexOf(from),end=host.indexOf(to,start);assert.ok(start>0&&end>start,from);return host.slice(start,end);};
const compile=p=>new vm.Script(`(function(exports,require,localStorage){${ts.transpileModule(read(p).replaceAll('globalThis.localStorage','localStorage'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText}\n})`);
const load=(script,storage)=>{const exports={};script.runInThisContext()(exports,()=>({useSyncExternalStore(){},steeringMessage(){}}),storage);return exports;};
const storeCode=compile('../../ui/src/state/conversations.ts'),stateCode=compile('../../ui/src/native/resourceState.ts'),{pageResource,restoredStorage,resourceState}=load(stateCode),{detachedState}=load(compile('../../ui/src/chat/sharedRuns.ts'));
const hostCode=new vm.Script(between(' const chatStateName=',' function connect(view,kind,resource,key){')+between(" context.subscriptions.push(vscode.window.registerWebviewPanelSerializer('library.conversation'"," require('./tab-cleanup.cjs')")+';this.chatStorage=chatStorage;');
const moveCode=new vm.Script(`(function(view){let {resource,key}=view,kind='chat',storageKey='draft:'+key;return async m=>{const r=await (async()=>{${between("   if(m.action==='chatMoved'){","   if(m.action==='api'){")}})();view.resource=resource;view.key=key;return r;}})`);
function world(random){
 const saved={},panels=new Map(),pick=list=>list[Math.floor(random()*list.length)],chats=['claude-a','codex-x'],typed=new Map(),log=[];let serial=0,tabs=[];
 const context={subscriptions:[],workspaceState:{get:(k,d)=>k in saved?saved[k]:d,update:async(k,v)=>{if(v===undefined)delete saved[k];else saved[k]=v;}}};
 const scope={...identity,panels,resourceKey,context,Error,Promise,vscode:{commands:{executeCommand:async()=>{}},window:{registerWebviewPanelSerializer:(_id,s)=>s}},connect:(view,_kind,resource,key)=>show(view,resource,key)};
 vm.createContext(scope);hostCode.runInContext(scope);
 function show(view,resource,key){
  Object.assign(view,{resource,key,moved:undefined,boot:{id:'page'+serial++,resource,storage:scope.chatStorage(resource.key)}});page(view);
 }
 // The webview side: runs when a tab opens and again when its page is recreated in another window.
 function page(view){
  if(view.state?.moved?.page===view.boot.id)view.moved=view.state.moved;const resource=view.resource=pageResource(view.boot,view.state),values=restoredStorage(resource,view.boot.storage,view.state?.storage,view.state?.page===view.boot.id);
  const keep=()=>{view.state=JSON.parse(JSON.stringify({storage:values,resource:resourceState(view.resource,values),page:view.boot.id,...(view.moved?{moved:view.moved}:{})}));};keep();
  view.store=load(storeCode,{getItem:k=>values[k]??null,setItem:(k,v)=>{values[k]=v;keep();if(!view.slow)view.flush();}});view.flush=()=>{saved['draft:'+view.key]={...values};};
  view.id=view.store.conversationIdentity(resource);view.store.conversations.get(view.id,{nativeKey:resource.key,provider:resource.key.split('-')[0]});view.move=moveCode.runInContext(scope)(view);
  view.store.conversations.hydrate(view.id,{}); // a pane saves its state as soon as its chat and defaults have loaded
 }
 const record=view=>view.store.conversations.get(view.id),shows=view=>record(view).nativeKey;
 // _library.revealExisting matches a tab's saved chat key or the chat it shows.
 const showing=key=>tabs.find(t=>t.state.resource.key===key||t.state.resource.meta?.nativeKey===key);
 const open=key=>{const k='chat:'+key;if(panels.has(k))return panels.get(k);const hidden=!identity.linkedKey(key,saved['draft:'+k])&&showing(key);if(hidden)return hidden;const view={};tabs.push(view);panels.set(k,view);show(view,{kind:'chat',key},k);return view;};
 const steps={
  open(){const key=pick(chats);log.push('open '+key);const view=open(key);if(view.key==='chat:'+key&&!identity.linkedKey(key,saved['draft:chat:'+key]))return;},
  type(){const view=pick(tabs);if(!view)return;const word='t'+serial++;log.push(`type ${word} in ${shows(view)}`);typed.set(word,shows(view));view.slow=random()<.3; // the host copy can lag until the next save, but not past a close or reuse
   view.store.conversations.patch(view.id,{text:(record(view).text+' '+word).trim()});},
  async switch(){const view=pick(tabs);if(!view||chats.length>7)return;const next=(random()<.5?'claude-':'codex-')+'n'+serial++,run={id:'r'+serial++,key:'',handoff:true,provider:next.split('-')[0]};
   view.slow=false;const {conversations}=view.store,text=record(view).text;for(const word of text.split(' '))typed.delete(word);conversations.prepare(view.id,{message:text});conversations.accepted(view.id,run);
   if(random()<.2){log.push('switch without an ID in '+shows(view));return;}
   chats.push(next);log.push(`switch ${shows(view)} -> ${next}`);conversations.patch(view.id,{nativeKey:next,nativeProvider:run.provider});
   if(random()<.15){log.push('  (interrupted before the tab moved)');return;}
   if(random()<.2){log.push('  (linked chat opened elsewhere first)');const other={};tabs.push(other);panels.set('chat:'+next,other);show(other,{kind:'chat',key:next},'chat:'+next);}
   if(await view.move({action:'chatMoved',key:next})===true)view.moved={page:view.boot.id,key:next};else{log.push('  (move refused)');conversations.hydrate(view.id,detachedState(view.resource.key));}
   conversations.hydrate(view.id,{});},
  recreate(){const view=pick(tabs);if(!view)return;log.push('move to another window: '+view.key);page(view);},
  close(){const view=pick(tabs);if(!view)return;if(view.slow)view.flush();log.push('close '+view.key);tabs=tabs.filter(t=>t!==view);if(panels.get(view.key)===view)panels.delete(view.key);},
  async reload(){log.push('reload');const old=tabs.sort(()=>random()-.5);panels.clear();tabs=[];for(const {state} of old){const view={state};tabs.push(view);await context.subscriptions[0].deserializeWebviewPanel(view,state);}},
  reuse(){const view=pick(tabs),key=pick(chats);if(!view||record(view).text||panels.has('chat:'+key)||showing(key))return;log.push(`reuse ${view.key} for ${key}`);if(view.slow)view.flush();view.slow=false;if(panels.get(view.key)===view)panels.delete(view.key);panels.set('chat:'+key,view);show(view,{kind:'chat',key},'chat:'+key);},
 };
 const words=text=>String(text||'').split(' ').filter(Boolean);
 function check(){
  for(const view of tabs)for(const word of words(record(view).text))if(typed.has(word))assert.equal(shows(view),typed.get(word),`${word} is in the composer of ${shows(view)}\n${log.join('\n')}`);
 }
 async function finish(){
  while(tabs.length)await (async()=>{const view=tabs.pop();if(view.slow)view.flush();if(panels.get(view.key)===view)panels.delete(view.key);})();
  const found=new Map();for(const key of [...chats,...chats]){const view=open(key);assert.equal(shows(view),key,`opening ${key} shows ${shows(view)}\n${log.join('\n')}`);
   for(const word of words(record(view).text))found.set(word,[key,'composer']);for(const c of record(view).conflicts)for(const word of words(c.text))if(!found.has(word))found.set(word,[key,'saved draft']);}
  for(const [word,key] of typed){const at=found.get(word);assert.ok(at,`${word} typed in ${key} is lost\n${log.join('\n')}`);if(at[1]==='composer')assert.equal(at[0],key,`${word} moved to the composer of ${at[0]}\n${log.join('\n')}`);}
 }
 return {steps,check,finish,pick};
}
test('random open, type, switch, close, reload and reuse sequences keep every unsent draft with its chat',async()=>{
 for(let seed=1;seed<=1500;seed++){
  let n=seed;const random=()=>{n=(n+0x6D2B79F5)|0;let t=Math.imul(n^n>>>15,1|n);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};
  const w=world(random),names=['open','open','type','type','type','switch','switch','close','reload','reuse','recreate'];
  for(let i=0;i<22;i++){await w.steps[w.pick(names)]();w.check();}await w.finish();
 }
});
