import {afterEach,expect,it,vi} from 'vitest';
import './capture.js';
import {sourceLabels} from './labels';

const Capture=(globalThis as any).LibraryCapture;
const page=(hidden=false)=>({hidden,addEventListener(){},querySelectorAll:()=>[],getElementById:()=>null});
const element=(text:string,{attrs={} as Record<string,string>,classes=[] as string[],tag='BUTTON'}={})=>({tagName:tag,textContent:text,classList:Object.assign([...classes],{contains:(name:string)=>classes.includes(name)}),parentElement:null,getAttribute:(name:string)=>attrs[name]??null,closest(selector:string){return classes.some(name=>selector.split(',').includes('.'+name))?this:null}});
afterEach(()=>{vi.useRealTimers()});

it('marks a hidden pane alive every 60 s',()=>{
 vi.useFakeTimers();
 const sent:any[]=[];
 Capture.create({send:(events:any[])=>sent.push(...events),doc:page(true),win:{addEventListener(){}}});
 vi.advanceTimersByTime(180000);
 expect(sent.filter(e=>e.type==='alive')).toHaveLength(4);
});

it('names a control only from text in the source, never from a title',()=>{
 const capture=Capture.create({send(){},doc:page(),win:{addEventListener(){}},labels:{words:['Archive','chat-row','Settings'],heads:['Actions for ']}});
 expect(capture.control(element('Archive'))).toBe('Archive');
 expect(capture.control(element('Zebra merger memo'))).toBe('button');
 expect(capture.control(element('x',{attrs:{'aria-label':'Actions for Zebra merger memo'}}))).toBe('Actions for *');
 expect(capture.control(element('Settings',{classes:['chat-row']}))).toBe('chat-row:button.chat-row');
 expect(capture.control(element('/srv/private/plan.txt',{attrs:{title:'person@example.com'}}))).toBe('button');
});

it('ignores names that rendered content gives itself',()=>{
 const capture=Capture.create({send(){},doc:page(),win:{addEventListener(){}},labels:{words:['pane-reload','button'],heads:[]}});
 expect(capture.control(element('x',{attrs:{'data-usage':'pane-reload'}}))).toBe('pane-reload');
 expect(capture.control(element('x',{attrs:{'data-usage':'Zebra merger memo'}}))).toBe('button');
 expect(capture.control(element('x',{attrs:{role:'Zebra merger memo'}}))).toBe('button');
});

it('never names a chat link by its text, even when the text is one of the app labels',()=>{
 const capture=Capture.create({send(){},doc:page(),win:{addEventListener(){}},labels:{words:['Archive'],heads:[]}});
 const link=element('Archive',{tag:'A'});link.closest=(selector:string)=>selector.split(',').includes('.workbench-markdown')?link:null;
 expect(capture.control(link)).toBe('content-link');
});

it('reads a link into its type, extension and destination only',()=>{
 expect(Capture.linkFields({kind:'file',path:'/srv/zebra memo.HTML'},'default-browser-window')).toEqual({link:'file',ext:'html',dest:'default-browser'});
 expect(Capture.linkFields({kind:'file',path:'/srv/a.zebra'},'right')).toEqual({link:'file',ext:'other',dest:'pane'});
 expect(Capture.linkFields({kind:'url',url:'https://zebra.example/x.html'},'browser-tab')).toEqual({link:'web',dest:'default-browser'});
 expect(Capture.linkFields({kind:'folder',path:'/srv/zebra'})).toEqual({link:'folder',dest:'folder-menu'});
});

it('records a slash command by name only when the app defines it',()=>{
 const sent:any[]=[],listeners:Record<string,Function>={};
 const capture=Capture.create({send:(events:any[])=>sent.push(...events),doc:page(),win:{addEventListener:(name:string,f:Function)=>{listeners[name]=f}},labels:{words:['compact'],heads:[]}});
 for(const control of ['compact','zebra-merger-memo'])listeners['library-usage']({detail:{type:'slash',control}});
 capture.flush();
 expect(sent.filter(e=>e.type==='slash').map(e=>e.control)).toEqual(['compact','custom']);
});

it('counts a named view of Command Center and no other name',()=>{
 const sent:any[]=[],listeners:Record<string,Function>={};
 const capture=Capture.create({send:(events:any[])=>sent.push(...events),doc:page(),win:{addEventListener:(name:string,f:Function)=>{listeners[name]=f}}});
 for(const [surface,control] of [['command-center','harness'],['project-canvas','tree'],['project-canvas','harness'],['zebra','memo']])listeners['library-usage']({detail:{type:'view',surface,control}});
 capture.flush();
 expect(sent.filter(e=>e.type==='view').map(e=>[e.surface,e.control])).toEqual([['command-center','harness'],['project-canvas','tree'],['project-canvas','unnamed'],['other','unnamed']]);
});

it('takes the error position from a stack frame, not from a path in the message',()=>{
 const message='Unexpected token in /srv/private/merger-plan.ts:12:3\n at merger-plan.ts:12:3';
 const error=new SyntaxError(message);error.stack=`SyntaxError: ${message}\n at f (vscode-webview://x/main-abc.js:9:21)`;
 expect(Capture.signature(error)).toBe('SyntaxError:main-abc.js:9:21');
});

it('does not ask a button for its labels, which searches the whole document',()=>{
 const capture=Capture.create({send(){},doc:page(),win:{addEventListener(){}},labels:{words:['Copy'],heads:[]}});
 const button=Object.defineProperty(element('Copy'),'labels',{get(){throw Error('read')}});
 expect(capture.control(button)).toBe('Copy');
});

it('keeps a secret in an error message out of the signature',()=>{
 const error=new TypeError('Cannot read Zebra merger memo');error.stack='TypeError: Cannot read Zebra merger memo\n at f (vscode-webview://x/main-abc.js:9:21)';
 expect(Capture.signature(error)).toBe('TypeError:main-abc.js:9:21');
});

it('collects labels from source and skips test files',()=>{
 const labels=sourceLabels(new URL('..',import.meta.url).pathname);
 expect(labels.words).toContain('Reload');
 expect(labels.words).not.toContain('Zebra merger memo');
});
