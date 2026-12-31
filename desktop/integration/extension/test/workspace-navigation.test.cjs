'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {showInitialChats,revealWorkspaceFolder,transcriptWorkspace,createWorkspaceChoice,canBrowseFilesHost}=require('../workspace-navigation.cjs');

function harness(folders=[],tabs=[],workspaceFile){
 const calls=[],values=new Map();
 const state={get:(key,fallback)=>values.get(key)??fallback,update:async(key,value)=>{values.set(key,value)}};
 const vscode={Uri:{from:({scheme,authority,path})=>new URL(scheme+'://'+authority+path),file:path=>new URL('file://'+path)},workspace:{workspaceFolders:folders,workspaceFile,updateWorkspaceFolders:(index,remove,folder)=>{calls.push(['add',index,remove,folder]);return true}},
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

test('a transcript directory uses its existing workspace without changing or replacing editor tabs',async()=>{
 const h=harness([],['draft','file','chat']);
 const root={id:'work',host_id:'sc',path:'/remote/work',label:'work',access:'read'};
 const api=async route=>{assert.equal(route,'/api/files/roots?host_id=sc');return {roots:[root]};};
 const selected=await transcriptWorkspace(h.vscode,api,h.state,{host_id:'sc',path:root.path,meta:{chat_key:'claude-test'}});
 assert.equal(selected,root);
 assert.deepEqual(h.calls,[['workbench.view.explorer'],['_library.revealFolder','library-file://work/','work']]);
 assert.deepEqual(h.vscode.window.tabGroups.all[0].tabs,['draft','file','chat']);
});

test('a clicked remote folder outside an open root registers read-only, and regular files retain their file opener',async()=>{
 const h=harness(),root={id:'work',host_id:'sc',path:'/remote/work',label:'work',access:'read'};
 const api=async (route,body)=>{
  if(route.includes('?'))return {roots:[]};
  assert.equal(body.access,'read');
  if(body.path===root.path)return {root};
  throw Object.assign(Error('Workspace directory does not exist'),{status:404});
 };
 const resource={host_id:'sc',path:root.path,meta:{chat_key:'claude-test'}};
 assert.equal(await transcriptWorkspace(h.vscode,api,h.state,resource),root);
 assert.equal(await transcriptWorkspace(h.vscode,api,h.state,{...resource,path:root.path+'/readme.md'}),undefined);
 assert.equal(await transcriptWorkspace(h.vscode,api,h.state,{...resource,line:12}),undefined);
});

test('local session folder selects Explorer and a notebook keeps its file opener',async()=>{
 const h=harness([],['chat']);
 const root={id:'report',host_id:'mac',path:__dirname,label:'report'};
 const api=async()=>({roots:[root]});
 const resource={host_id:'mac',path:__dirname,meta:{sessionFolder:true}};
 assert.equal(await transcriptWorkspace(h.vscode,api,h.state,resource),root);
 assert.deepEqual(h.calls,[['workbench.view.explorer'],['_library.revealFolder',h.vscode.Uri.file(__dirname).toString(),'report']]);
 assert.equal(await transcriptWorkspace(h.vscode,api,h.state,{path:__filename,meta:{chat_key:'codex-example'}}),undefined);
 assert.equal(h.values.has('library.pendingWorkspace'),false);
});
