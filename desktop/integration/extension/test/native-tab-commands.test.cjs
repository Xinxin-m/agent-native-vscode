'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const path=require('node:path');const ts=require('../../../vscode/node_modules/typescript');
const base=path.join(__dirname,'../../../vscode/src/vs/workbench/browser/parts/editor');
function compile(name,require){const box={exports:{},require};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(base,name),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,box);return box.exports;}
const {TabGroupModel}=compile('libraryTabGroupModel.ts',()=>({}));
const {planPaneArrangement}=compile('libraryPaneArrangement.ts',()=>({}));
class WebviewInput{} class CustomEditorInput extends WebviewInput{}
let uuid=0;
const registered={};const groupService={},storageService={},quickService={};
const mod=compile('libraryTabGroups.ts',id=>{
 if(id.endsWith('uuid.js'))return {generateUuid:()=> 'test-group-'+(++uuid)};
 if(id.endsWith('quickInput.js'))return {IQuickInputService:quickService};
 if(id.endsWith('event.js'))return {Emitter:class{event(){} fire(){}}};
 if(id.endsWith('commands.js'))return {CommandsRegistry:{registerCommand:(id,fn)=>registered[id]=fn}};
 if(id.endsWith('customEditorInput.js'))return {CustomEditorInput};if(id.endsWith('webviewEditorInput.js'))return {WebviewInput};
 if(id.endsWith('editorGroupsService.js'))return {IEditorGroupsService:groupService,GroupsOrder:{GRID_APPEARANCE:2}};
 if(id.endsWith('storage.js'))return {IStorageService:storageService,StorageScope:{WORKSPACE:1},StorageTarget:{MACHINE:1}};
 if(id.endsWith('libraryChatIdentity.js'))return compile('libraryChatIdentity.ts',()=>({}));
 if(id.endsWith('libraryPaneArrangement.js'))return {planPaneArrangement};
 if(id.endsWith('editor.js'))return {EditorsOrder:{SEQUENTIAL:0}};if(id.endsWith('libraryTabGroupModel.js'))return {TabGroupModel};return {};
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
  return {onDidTriggerSeparatorButton(fn){separator=fn},onDidAccept(fn){accept=fn},onDidHide(fn){hide=fn},hide(){hide()},dispose(){},show(){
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
