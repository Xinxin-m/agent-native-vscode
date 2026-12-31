const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {create,createLog,eventsDir,EXTS}=require('../usage.cjs');

const folder=()=>fs.mkdtempSync(path.join(os.tmpdir(),'usage-'));
const read=dir=>fs.readdirSync(dir).flatMap(n=>fs.readFileSync(path.join(dir,n),'utf8').trim().split('\n')).map(JSON.parse);
const host=(dir,clock)=>{
 process.env.LIBRARY_UI_EVENTS_DIR=dir;
 const handlers={},subscriptions=[];
 const usage=create({commands:{registerCommand:(name,fn)=>{handlers[name]=fn;return {dispose(){}}}}},{subscriptions,extensionUri:{fsPath:'/x'}},{clock});
 delete process.env.LIBRARY_UI_EVENTS_DIR;
 return {usage,handlers,subscriptions};
};

test('only the installed app writes without an explicit folder',()=>{
 const local=path.join(folder(),'local-paths.json');fs.writeFileSync(local,'{"events":"/srv/events"}');
 assert.equal(eventsDir('/tmp/build/extension',{},'/srv/me',local),null);
 assert.equal(eventsDir('/srv/me/Applications/App.app/extension',{},'/srv/me',local),'/srv/events');
});

test('records a command and lists a control once a day across restarts',async()=>{
 const dir=folder();
 for(let start=0;start<2;start++){
  const {usage,handlers,subscriptions}=host(dir);usage.start();
  handlers['_library.usage']([{type:'command',surface:'command',control:'library.settings',how:'palette'}]);
  usage.receive([{type:'seen',control:'Archive'},{type:'seen',control:'Archive'}],'chat');
  await new Promise(done=>setTimeout(done,20));await usage.flush();
  for(const item of subscriptions)item.dispose();
 }
 assert.deepEqual(read(dir).map(e=>[e.type,e.control]),[['command','library.settings'],['seen','Archive'],['command','library.settings']]);
});

test('drops unsafe values and a stall without a length, and never throws on a failed write',async()=>{
 const dir=folder(),log=createLog({dir});
 log.write({type:'click',surface:'/srv/x',control:'/srv/private/plan.txt',sig:'person@example.invalid'});
 log.write({type:'stall',control:'main-thread'});log.write({type:'prompt',control:'hello'});log.write(null);
 await log.flush();
 assert.deepEqual(read(dir).map(({type,surface,control,sig})=>({type,surface,control,sig})),[{type:'click',surface:'other',control:'unnamed',sig:undefined}]);
 const broken=createLog({dir:path.join(dir,fs.readdirSync(dir)[0],'not-a-folder')});
 broken.write({type:'alive',surface:'chat'});await broken.flush();
});

test('writes one alive mark a minute for a window, only when a pane sends one, and marks an orderly close',async()=>{
 const dir=folder();let now=1e9;
 const {usage,subscriptions}=host(dir,()=>now);usage.start();
 await usage.flush();
 assert.ok(!fs.existsSync(path.join(dir,'none'))&&(!fs.readdirSync(dir).length||read(dir).every(e=>e.type!=='alive')));
 for(const at of [0,100,30000,60000,60100]){now=1e9+at;usage.receive([{type:'alive'}],'sidebar');await usage.flush();}
 for(const item of subscriptions)item.dispose();
 const marks=read(dir).filter(e=>e.type==='alive');
 assert.deepEqual(marks.map(e=>e.control),[undefined,undefined,'closing']);
 assert.equal(new Set(marks.map(e=>e.window)).size,1);
});

test('rebuilds a failing pane by itself once in ten minutes',()=>{
 const {usage}=host(folder());
 assert.equal(usage.allowReload('chat:a','chat',true,0),true);
 assert.equal(usage.allowReload('chat:a','chat',true,1000),false);
 assert.equal(usage.allowReload('chat:a','chat',false,1000),true);
 assert.equal(usage.allowReload('chat:a','chat',true,700000),true);
});

test('reports a pane that never loads, counting only time on screen',async t=>{
 t.mock.timers.enable({apis:['setInterval']});
 const dir=folder();let now=0;
 const {usage}=host(dir),view={visible:false};
 const watch=usage.watchLoad(view,'chat',{clock:()=>now});
 const pass=seconds=>{for(let i=0;i<seconds;i++){now+=1000;t.mock.timers.tick(1000);}};
 pass(60);view.visible=true;pass(19);
 now+=3600000;t.mock.timers.tick(1000);
 await usage.flush();assert.equal(fs.readdirSync(dir).length,0);
 pass(1);pass(5);watch.ready();await usage.flush();
 assert.deepEqual(read(dir).map(e=>[e.type,e.surface,e.sig,e.ms]),[['pane_blank','chat','never_loaded',20000],['pane_blank','chat','loaded_late',25000]]);
});

test('records a link by type, extension, destination and how, never its address',async()=>{
 const dir=folder(),{usage}=host(dir),chat={surface:'chat',how:'click'};
 usage.link({kind:'file',path:'/srv/zebra/merger memo.HTML'},{...chat,destination:'browser-tab',how:'modified-click'});
 usage.link({kind:'file',path:'/srv/zebra/notes.zebra'},chat);
 usage.link({kind:'file',path:'/srv/zebra.pdf/plan'},{...chat,destination:'system',how:'right-click'});
 usage.link({kind:'file',path:'/srv/zebra'},{...chat,folder:true});
 usage.link({kind:'url',url:'https://zebra.example/a.html?q=memo'},chat);
 usage.link({kind:'url',url:'https://zebra.example/a.html'},{...chat,destination:'default-browser-window',how:'double-click'});
 usage.link({kind:'url',url:'mailto:zebra@example.invalid'},{...chat,how:'zebra'});
 usage.link({kind:'chat',key:'zebra',title:'zebra.md'},{surface:'document',how:'click'});
 await usage.flush();
 const text=fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0]),'utf8');
 assert.doesNotMatch(text,/zebra|memo|srv|example|https?:/i);
 assert.deepEqual(read(dir).map(e=>[e.surface,e.link,e.ext,e.dest,e.how]),[
  ['chat','file','html','default-browser','modified-click'],['chat','file','other','pane','click'],['chat','file','other','system-app','right-click'],
  ['chat','folder',undefined,'folder-menu','click'],['chat','web',undefined,'app-browser','click'],['chat','web',undefined,'default-browser','double-click'],
  ['chat','other',undefined,'pane',undefined],['document','chat',undefined,'pane','click']]);
});

test('classifies the links the window itself reports and drops their address',async()=>{
 const dir=folder(),{usage,handlers,subscriptions}=host(dir);usage.start();
 const send=(href,surface)=>({type:'link',href,surface});
 handlers['_library.usage']([send('https://zebra.example/x.pdf','claudeVSCodePanel'),send('file:///srv/zebra%20memo.md#L3','chatgpt.view'),send('library-code://library.tools/chat/zebra','library.html'),send('not a zebra address','library.html')]);
 await usage.flush();
 for(const item of subscriptions)item.dispose();
 const links=read(dir).filter(e=>e.type==='link');
 assert.doesNotMatch(JSON.stringify(links),/zebra|memo|srv/i);
 assert.deepEqual(links.map(e=>[e.surface,e.link,e.ext,e.dest]),[['chat','web',undefined,'default-browser'],['chat','file','md','pane'],['document','chat',undefined,'pane'],['document','other',undefined,'pane']]);
});

test('the three writers accept the same file types',()=>{
 const backend=path.join(__dirname,'../../../../chat-dashboard'),own=[...EXTS].sort();
 for(const [name,pattern] of [['web/ui-capture.js',/EXTS = new Set\(\('([^']+)'/],['ui_events.py',/EXTS = frozenset\("""([^"]+)"""/]])
  assert.deepEqual(fs.readFileSync(path.join(backend,name),'utf8').match(pattern)[1].split(/\s+/).sort(),own,name);
});

test('opening a chat link records where it went; a restore or an internal open records nothing',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../extension.cjs'),'utf8'),start=source.indexOf(' async function open(resource,'),end=source.indexOf(' async function openResolved(',start);
 const links=[];let opened;
 const open=require('node:vm').runInNewContext(source.slice(start,end)+';open',{usage:{link:(resource,link)=>links.push([resource.kind,link])},fileOpens:run=>run(),openResolved:async()=>opened,preferences:{openDefault:'default-browser'}});
 const link={surface:'chat',how:'click'};
 await open({kind:'file'},'tab',1);
 await open({kind:'file'},undefined,1,undefined,link);
 await open({kind:'file'},'system',1,undefined,link);
 opened='folder';await open({kind:'file'},undefined,1,undefined,link);
 assert.deepEqual(links.map(([kind,l])=>[kind,l.how,l.destination,l.folder]),[['file','click','default-browser',false],['file','click','system',false],['file','click','default-browser',true]]);
});
