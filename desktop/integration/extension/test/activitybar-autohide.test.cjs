'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ts=require('../../../vscode/node_modules/typescript');
const root=path.join(__dirname,'../../../vscode/src/vs/workbench');
const box={exports:{},setTimeout,clearTimeout};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,'browser/parts/activitybar/libraryAutoHide.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,box);
function fixture(){let time=0,id=0;const jobs=new Map(),changes=[];const clock={set(fn,delay){jobs.set(++id,{fn,at:time+delay});return id},clear(id){jobs.delete(id)},tick(ms){const end=time+ms;for(;;){const next=[...jobs].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>end)break;time=next[1].at;jobs.delete(next[0]);next[1].fn()}time=end},get now(){return time}};const bar=new box.exports.LibraryAutoHide(()=>48,v=>changes.push(v),clock.set,clock.clear);return {clock,bar,changes,shown:()=>changes.at(-1)===true}}
test('edge must be continuously occupied for120ms; stationary pointer stays visible',()=>{const f=fixture();f.bar.pointer(6,0);f.clock.tick(119);assert(!f.shown());f.clock.tick(1);assert(f.shown());f.clock.tick(5000);assert(f.shown());assert.deepEqual(f.changes,[true])});
test('brief edge crossing cancels reveal; keyboard focus reveals immediately',()=>{const f=fixture();f.bar.pointer(2,0);f.clock.tick(100);f.bar.pointer(7,100);f.clock.tick(500);assert(!f.shown());f.bar.protect(true,false);assert(f.shown())});
test('movement from the rail into the adjacent sidebar starts the exit delay',()=>{const f=fixture();f.bar.pointer(2,0);f.clock.tick(120);f.bar.pointer(47,120);f.clock.tick(5000);assert(f.shown());f.bar.pointer(49,5120);f.clock.tick(699);assert(f.shown());f.clock.tick(1);assert(!f.shown())});
test('outside moves do not reset700ms; reentry cancels and starts a fresh outside interval',()=>{const f=fixture();f.bar.protect(true,false);f.bar.protect(false,false);f.bar.pointer(100,0);f.clock.tick(400);f.bar.pointer(150,400);f.clock.tick(200);f.bar.pointer(30,600);f.clock.tick(300);assert(f.shown());f.bar.pointer(200,900);f.clock.tick(699);assert(f.shown());f.clock.tick(1);assert(!f.shown())});
test('late forwarded pre-edge moves cannot hide or reveal after newer window events',()=>{const f=fixture();f.bar.pointer(400,10);f.bar.pointer(3,20);f.clock.tick(120);f.bar.pointer(400,10);f.clock.tick(1000);assert(f.shown());f.bar.leave(40);f.bar.pointer(2,30);f.clock.tick(700);assert(!f.shown())});
test('menus, tooltips and drag protection cancel pending hide; close starts full delay',()=>{for(const kind of ['menu','tooltip','drag']){const f=fixture();f.bar.protect(true,false);f.bar.pointer(400,0);f.bar.protect(false,false);f.clock.tick(699);f.bar.protect(false,true);f.clock.tick(3000);assert(f.shown(),kind);f.bar.protect(false,false);f.clock.tick(699);assert(f.shown(),kind);f.clock.tick(1);assert(!f.shown(),kind)}});
test('window leave cancels reveal, hides shown bar after700ms; dispose cancels timers',()=>{const f=fixture();f.bar.pointer(1,0);f.clock.tick(60);f.bar.leave(60);f.clock.tick(100);assert(!f.shown());f.bar.protect(true,false);f.bar.protect(false,false);f.bar.leave(160);f.clock.tick(699);assert(f.shown());f.clock.tick(1);assert(!f.shown());f.bar.pointer(1,900);f.bar.dispose();f.bar.protect(true,true);f.bar.pointer(1,1000);f.clock.tick(1000);assert(!f.shown())});
test('webview coordinate callback translates iframe offsets/scaling and preserves acquisition timestamp',()=>{const source=fs.readFileSync(path.join(root,'contrib/webview/browser/webviewElement.ts'),'utf8'),start=source.indexOf("this.on('did-mouse-move', ")+"this.on('did-mouse-move', ".length,end=source.indexOf('\n\t\t}));',start)+4;const code=source.slice(start,end);const events=[];const scope={self:{element:{clientWidth:200,clientHeight:100,getBoundingClientRect:()=>({left:75,top:50,width:400,height:200})},window:{dispatchEvent:e=>events.push(e)}},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail}},webviewMouseActivityEvent:'move',input:{screenX:900,screenY:700,clientX:10,clientY:20,timestamp:123}};vm.runInNewContext(ts.transpileModule('function run(){return ('+code+')(input)};run.call(self)',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,scope);assert.equal(events[0].detail.clientX,95);assert.equal(events[0].detail.clientY,90);assert.equal(events[0].detail.timestamp,123)});
test('changed webview preload inline script retains valid CSP hash',()=>{const source=fs.readFileSync(path.join(root,'contrib/webview/browser/pre/index.html'),'utf8'),script=source.match(/<script async type="module">([\s\S]*?)<\/script>/)[1],hash=require('node:crypto').createHash('sha256').update(script).digest('base64');assert(source.includes("'sha256-"+hash+"'"))});

test('actual activitybar listeners never claim unrelated native tooltips after leaving the bar',()=>{
 const source=fs.readFileSync(path.join(root,'browser/parts/activitybar/activitybarPart.ts'),'utf8'),ast=ts.createSourceFile('part.ts',source,ts.ScriptTarget.Latest,true),cls=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name.text==='ActivitybarPart'),method=cls.members.find(n=>n.name?.getText(ast)==='updateAutoHide');
 for(const owned of [false,true]){
  const {clock}=fixture(),listeners=new Map(),classes=new Set(),popups=[];let observe;
  class Node{}
  const bar=new Node(),outside=new Node(),document={querySelectorAll:()=>popups};Object.assign(bar,{ownerDocument:document,offsetWidth:48,contains:n=>n===bar,classList:{toggle:(name,value)=>value?classes.add(name):classes.delete(name),remove:name=>classes.delete(name)}});
  const product={},context={},scope={IProductService:product,IContextMenuService:context,Position:{LEFT:0,RIGHT:1},mainWindow:{Node,performance:{timeOrigin:0},MutationObserver:class{constructor(fn){observe=fn}observe(){}disconnect(){}}},LibraryAutoHide:class extends box.exports.LibraryAutoHide{constructor(width,change){super(width,change,clock.set,clock.clear)}},DisposableStore:class{add(v){return v}},append:(_,v)=>v,$:()=>({remove(){}}),isAncestorOfActiveElement:()=>false,addDisposableListener:(_,type,fn)=>{listeners.set(type,fn);return{dispose(){}}},toDisposable:fn=>({dispose:fn}),queueMicrotask:fn=>fn(),bar,services:{invokeFunction:fn=>fn({get:key=>key===product?{applicationName:'library-code'}:{onDidShowContextMenu:()=>({dispose(){}}),onDidHideContextMenu:()=>({dispose(){}})}})}};
  const setup='class Harness {'+method.getText(ast)+'};const h=new Harness();h.element=bar;h.baseWidth=48;h.floatingHorizontalGutter=0;h._onDidChange={fire(){}};h.instantiationService=services;h.configurationService={getValue:()=>"autoHide"};h.layoutService={mainContainer:{},getSideBarPosition:()=>0};h.autoHideListeners={};h.updateAutoHide();';vm.runInNewContext(ts.transpileModule(setup,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,scope);
  listeners.get('mousemove')({target:bar,clientX:3,timeStamp:0});clock.tick(120);assert(classes.has('library-revealed'));
  listeners.get('pointerdown')({target:bar});const popup={isConnected:true,getBoundingClientRect:()=>({width:100,height:40})};
  if(owned){popups.push(popup);observe()}
  listeners.get('mousemove')({target:outside,clientX:400,timeStamp:121});
  if(!owned){popups.push(popup);observe()}
  clock.tick(700);assert.equal(classes.has('library-revealed'),owned,owned?'bar-owned popup must still protect':'unrelated tooltip must not inherit old bar click');
  popup.isConnected=false;observe();clock.tick(700);assert(!classes.has('library-revealed'));
 }
});

test('native rail reserves its column while revealed and retracts after a mouse click leaves focus behind',()=>{
 const source=fs.readFileSync(path.join(root,'browser/parts/activitybar/activitybarPart.ts'),'utf8'),ast=ts.createSourceFile('part.ts',source,ts.ScriptTarget.Latest,true),cls=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name.text==='ActivitybarPart');
 const members=cls.members.filter(n=>['minimumWidth','maximumWidth','updateAutoHide'].includes(n.name?.getText(ast))).map(n=>n.getText(ast));
 const {clock}=fixture(),listeners=new Map(),widths=[];
 let active=false;
 class Node{}
 const bar=new Node(),outside=new Node();
 Object.assign(bar,{ownerDocument:{querySelectorAll:()=>[]},contains:n=>n===bar,offsetWidth:48,classList:{toggle(){},remove(){}}});
 const product={},context={},scope={IProductService:product,IContextMenuService:context,Position:{LEFT:0,RIGHT:1},mainWindow:{Node,innerWidth:600,performance:{timeOrigin:0},MutationObserver:class{observe(){} disconnect(){}}},LibraryAutoHide:class extends box.exports.LibraryAutoHide{constructor(width,change){super(width,change,clock.set,clock.clear)}},DisposableStore:class{add(v){return v}},append:(_,v)=>v,$:()=>({remove(){}}),isAncestorOfActiveElement:()=>active,addDisposableListener:(_,type,fn)=>{listeners.set(type,fn);return{dispose(){}}},toDisposable:fn=>({dispose:fn}),queueMicrotask:fn=>fn(),bar,widths,services:{invokeFunction:fn=>fn({get:key=>key===product?{applicationName:'library-code'}:{onDidShowContextMenu:()=>({dispose(){}}),onDidHideContextMenu:()=>({dispose(){}})}})}};
 const setup='class Harness {'+members.join('\n')+'};const h=new Harness();h.element=bar;h.baseWidth=48;h.floatingHorizontalGutter=8;h.instantiationService=services;h.configurationService={getValue:()=>"autoHide"};h.layoutService={mainContainer:{},getSideBarPosition:()=>1};h.autoHideListeners={};h._onDidChange={fire:()=>widths.push([h.minimumWidth,h.maximumWidth])};h.updateAutoHide();widths.push([h.minimumWidth,h.maximumWidth]);';
 vm.runInNewContext(ts.transpileModule(setup,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,scope);
 listeners.get('mousemove')({target:outside,clientX:598,timeStamp:0});clock.tick(120);
 listeners.get('pointerdown')({target:bar});active=true;listeners.get('focusin')();
 listeners.get('mousemove')({target:outside,clientX:542,timeStamp:121});clock.tick(700);
 assert.deepEqual(JSON.parse(JSON.stringify(widths)),[[0,0],[56,56],[0,0]]);
 listeners.get('keydown')();listeners.get('dragstart')();
 assert.deepEqual(JSON.parse(JSON.stringify(widths.at(-1))),[56,56],'keyboard and drag keep the rail available');
 listeners.get('blur')({timeStamp:820});clock.tick(700);
 assert.deepEqual(JSON.parse(JSON.stringify(widths.at(-1))),[0,0],'window blur releases stale drag and focus protection');
});
