'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('../../../vscode/node_modules/typescript');
const box={exports:{}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../../../vscode/src/vs/workbench/browser/parts/editor/libraryDraft.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,box);
const {libraryDraft}=box.exports;
const chat=(id,record)=>({['library.workbench.conversation.'+id]:JSON.stringify({version:1,record})});

test('a chat with nothing unsent has no draft, whatever else it stores',()=>{
 for(const storage of [undefined,{},chat('chat:claude-a',{text:' ',attachments:[],answerDrafts:{},conflicts:[],model:'opus',sent:[{text:'old'}]}),{'library.workbench.chat-view.x':'{"top":4}','library.workbench.conversation-aliases':'{"claude-a":"draft:1"}'}])assert.equal(libraryDraft(storage),'');
});
test('the same draft matches across the names two windows give one chat',()=>{
 assert.equal(libraryDraft(chat('draft:1',{text:'hello',revision:3,writer:'a'})),libraryDraft(chat('chat:claude-a',{text:'hello',revision:9,writer:'b'})));
 assert.notEqual(libraryDraft(chat('draft:1',{text:'hello'})),libraryDraft(chat('draft:1',{text:'hello there'})));
});
test('attachments, a message being sent, answers, file edits and unreadable records all count as unsent',()=>{
 for(const record of [{text:'',attachments:[{id:'1'}]},{text:'',pending:{text:'x'}},{text:'',steering:{text:'x'}},{text:'',remotePending:{text:'x'}},{text:'',answerDrafts:{q:'yes'}},{text:'',conflicts:[{text:'other'}]},{text:'',waiting:[{text:'x'}]}])assert.notEqual(libraryDraft(chat('chat:claude-a',record)),'');
 assert.notEqual(libraryDraft({'library.workbench.file-draft.["f","w"]':'{"text":"edit"}'}),'');
 assert.notEqual(libraryDraft({'library.workbench.conversation.chat:x':'not json'}),'');
});
