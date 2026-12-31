'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const path=require('node:path');const ts=require('../../../vscode/node_modules/typescript');
const base=path.join(__dirname,'../../../vscode/src/vs/workbench/browser/parts/editor');
function compile(name,require){const box={exports:{},require};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(base,name),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,box);return box.exports;}
const {TabGroupModel}=compile('libraryTabGroupModel.ts',()=>({}));
const {planPaneArrangement}=compile('libraryPaneArrangement.ts',()=>({}));
class WebviewInput{} class CustomEditorInput extends WebviewInput{}
let uuid=0;
const registered={};const groupService={},storageService={},quickService={},notificationService={},instantiationService={};
const serializers=new Map();
const mod=compile('libraryTabGroups.ts',id=>{
 if(id.endsWith('uuid.js'))return {generateUuid:()=> 'test-group-'+(++uuid)};
 if(id.endsWith('quickInput.js'))return {IQuickInputService:quickService};
 if(id.endsWith('notification.js'))return {INotificationService:notificationService};
 if(id.endsWith('instantiation.js'))return {IInstantiationService:instantiationService};
 if(id.endsWith('platform.js'))return {Registry:{as:()=>({getEditorSerializer:editor=>serializers.get(typeof editor==='string'?editor:editor.typeId)})}};
 if(id.endsWith('event.js'))return {Emitter:class{event(){} fire(){}}};
 if(id.endsWith('commands.js'))return {CommandsRegistry:{registerCommand:(id,fn)=>registered[id]=fn}};
 if(id.endsWith('customEditorInput.js'))return {CustomEditorInput};if(id.endsWith('webviewEditorInput.js'))return {WebviewInput};
 if(id.endsWith('editorGroupsService.js'))return {IEditorGroupsService:groupService,GroupsOrder:{GRID_APPEARANCE:2}};
 if(id.endsWith('storage.js'))return {IStorageService:storageService,StorageScope:{WORKSPACE:1},StorageTarget:{MACHINE:1}};
 if(id.endsWith('libraryChatIdentity.js'))return compile('libraryChatIdentity.ts',()=>({}));
 if(id.endsWith('libraryPaneArrangement.js'))return {planPaneArrangement};
 if(id.endsWith('editor.js'))return {EditorsOrder:{SEQUENTIAL:0},EditorExtensions:{EditorFactory:'test'},EditorInputCapabilities:{CannotClose:1},isEditorCommandsContext:arg=>typeof arg?.groupId==='number'};
 if(id.endsWith('editorTransferVeto.js'))return {getEditorsTransferVeto:(editors,source,target)=>editors.find(editor=>typeof editor.canMove(source,target)==='string')};
 if(id.endsWith('libraryTabGroupModel.js'))return {TabGroupModel};return {};
});
test('automatic regroup moves matching tabs together and chats-only removes file membership',async()=>{
 const chat=new WebviewInput();chat.webview={state:JSON.stringify({resource:{kind:'chat',key:'a'}})};
 const file={resource:{toString:()=> 'file:///project/a.md'}};const other={resource:{toString:()=> 'file:///else/b'}};
 const editors=[chat,other,file];const pane={id:1,getEditors:()=>editors.slice(),contains:editor=>editors.includes(editor),focus(){},moveEditor(editor,_target,{index}){editors.splice(editors.indexOf(editor),1);editors.splice(index,0,editor);}};
 const groups={groups:[pane],getGroups:()=>[pane],getGroup:id=>id===pane.id?pane:undefined,activeGroup:pane,enforcePartOptions(options){assert.equal(options.closeEmptyGroups,false);return {dispose(){}};}},storage={get(){},store(){}};const accessor={get(id){return id===groupService?groups:storage;}};
 const data={assignments:{a:'p'},projects:[{id:'p',name:'P',prefixes:['file:///project']}],includeFiles:true};
 await registered['_library.groupTabsByProject'](accessor,data);
 assert.deepEqual(editors,[chat,file,other]);assert.equal(mod.tabGroups(storage).groupFor('1','file:file:///project/a.md').name,'P');
 await registered['_library.groupTabsByProject'](accessor,{...data,includeFiles:false});
 assert.equal(mod.tabGroups(storage).groupFor('1','file:file:///project/a.md'),undefined);assert.equal(mod.tabGroups(storage).groupFor('1','chat:a').name,'P');
});

test('submitted drafts group by their native conversation without changing stable tab identity',async()=>{
 const submitted=new WebviewInput();submitted.webview={state:JSON.stringify({resource:{kind:'chat',draftId:'draft-one',meta:{nativeKey:'server-one'}}})};
 const unsent=new WebviewInput();unsent.webview={state:JSON.stringify({resource:{kind:'chat',draftId:'draft-unsent'}})};
 const unassigned=new WebviewInput();unassigned.webview={state:JSON.stringify({resource:{kind:'chat',draftId:'draft-unassigned',meta:{nativeKey:'server-unassigned'}}})};
 const editors=[submitted,unsent,unassigned];const pane={id:2,getEditors:()=>editors.slice(),contains:editor=>editors.includes(editor),focus(){},moveEditor(editor,_target,{index}){editors.splice(editors.indexOf(editor),1);editors.splice(index,0,editor);}};
 const groups={groups:[pane],getGroups:()=>[pane],getGroup:id=>id===pane.id?pane:undefined,activeGroup:pane,enforcePartOptions(options){assert.equal(options.closeEmptyGroups,false);return {dispose(){}};}},storage={get(){},store(){}};const accessor={get(id){return id===groupService?groups:storage;}};
 await registered['_library.groupTabsByProject'](accessor,{assignments:{'server-one':'p'},projects:[{id:'p',name:'Project',prefixes:[]}],includeFiles:false});
 const model=mod.tabGroups(storage);
 assert.deepEqual({identity:mod.tabIdentity(submitted),group:model.groupFor('2','draft:draft-one')?.name,nativeIdentityGroup:model.groupFor('2','chat:server-one'),unsent:model.groupFor('2','draft:draft-unsent')?.name,unassigned:model.groupFor('2','draft:draft-unassigned')?.name},{identity:'draft:draft-one',group:'Project',nativeIdentityGroup:undefined,unsent:'Other chats',unassigned:'Other chats'});
});

test('creation lists only the current window, includes unidentified tabs, and gathers selected pane tabs after naming',async()=>{
 const file=label=>({getName:()=>label,getDescription:()=>undefined,resource:{toString:()=>label}});
 const active=file('Current file'), other=file('Second file'), excluded=file('Other window');
 const draft=new WebviewInput();Object.assign(draft,{providerId:'claudeVSCodePanel',webview:{state:'{}'},getName:()=> 'New chat',getDescription:()=>undefined});
 const pane=(id,editors)=>({id,editors,getEditors(){return this.editors.slice()},getEditorByIndex(i){return this.editors[i]},get selectedEditors(){return this.editors.slice(0,1)},contains(editor){return this.editors.includes(editor)},moveEditor(editor,to,options){this.editors.splice(this.editors.indexOf(editor),1);to.editors.splice(options.index??to.editors.length,0,editor);return true}});
 const target=pane(11,[active]), source=pane(12,[other,draft]), aux=pane(13,[excluded]);
 const groups={groups:[target,source,aux],activeGroup:aux,getPart:p=>({getGroups:()=>p===aux?[aux]:[target,source]}),getGroup(id){return this.groups.find(p=>p.id===id)},enforcePartOptions:()=>({dispose(){}})};
 let named=false;
 const quick={createQuickPick(){
  let separator,accept,hide;
  return {onDidTriggerButton(){},onDidTriggerSeparatorButton(fn){separator=fn},onDidAccept(fn){accept=fn},onDidHide(fn){hide=fn},hide(){hide()},dispose(){},show(){
   assert.deepEqual(Array.from(this.items,x=>x.label),['Pane 1 (current)','Current file','Pane 2','Second file','New chat']);
   separator({separator:this.items[2]});
   assert.equal(this.selectedItems.length,3);
   separator({separator:this.items[2]});assert.equal(this.selectedItems.length,1);
   separator({separator:this.items[2]});accept();
  }};
 },input:async()=>named?'Three tabs':undefined};
 const storage={get(){},store(){}},accessor={get:id=>id===quickService?quick:id===groupService?groups:storage};
 const run=()=>registered['_library.createTabGroup'](accessor,{groupId:11,editorIndex:0});
 await run();assert.equal(source.editors.length,2);assert.equal(target.editors.length,1);
 named=true;await run();assert.deepEqual(target.editors,[active,other,draft]);assert.equal(source.editors.length,0);assert.deepEqual(aux.editors,[excluded]);
 const model=mod.tabGroups(storage);
 assert.equal(model.groupFor('11',mod.membershipKey(draft)).name,'Three tabs');
 draft.webview.state=JSON.stringify({sessionID:'stable'});
 assert.equal(model.groupFor('11',mod.membershipKey(draft)).name,'Three tabs');
 assert.match(model.serialize(),/chat:claude-stable/);assert.doesNotMatch(model.serialize(),/open-tab:/);
});

test('the picker reveals the open group, then restores a closed group around an already open member',async()=>{
 const file=path=>({typeId:'fixture',resource:{toString:()=>path},hasCapability:()=>false,canMove:()=>true});
 const a=file('file:///a'), b=file('file:///b'), other=file('file:///unrelated');
 serializers.set('fixture',{canSerialize:()=>true,serialize:editor=>editor.resource.toString(),deserialize:(_instantiation,path)=>file(path)});
 let focused;
 const pane=(id,editors)=>({id,editors,activeEditor:editors[0],get count(){return this.editors.length},getEditors(){return this.editors.slice()},
  contains(editor){return this.editors.includes(editor)},focus(){focused=this},
  async closeEditors(requested){if(this.vetoClose)return false;this.editors=this.editors.filter(editor=>!requested.includes(editor));return true},
  async openEditor(editor){this.activeEditor=editor},
  async openEditors(requested){this.editors.push(...Array.from(requested,item=>item.editor))},
  moveEditor(editor,target,{index}){this.editors.splice(this.editors.indexOf(editor),1);target.editors.splice(index??target.editors.length,0,editor);return true},
  moveEditors(requested,target){return requested.every(({editor,options})=>this.moveEditor(editor,target,options))},
 });
 const source=pane(21,[a,b]), target=pane(22,[other]), panes=[source,target];
 const groups={activeGroup:target,getGroups:()=>panes,getGroup:id=>panes.find(pane=>pane.id===id)};
 const storage={get(){},store(){}};
 const quick={pick:async(items,options)=>{assert.equal(options.title,'Open tab group');assert.equal(items.length,1);return items[0]}};
 const services=new Map([[groupService,groups],[storageService,storage],[quickService,quick],[notificationService,{warn:assert.fail}],[instantiationService,{}]]);
 const accessor={get:id=>services.get(id)};
 const model=mod.tabGroups(storage);
 model.assign('21','lifecycle','Research',['file:file:///a','file:file:///b']);
 model.toggle('21','lifecycle');
 await registered['_library.openTabGroup'](accessor);
 assert.equal(focused,source);assert.equal(source.activeEditor,a);assert.equal(model.groups('21')[0].collapsed,false);
 assert.deepEqual(target.editors,[other]);
 source.vetoClose=true;
 await registered['_library.closeTabGroup'](accessor,21,'lifecycle');
 assert.deepEqual(source.editors,[a,b]);assert.equal(model.savedGroups().length,0);
 source.vetoClose=false;
 await registered['_library.closeTabGroup'](accessor,21,'lifecycle');
 assert.equal(source.editors.length,0);assert.equal(model.savedGroups().length,1);
 const existing=file('file:///b');source.editors.push(existing);
 await registered['_library.openTabGroup'](accessor);
 assert.equal(focused,target);assert.equal(source.editors.length,0);
 assert.equal(target.editors[2],existing);assert.equal(target.editors[1].resource.toString(),'file:///a');
 assert.equal(model.savedGroups().length,0);assert.equal(model.groups('22')[0].id,'lifecycle');
 assert.equal(mod.moveNamedTabGroup(storage,target,source,'lifecycle',assert.fail),true);
 assert.deepEqual(Array.from(source.editors,editor=>editor.resource.toString()),['file:///a','file:///b']);
 assert.deepEqual(target.editors,[other]);assert.equal(model.groups('22').length,0);assert.equal(model.groups('21')[0].id,'lifecycle');

 model.dissolve('21','lifecycle');
 const chat=resource=>Object.assign(new WebviewInput(),{typeId:'chat-fixture',webview:{state:JSON.stringify({resource})},hasCapability:()=>false,canMove:()=>true});
 const draft=chat({kind:'chat',draftId:'draft-one',meta:{nativeKey:'codex-sent'}});
 const indexed=chat({kind:'chat',key:'codex-sent'});
 serializers.set('chat-fixture',{canSerialize:()=>true,serialize:editor=>editor.webview.state,deserialize:()=>assert.fail('The indexed chat is already open')});
 source.editors.push(draft);
 model.assign('21','sent','Sent chat',[mod.membershipKey(draft)]);
 await registered['_library.closeTabGroup'](accessor,21,'sent');
 source.editors.push(indexed);
 await registered['_library.openTabGroup'](accessor);
 assert.equal(source.contains(indexed),false);
 assert.equal(target.activeEditor,indexed);
 assert.equal(model.groupFor('22','chat:codex-sent').id,'sent');
});

test('groups all tabs from the invoked pane or a pane chosen by name',async()=>{
 const file=label=>({getName:()=>label,resource:{toString:()=>label}});
 const pane=(id,names)=>{
  const editors=names.map(file);
  return {id,editors,selectedEditors:editors.slice(0,1),getEditors:()=>editors.slice(),contains:e=>editors.includes(e),moveEditor(){}};
 };
 const left=pane(21,['left-file','left-chat']),right=pane(22,['right-file','right-chat']),empty=pane(23,[]);
 const panes=[left,right,empty];
 const groups={activeGroup:left,getGroup:id=>panes.find(p=>p.id===id),getPart:()=>({getGroups:()=>panes}),enforcePartOptions:()=>({dispose(){}})};
 const quick={input:async()=> 'Whole pane',createQuickPick(){assert.fail('Whole pane selection should skip the individual tab picker')}};
 const storage={get(){},store(){}},accessor={get:id=>id===quickService?quick:id===groupService?groups:storage};
 await registered['_library.createGroupFromPane'](accessor,{scheme:'file',path:'/right-file'},{groupId:22});
 const model=mod.tabGroups(storage);
 assert.deepEqual(Array.from(model.groups('22')[0].keys),['file:right-file','file:right-chat']);
 assert.equal(model.groups('21').length,0);
 quick.pick=async choices=>{
  assert.deepEqual(Array.from(choices,x=>x.label),['Pane 1 (current)','Pane 2','Select individual tabs…']);
  return choices[1];
 };
 await registered['_library.createTabGroup'](accessor);
 assert.equal(model.groups('21').length,0);
 assert.deepEqual(Array.from(model.groups('22')[0].keys),['file:right-file','file:right-chat']);
});

test('Open New Window makes an editor window and starts a new chat in it',async()=>{
 const calls=[],groups={createAuxiliaryEditorPart:async()=>({activeGroup:{id:42}})},commands={executeCommand:async(...args)=>calls.push(args)};
 await registered['_library.newWindow']({get:service=>service===groupService?groups:commands});
 assert.equal(JSON.stringify(calls),JSON.stringify([['_library.paneAdd',{groupId:42}]]));
});

test('the pane menu offers the current chat in a new window right below Open New Window, for a chat only',async()=>{
 let options;const calls=[];
 const any=()=>new Proxy(class{},{get:(target,key)=>key in target?target[key]:()=>undefined});
 const label=(_key,text)=>text;
 const menu=compile('libraryTabGroups.ts',id=>{
  if(id.endsWith('nls.js'))return {localize:label};
  if(id.endsWith('actions.js'))return {toAction:value=>value,Separator:class{static ID='separator'},SubmenuAction:class{}};
  if(id.endsWith('dropdownActionViewItem.js'))return {DropdownMenuActionViewItem:class{constructor(_a,value){options=value}}};
  if(id.endsWith('libraryChatIdentity.js'))return {libraryChatIdentity:editor=>({isChat:editor.chat})};
  if(id.endsWith('libraryTabGroupModel.js'))return {TabGroupModel};
  if(id.endsWith('commands.js'))return {CommandsRegistry:{registerCommand(){}},ICommandService:'commands'};
  if(id.endsWith('editorGroupsService.js'))return {IEditorGroupsService:'groups',GroupsOrder:{}};
  if(id.endsWith('storage.js'))return {IStorageService:'storage',StorageScope:{},StorageTarget:{}};
  if(id.endsWith('editor.js'))return {EditorsOrder:{},EditorExtensions:{},EditorInputCapabilities:{}};
  return new Proxy({},{get:any});
 });
 const target={id:7,windowId:1,activeEditor:{chat:true},getEditors:()=>[1],contains:()=>true,getIndexOfEditor:()=>3,focus(){}};
 const services={storage:{get(){},store(){}},groups:{getGroups:()=>[target],getGroup:()=>target,getPart:()=>({count:1,hasMaximizedGroup:()=>false})},commands:{executeCommand:async(...args)=>calls.push(args)}};
 menu.createLibraryPaneMenu({},target,{invokeFunction:fn=>fn({get:id=>services[id]})},{});
 const items=options.getActions(),at=items.findIndex(item=>item.label==='Open New Window');
 assert.equal(items[at+1].label,'Open Current Chat in a New Window');assert.equal(items[at+1].enabled,true);
 await items[at+1].run();
 assert.equal(JSON.stringify(calls),JSON.stringify([['workbench.action.moveEditorToNewWindow',{groupId:7,editorIndex:3}]]));
 target.activeEditor={chat:false};
 assert.equal(options.getActions().find(item=>item.label==='Open Current Chat in a New Window').enabled,false);
});
