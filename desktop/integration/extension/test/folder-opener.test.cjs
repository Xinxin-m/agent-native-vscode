'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createFolderOpener,homeItems,folderItems,recentFolders}=require('../folder-opener.cjs');

const hosts=[{id:'mac'},{id:'sc',label:'Remote cluster',state:'online',read_alias:'example-remote'},{id:'lab',label:'Lab',state:'offline',read_alias:'lab'}];
const labels=items=>items.map(i=>i.label);

test('home lists every location with its connection state, then recent workspaces',()=>{
 const items=homeItems({hosts,recents:[{host_id:'sc',path:'/shared/project'}],value:'',separator:-1});
 assert.deepEqual(labels(items),['Locations','$(device-desktop) This Mac','$(remote) Remote cluster','$(debug-disconnect) Lab','Recent workspaces','$(history) project']);
 assert.equal(items[1].description,'Connected');
 assert.equal(items[2].description,'Connected · read-only');
 assert.match(items[3].description,/^Not connected · read-only · select to reconnect$/);
 assert.equal(items[3].reconnect,true);
});

test('a pasted path can be opened on any location',()=>{
 const items=homeItems({hosts,recents:[],value:' /shared/data ',separator:-1});
 assert.deepEqual(items.slice(0,3).map(i=>i.go),[{host:'mac',path:'/shared/data'},{host:'sc',path:'/shared/data'},{host:'lab',path:'/shared/data'}]);
});

test('a folder offers to open itself first, then its parent and subfolders; files only when asked',()=>{
 const listing={path:'/a/b',entries:[{name:'z.txt',directory:false},{name:'.git',directory:true},{name:'src',directory:true}]};
 const folders=folderItems({host:'sc',listing,value:'',files:false,separator:-1});
 assert.deepEqual(labels(folders),['$(check) Open this folder','$(arrow-up) Parent folder','Folder contents','$(folder) src','$(folder) .git']);
 assert.deepEqual(folders[0].open,{host_id:'sc',path:'/a/b'});
 assert.deepEqual(folders[1].go,{host:'sc',path:'/a'});
 assert.equal(folderItems({host:'sc',listing,value:'',files:true,separator:-1}).at(-1).label,'$(file) z.txt');
});

test('recent folders keep the newest first without repeats or the file system root',()=>{
 assert.deepEqual(recentFolders([{host_id:'sc',path:'/a'}],[{host_id:'mac',path:'/old'},{host_id:'sc',path:'/a'},{host_id:'sc',path:'/'}]),
  [{host_id:'sc',path:'/a'},{host_id:'mac',path:'/old'}]);
});

// A stand-in for the quick pick: records what is shown and lets the test choose a row.
function fakeVscode(){
 let pick;const events={};
 const on=name=>handler=>{events[name]=handler;};
 return {QuickPickItemKind:{Separator:-1},ThemeIcon:class{},window:{createQuickPick(){return pick={items:[],value:'',selectedItems:[],activeItems:[],show(){},hide(){events.hide();},dispose(){},
  onDidChangeValue:on('value'),onDidTriggerButton:on('button'),onDidTriggerItemButton:on('itemButton'),onDidAccept:on('accept'),onDidHide:on('hide')};}},
  get pick(){return pick;},choose(match){pick.selectedItems=[pick.items.find(i=>match.test(i.label))];return events.accept();}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const api=async route=>route==='/api/hosts'?{hosts}:route==='/api/files/roots'?{roots:[]}:{host:{id:'lab',state:'online'}};
const memory=()=>{const store={};return {store,get:(key,fallback)=>store[key]??fallback,update:async(key,value)=>{store[key]=value;}};};

test('browses a remote host, opens the folder and remembers it',async()=>{
 const vscode=fakeVscode(),opened=[],kept=memory();
 await createFolderOpener(vscode,{api,memory:kept,open:async target=>opened.push(target),list:async(host,path)=>({path:path==='~'?'/home/example':path,entries:[{name:'data',directory:true}]})}).open();
 vscode.choose(/Remote cluster/);await settle();
 assert.equal(vscode.pick.title,'Open Folder · Remote cluster · /home/example (read-only)');
 vscode.choose(/data/);await settle();
 vscode.choose(/Open this folder/);await settle();
 assert.deepEqual(opened,[{host_id:'sc',path:'/home/example/data'}]);
 assert.deepEqual(kept.store['library.recentFolders'],[{host_id:'sc',path:'/home/example/data'}]);
});

test('a host that cannot be listed offers reconnect, retry, sign-in and another location',async()=>{
 const vscode=fakeVscode();
 await createFolderOpener(vscode,{api,memory:memory(),open:async()=>{},list:async()=>{throw Error('Connection timed out');}}).open();
 vscode.choose(/Lab/);await settle();
 assert.equal(vscode.pick.placeholder,'Connection timed out');
 assert.deepEqual(labels(vscode.pick.items),['$(debug-restart) Reconnect and retry','$(refresh) Retry','$(terminal) Sign in via SSH in a terminal','$(arrow-left) Choose another location']);
 vscode.choose(/Choose another/);
 assert.equal(vscode.pick.title,'Open Folder');
});
