'use strict';
// The window's own usage hook, compiled from the core fork.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('../../../vscode/node_modules/typescript');
const src=path.join(__dirname,'../../../vscode/src/vs');
const compile=(name,require,globals={})=>{const box={exports:{},require,Date,setTimeout:()=>1,clearTimeout(){},...globals};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(src,name),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,experimentalDecorators:true}}).outputText,box);return box.exports;};
const actions=compile('base/common/libraryActions.ts',()=>({}));

function core(){
 const sent=[],dom={},hooks={};let Contribution;
 const mod=compile('workbench/browser/parts/editor/libraryUsage.ts',id=>{
  if(id.endsWith('libraryActions.js'))return actions;
  if(id.endsWith('libraryUsageControls.js'))return compile('workbench/browser/parts/editor/libraryUsageControls.ts',()=>({}));
  if(id.endsWith('dom.js'))return {addDisposableListener:(_w,name,fn)=>{dom[name]=fn;return {}},onDidRegisterWindow:{}};
  if(id.endsWith('window.js'))return {mainWindow:{}};
  if(id.endsWith('/event.js'))return {Event:{runAndSubscribe:(_e,fn,first)=>fn(first)}};
  if(id.endsWith('lifecycle.js')&&id.includes('base/common'))return {Disposable:class{_store={add(){}};_register(x){return x}}};
  if(id.endsWith('contributions.js'))return {registerWorkbenchContribution2:(_id,type)=>{Contribution=type},WorkbenchPhase:{}};
  if(id.endsWith('commands.js'))return {CommandsRegistry:{getCommand:id=>id.startsWith('workbench.action.')},ICommandService:()=>{}};
  if(id.endsWith('contextView.js'))return {IContextMenuService:()=>{}};
  return {ILifecycleService:()=>{}};
 });
 new Contribution({executeCommand:async(_id,events)=>{sent.push(...events)}},{onDidShowContextMenu:fn=>{hooks.menu=fn}},{onBeforeShutdown:fn=>{hooks.close=fn}});
 return {mod,dom,hooks,sent,run:(id,from)=>actions.reportLibraryActivity({kind:'action',id,from})};
}
const names=sent=>sent.map(e=>[e.control,e.how]);

test('one use reported by its runner, its menu and its toolbar is counted once; a second use is counted again',()=>{
 const seen=[],reports=new actions.LibraryActionReports((id,how)=>seen.push([id,how]));
 for(const id of ['window','window']){reports.add(id,'click','editorPart',0);reports.add(id,'menu','contextMenu',0);reports.add(id,'click',undefined,1);}
 reports.add('split','menu','contextMenu',2);reports.add('split','click',undefined,3);
 reports.add('close','click',undefined,4);reports.add('close','click',undefined,5);
 reports.flush();
 assert.deepEqual(seen,[['window','menu'],['window','menu'],['split','menu'],['close','click'],['close','click']]);
});

test('records how each action started',()=>{
 const {run,hooks,dom,sent}=core();
 run('workbench.action.toggleSidebarVisibility','keybinding');run('workbench.action.splitEditor','quick open');
 run('workbench.action.closeActiveEditor');
 dom.mousedown({isTrusted:true,button:2});hooks.menu();run('workbench.action.pinEditor','contextMenu');
 dom.mousedown({isTrusted:true,button:0});hooks.menu();run('library.chatToNewWindow','contextMenu');
 hooks.close();
 assert.deepEqual(names(sent.filter(e=>e.type==='command')),[['workbench.action.toggleSidebarVisibility','shortcut'],['workbench.action.splitEditor','palette'],['workbench.action.closeActiveEditor','click'],['workbench.action.pinEditor','right-click'],['library.chatToNewWindow','menu']]);
 assert.deepEqual(names(sent.filter(e=>e.type==='click')),[['open-context-menu','right-click']]);
});

test('a shortcut pressed twice, or just after the same button, is counted each time',()=>{
 const {run,hooks,sent}=core(),id='workbench.action.toggleSidebarVisibility';
 run(id);run(id,'keybinding');run(id,'keybinding');hooks.close();
 assert.deepEqual(names(sent),[[id,'shortcut'],[id,'shortcut'],[id,'click']]);
});

test('a dropdown is counted when it is pressed, because its menu takes the click',()=>{
 const {dom,hooks,sent}=core();
 const button={className:'',querySelectorAll:()=>[{className:'codicon codicon-ellipsis'}]},target={closest:s=>/monaco-dropdown/.test(s)?button:s==='.action-item'?{}:null};
 dom.mousedown({isTrusted:true,button:0,target});hooks.menu();dom.click({isTrusted:true,button:0,detail:1,target});
 hooks.close();
 assert.deepEqual(names(sent),[['open-menu:ellipsis','click']]);
});

test('the extension keeps every name the window can send, and an unknown one stays visible',()=>{
 const {clean}=require('../usage.cjs'),source=fs.readFileSync(path.join(src,'workbench/browser/parts/editor/libraryUsageControls.ts'),'utf8');
 const own=[...source.matchAll(/^\t\['.+', '([\w-]+)'\],$/gm)].map(m=>m[1]);
 assert.ok(own.length>=19,'control table not read');
 const commands=require('../package.json').contributes.commands;
 for(const control of [...own,...own.map(name=>name+':middle-click'),'open-menu:ellipsis','open-menu:text','open-context-menu','other-action','library.chatToNewWindow','_library.selectTabs',...commands.map(c=>c.command)])
  assert.equal(clean({type:'click',surface:'workbench',control},'native','b','w').control,control);
 assert.equal(clean({type:'click',surface:'workbench',control:'/srv/zebra'},'native','b','w').control,'unnamed');
});

test('an action id that is not a command keeps none of its text',()=>{
 const {mod,run,hooks,sent}=core();
 run('/srv/zebra memo.txt');run('library.zebra memo');hooks.close();
 assert.deepEqual(sent.map(e=>e.control),['other-action','other-action']);
 assert.equal(mod.libraryActionName('library.openTab'),'library.openTab');
});

test('a click outside a button records its part of the window, never its text; a scripted click is not counted',()=>{
 const {dom,hooks,sent}=core();
 const inside=selector=>({textContent:'zebra memo',className:'',closest:s=>s===selector?{}:null});
 dom.click({isTrusted:true,button:0,target:inside('.tabs-container .tab')});
 dom.auxclick({isTrusted:true,button:1,target:inside('.tabs-container .tab')});
 dom.click({isTrusted:true,button:0,target:inside('.explorer-viewlet .monaco-list-row')});
 dom.click({isTrusted:false,button:0,target:inside('.tabs-container .tab')});
 dom.click({isTrusted:true,button:0,target:inside('.monaco-editor')});
 dom.click({isTrusted:true,button:0,target:inside('.action-item')});
 hooks.close();
 assert.deepEqual(sent.map(e=>e.control),['tab','tab:middle-click','explorer-row']);
 assert.doesNotMatch(JSON.stringify(sent),/zebra/);
});
