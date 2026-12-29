'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ts=require('../../../vscode/node_modules/typescript');
const root=path.join(__dirname,'../../../vscode/src/vs/workbench/contrib');
const load=(file,globals={})=>{
 const context={exports:{},...globals};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
 return context.exports;
};
const {carriesImageFile,isOver}=load('webview/browser/libraryImageDrop.ts');
const isOverImageDrop=(pane,event)=>isOver(pane,event)&&carriesImageFile(event);
const pane=(left,top,right,bottom)=>({getBoundingClientRect:()=>({left,top,right,bottom,width:right-left,height:bottom-top})});
const png={kind:'file',type:'image/png'},pdf={kind:'file',type:'application/pdf'},text={kind:'string',type:'text/plain'};
const drag=(items,clientX=50,clientY=50)=>({dataTransfer:items&&{items},clientX,clientY});

test('a chat pane takes an image from outside the app, and only over itself',()=>{
 const chat=pane(0,0,100,100);
 assert.equal(isOverImageDrop(chat,drag([png])),true);
 assert.equal(isOverImageDrop(chat,drag([png,pdf])),true);
 assert.equal(isOverImageDrop(chat,drag([png],150)),false,'over the pane beside it');
 assert.equal(isOverImageDrop(pane(0,0,0,0),drag([png],0,0)),false,'a hidden pane');
 for(const items of [[pdf],[png,text],[],undefined])assert.equal(isOverImageDrop(chat,drag(items)),false,'other drags still open in the editor area');
});

test('the chat under an image drag stays reachable while every other webview steps aside',()=>{
 const listeners={},window={performance:{timeOrigin:0},addEventListener:()=>{},dispatchEvent:()=>{}};
 const {WebviewWindowDragMonitor}=load('webview/browser/webviewWindowDragMonitor.ts',{require(id){
  if(id.endsWith('dom.js'))return {EventType:{DRAG_START:'dragstart',DRAG_END:'dragend',DROP:'drop',DRAG:'drag',DRAG_OVER:'dragover',MOUSE_UP:'mouseup',MOUSE_MOVE:'mousemove'},addDisposableListener:(_target,type,fn)=>{(listeners[type]??=[]).push(fn);return {}}};
  if(id.endsWith('lifecycle.js'))return {Disposable:class{_register(value){return value}}};
  if(id.endsWith('libraryDragSource.js'))return {libraryDragSourceFor:()=>({})};
  return {};
 }});
 const log=[],webview=name=>({windowDidDragStart:()=>log.push(name+' blocked'),windowDidDragEnd:()=>log.push(name+' open')});
 const left=pane(0,0,100,100),right=pane(100,0,200,100);
 new WebviewWindowDragMonitor(window,()=>webview('left'),event=>isOverImageDrop(left,event));
 new WebviewWindowDragMonitor(window,()=>webview('right'),event=>isOverImageDrop(right,event));
 new WebviewWindowDragMonitor(window,()=>webview('page'));
 const over=event=>{log.length=0;listeners.dragover.forEach(fn=>fn(event));return [...log]};
 assert.deepEqual(over(drag([png],50)),['left open','right blocked','page blocked']);
 assert.deepEqual(over(drag([png],150)),['left blocked','right open','page blocked']);
 assert.deepEqual(over(drag([pdf],50)),['left blocked','right blocked','page blocked']);
 assert.deepEqual(over({...drag([pdf],50),shiftKey:true}),['left open','right open','page open']);
});

test('only Library chats register for image drops',()=>{
 const editor=fs.readFileSync(path.join(root,'webviewPanel/browser/webviewEditor.ts'),'utf8');
 assert.match(editor,/const takesDrag = \(event: DragEvent\) => !!pane && isOver\(pane, event\) && carriesImageFile\(event\) && input\.providerId === 'library\.conversation' && libraryChatIdentity\(input\)\.isChat;/);
 assert.match(editor,/const pane = this\._element\?\.parentElement;/,'the pane element itself has no size');
 assert.match(editor,/webview\.setAnchorElement\(this\._element\.parentElement!/);
 assert.match(editor,/registerInputDropTarget\(pane, \{\s*accepts: takesDrag,/);
 assert.match(editor,/new WebviewWindowDragMonitor\(this\.window, \(\) => this\.webview, takesDrag\)/);
});
