'use strict';
// Every release must keep these keys, from every kind of tab.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8'),pkg=JSON.parse(read('../package.json')).contributes;
const {commands,run,currentChat,newTerminal}=require('../shortcuts.cjs');
test('Cmd+B, L, T and N are bound once each, everywhere, to the command the user expects',()=>{
 for(const [key,command,args] of [['b','workbench.action.toggleSidebarVisibility'],['l','library.toggleChatPanel'],['t','library.newTerminal'],['n','library.new',{immediate:true}]]){
  assert.deepEqual(pkg.keybindings.filter(k=>k.mac==='cmd+'+key),[{command,key:'ctrl+'+key,mac:'cmd+'+key,...(args&&{args})}]);
  assert.deepEqual(commands[key],args?[command,args]:[command]);
 }
});
test('Library pages leave these keys to the app, so no page can lose one',()=>{
 assert.doesNotMatch(read('../../ui/src/native/boot.ts'),/metaKey/);
});
test('HTML reports hand over exactly the keys the host runs',()=>{
 const list=s=>JSON.parse('['+s.replace(/'/g,'"')+']').sort(),keys=Object.keys(commands).sort();
 assert.deepEqual(list(/htmlShortcuts=\[([^\]]+)\]/.exec(read('../../ui/src/viewers/htmlEdit.ts'))[1]),keys);
 const runtime=path.join(__dirname,'../media/preview/runtime.js');
 if(fs.existsSync(runtime))assert.deepEqual(list(/!\[([^\]]+)\]\.includes\(name\)/.exec(fs.readFileSync(runtime,'utf8'))[1]),keys);
 const calls=[],vscode={commands:{executeCommand:(...a)=>calls.push(a)}};
 run(vscode,'l');run(vscode,'constructor');run(vscode,'x');
 assert.deepEqual(calls,[['library.toggleChatPanel']]);
});
test('Cmd+L means the focused chat, then the last used one on screen, then the only one on screen',()=>{
 const p=(visible,active=false)=>({visible,active}),a=p(true),b=p(true,true),c=p(true),hidden=p(false),file=p(true,true);
 assert.equal(currentChat(new Map([['chat:a',a],['chat:b',b]]),a),b);
 assert.equal(currentChat(new Map([['chat:a',a],['chat:c',c],['file:x',file]]),c),c);
 assert.equal(currentChat(new Map([['chat:a',a],['chat:h',hidden]]),hidden),a);
 assert.equal(currentChat(new Map([['chat:a',a],['chat:c',c]]),hidden),null);
 assert.equal(currentChat(new Map([['file:x',file]]),null),null);
});
test('Cmd+T opens a new terminal in the open file’s folder without asking',()=>{
 const made=[],first={uri:'one'},second={uri:'two'};
 const vscode=file=>({window:{tabGroups:{activeTabGroup:{activeTab:file&&{input:{uri:file}}}},createTerminal:o=>({show:()=>made.push(o)})},workspace:{workspaceFolders:[first,second],getWorkspaceFolder:f=>f==='in-two'?second:undefined}});
 newTerminal(vscode('in-two'));newTerminal(vscode('elsewhere'));newTerminal(vscode());
 assert.deepEqual(made,[{cwd:'two'},{cwd:'one'},{cwd:'one'}]);
});
