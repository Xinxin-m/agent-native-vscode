'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {showInitialChats,revealWorkspaceFolder,createWorkspaceChoice,canBrowseFilesHost}=require('../workspace-navigation.cjs');

function harness(folders=[],tabs=[],workspaceFile){
 const calls=[],values=new Map();
 const state={get:(key,fallback)=>values.get(key)??fallback,update:async(key,value)=>{values.set(key,value)}};
 const vscode={workspace:{workspaceFolders:folders,workspaceFile,updateWorkspaceFolders:(index,remove,folder)=>{calls.push(['add',index,remove,folder]);return true}},
  window:{tabGroups:{all:[{tabs}]}},commands:{executeCommand:async(...args)=>{calls.push(args)}}};
 return {vscode,state,calls,values};
}
test('read-alias-only SSH hosts remain available to the Files workspace picker',()=>{
 assert.equal(canBrowseFilesHost({id:'cluster',configured:false,can_browse_files:true}),true);
 assert.equal(canBrowseFilesHost({id:'cluster',configured:false}),false);
 assert.equal(canBrowseFilesHost({id:'cluster'}),true);
});
test('adding the first folder registers it in Files without changing VS Code workspaces',async()=>{
 const h=harness(),calls=[];
 h.vscode.workspace.updateWorkspaceFolders=()=>{throw Error('must not update workspace folders');};
 const root={id:'root-1',path:'/Projects',label:'Projects'};
 const registered=await revealWorkspaceFolder(h.vscode,async(path,body)=>{calls.push([path,body]);return {root};},h.state,{host_id:'mac',path:'/Projects',access:'write'});
 assert.equal(registered,root);
 assert.deepEqual(calls,[['/api/files/roots',{host_id:'mac',path:'/Projects',access:'write'}]]);
 assert.equal(h.values.get('library.pendingWorkspace').id,'root-1');
 assert.deepEqual(h.calls,[['workbench.view.extension.library'],['library.navigation.focus']]);
});
test('activation defaults to Chats only once in a new empty window',async()=>{
 const h=harness();let drafts=0;
 await showInitialChats(h.vscode,h.state,()=>drafts++);
 await showInitialChats(h.vscode,h.state,()=>drafts++);
 assert.deepEqual(h.calls,[['workbench.view.extension.library']]);assert.equal(drafts,1);
 for(const existing of [harness([],['existing tab']),harness([],[],'workspace-file')]){
  await showInitialChats(existing.vscode,existing.state,()=>assert.fail('Opened a draft'));
  assert.deepEqual(existing.calls,[]);
 }
});
test('native workspace choice migrates the old sidebar setting, persists and broadcasts in order',async()=>{
 const h=harness(),published=[];
 const sc='["cluster","/Projects"]';
 await h.state.update('draft:sidebar',{'workbench-chat-workspace':sc});
 const choice=createWorkspaceChoice(h.state,value=>published.push(value));
 assert.equal(choice.get(),sc);
 await Promise.all([choice.set('entire'),choice.set('added')]);
 assert.deepEqual(published,['entire','added']);
 assert.equal(createWorkspaceChoice(h.state,()=>{}).get(),'added');
});

test('the old implicit added-workspaces default becomes All chats once; later choices persist',async()=>{
 const h=harness();
 assert.equal(createWorkspaceChoice(h.state,()=>{}).get(),'entire');
 await h.state.update('chatWorkspaceChoice','added');
 const choice=createWorkspaceChoice(h.state,()=>{});
 assert.equal(choice.get(),'entire');
 await choice.set('added');
 assert.equal(createWorkspaceChoice(h.state,()=>{}).get(),'added');
});
