// The extension host's side of usage capture: it owns the event file, so recording works with the server down.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{randomBytes}=require('node:crypto');

const TYPES=new Set(['click','command','slash','seen','pane_error','pane_blank','stall','self_reload','alive','link','view']);
const HOWS=new Set(['click','shortcut','right-click','palette','menu','modified-click','double-click']);
const LINKS=new Set(['folder','file','web','chat','other']);
const DESTS=new Set(['pane','app-browser','default-browser','folder-menu','system-app']);
const EXTS=new Set(('html htm pdf md mdx txt log csv tsv json jsonl yaml yml toml xml parquet xlsx xls docx doc pptx ppt tex bib py ipynb r jl js cjs mjs jsx ts tsx css sh sql c cpp h rs go java png jpg jpeg gif webp svg heic mp4 mov mp3 wav zip gz tar').split(' '));
const NAME=/^[\w .:*+&()'>…,?!#-]{1,80}$/;
const SURFACE=/^[a-z][a-z0-9:-]{0,39}$/i;
const SIG=/^[\w.:#-]{1,120}$/;

// Only the installed app writes her file, to the folder its build named; tests and isolated builds write nowhere unless told where.
function eventsDir(extensionPath,env=process.env,home=os.homedir(),local=path.join(__dirname,'local-paths.json')){
 if(env.LIBRARY_UI_EVENTS_DIR)return env.LIBRARY_UI_EVENTS_DIR;
 if(!extensionPath.startsWith(path.join(home,'Applications')+path.sep))return null;
 try{return JSON.parse(fs.readFileSync(local,'utf8')).events||null;}catch{return null;}
}

function clean(event,client,build,window){
 if(!event||!TYPES.has(event.type))return null;
 const ts=typeof event.ts==='string'&&/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(event.ts)?event.ts:new Date().toISOString();
 const line={ts,client,build,window,type:event.type,surface:SURFACE.test(event.surface)?event.surface:'other'};
 if(event.control!==undefined)line.control=NAME.test(event.control)?event.control:'unnamed';
 if(HOWS.has(event.how))line.how=event.how;
 if(event.type==='link'){
  if(!LINKS.has(event.link)||!DESTS.has(event.dest))return null;
  line.link=event.link;line.dest=event.dest;
  if(event.link==='file')line.ext=EXTS.has(event.ext)?event.ext:'other';
 }
 line.n=Number.isInteger(event.n)&&event.n>0&&event.n<100000?event.n:1;
 if(Number.isFinite(event.ms))line.ms=Math.round(event.ms);else if(event.type==='stall')return null;
 if(typeof event.sig==='string'&&SIG.test(event.sig))line.sig=event.sig;
 return line;
}

// The type of a link and where it opened, from what was opened. Only the type and a listed extension leave here.
function linkFields(resource,destination,folder=false){
 const kind=resource?.kind;
 const link=folder?'folder':kind==='url'?(/^https?:/i.test(resource.url||'')?'web':'other'):['file','chat'].includes(kind)?kind:'other';
 const ext=path.posix.extname(String(resource?.path||resource?.title||'')).slice(1).toLowerCase();
 const dest=folder?'folder-menu':destination==='system'?'system-app':/browser/.test(destination||'')?'default-browser':link==='web'?'app-browser':'pane';
 return {link,ext,dest};
}
// A link Code-OSS itself opened for a webview: an HTML preview, or an official Claude or Codex chat.
function coreLink({href,surface,...event}){
 const url=/^https?:/i.test(href),chat=/^library-code:.*\/chat\//.test(href),file=/^file:/i.test(href);
 let name='';try{name=decodeURIComponent(new URL(href).pathname);}catch{/* not a parsable address: type "other" */}
 return {...event,surface:/claude|chatgpt/i.test(surface)?'chat':'document',how:'click',...linkFields({kind:url?'url':chat?'chat':file?'file':'other',url:href,path:name},url?'browser':'')};
}

function createLog({dir,build='',window=randomBytes(4).toString('hex'),client='native',delay=2000}){
 let pending=[],timer=null,writing=Promise.resolve();
 const seen=new Set();
 const file=ts=>path.join(dir,ts.slice(0,7)+'.jsonl');
 // Another window or an earlier start may already have listed a control today.
 if(dir)writing=fs.promises.readFile(file(new Date().toISOString()),'utf8').then(text=>{
  const today=new Date().toISOString().slice(0,10);
  for(const row of text.split('\n'))if(row.startsWith('{"ts":"'+today)&&row.includes('"type":"seen"')){try{const value=JSON.parse(row);seen.add([today,value.client,value.surface,value.control].join('|'));}catch{/* a torn line is not an entry */}}
 }).catch(()=>{});
 const take=()=>{
  const months=new Map();
  for(const line of pending){
   if(line.type==='seen'){const key=[line.ts.slice(0,10),line.client,line.surface,line.control].join('|');if(seen.has(key))continue;seen.add(key);}
   months.set(file(line.ts),(months.get(file(line.ts))||'')+JSON.stringify(line)+'\n');
  }
  pending=[];clearTimeout(timer);timer=null;return months;
 };
 function flush(){
  writing=writing.then(async()=>{const months=take();if(!months.size)return;await fs.promises.mkdir(dir,{recursive:true,mode:0o700});for(const [name,text] of months)await fs.promises.appendFile(name,text,{mode:0o600});}).catch(()=>{});
  return writing;
 }
 function write(event){
  if(!dir)return;
  const line=clean(event,client,build,window);
  if(!line)return;
  pending.push(line);
  if(pending.length>=200)void flush();else if(!timer){timer=setTimeout(flush,delay);timer.unref?.();}
 }
 function flushSync(){
  try{const months=take();if(!months.size)return;fs.mkdirSync(dir,{recursive:true,mode:0o700});for(const [name,text] of months)fs.appendFileSync(name,text,{mode:0o600});}catch{/* dropped */}
 }
 return {write,flush,flushSync};
}

function create(vscode,context,{clock=Date.now}={}){
 let build='';try{build=require('./build-info.json').id;}catch{/* an unbuilt source tree has no build id */}
 const log=createLog({dir:eventsDir(context.extensionUri?.fsPath||''),build});
 const reloads=new Map();
 const record=(type,fields={})=>log.write({type,surface:'exthost',...fields});
 const link=(resource,{surface,how,destination,folder})=>record('link',{surface,how,...linkFields(resource,destination,folder)});
 function start(){
  // Buttons, menus, shortcuts and the command palette of the window itself, from libraryUsage.ts in the core.
  context.subscriptions.push(vscode.commands.registerCommand('_library.usage',events=>receive(events.map(event=>event.type==='link'?coreLink(event):event),'workbench')));
  for(const {command} of context.extension?.packageJSON?.contributes?.commands||[])record('seen',{surface:'command',control:command});
  let last=Date.now();
  const timer=setInterval(()=>{
   const now=Date.now(),gap=now-last-1000;last=now;
   // A gap over a minute is the Mac asleep, not a stall.
   if(gap>2000&&gap<60000)record('stall',{control:'exthost',ms:gap});
  },1000);
  timer.unref?.();
  // A closed window goes silent like a frozen one; this last mark tells them apart.
  context.subscriptions.push({dispose:()=>{clearInterval(timer);if(marked)record('alive',{control:'closing'});log.flushSync();}});
 }
 // True when the pane may be rebuilt: always by hand, by itself once in ten minutes.
 function allowReload(key,surface,auto,now=Date.now()){
  if(auto&&now-(reloads.get(key)??-Infinity)<600000)return false;
  if(auto){reloads.set(key,now);record('self_reload',{surface,control:'pane'});}
  return true;
 }
 // Every pane sends its own mark; one a minute per window is written.
 let marked=0;
 function receive(events,surface){
  if(!Array.isArray(events))return;
  for(const event of events.slice(0,500)){
   if(event?.type==='alive'){if(clock()-marked<55000)continue;marked=clock();void Promise.resolve().then(log.flush);}
   log.write({...event,surface:event?.surface||surface});
  }
 }
 // A webview that never loads cannot report itself, so the host times it. Only time on screen and awake counts.
 function watchLoad(view,surface,{limit=20000,tick=1000,clock=Date.now}={}){
  let waited=0,last=clock(),reported=false;
  const timer=setInterval(()=>{
   const now=clock(),gap=now-last;last=now;
   if(!view.visible||gap>=60000)return;
   waited+=gap;
   if(!reported&&waited>=limit){reported=true;record('pane_blank',{surface,control:'pane',sig:'never_loaded',ms:waited});}
  },tick);
  timer.unref?.();
  const stop=()=>clearInterval(timer);
  return {stop,ready(){stop();if(reported){reported=false;record('pane_blank',{surface,control:'pane',sig:'loaded_late',ms:waited+(view.visible?clock()-last:0)});}}};
 }
 return {link,record,receive,allowReload,watchLoad,start,flush:log.flush};
}

module.exports={create,createLog,clean,eventsDir,linkFields,coreLink,EXTS};
