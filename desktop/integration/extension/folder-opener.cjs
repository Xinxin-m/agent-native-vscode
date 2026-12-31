'use strict';
// The one folder opener behind Cmd+Shift+G, File > Open Folder and every "Open folder" button:
// pick a location, type or browse to a folder, and show it in Files.
const fs=require('node:fs/promises');
const os=require('node:os');
const {posix}=require('node:path');
const remoteBrowser=require('./remote-browser.cjs');

const RECENT='library.recentFolders';
const typedPath=value=>/^(\/|~(\/|$))/.test(value.trim());
const mac=id=>!id||id==='mac'||id==='local';
const hostLabel=(hosts,id)=>mac(id)?'This Mac':hosts.find(h=>h.id===id)?.label||id;
const connection=host=>mac(host.id)||host.state==='online'?'Connected':['unknown','stale'].includes(host.state)?'Not checked yet':'Not connected';
const openable=host=>mac(host.id)||(host.configured!==false&&Boolean(host.read_alias));

async function listLocal(path){
 const folder=path==='~'?os.homedir():path.startsWith('~/')?os.homedir()+path.slice(1):posix.resolve(path);
 const entries=(await fs.readdir(folder,{withFileTypes:true}));
 return {path:folder,entries:await Promise.all(entries.map(async e=>({name:e.name,
  directory:e.isDirectory()||(e.isSymbolicLink()&&await fs.stat(posix.join(folder,e.name)).then(s=>s.isDirectory(),()=>false))})))};
}

function recentFolders(stored,roots,limit=8){
 const seen=new Set(),result=[];
 for(const row of [...stored,...[...roots].reverse()]){
  const key=(row.host_id||'mac')+'\n'+row.path;
  if(!row.path||row.path==='/'||seen.has(key))continue;
  seen.add(key);result.push({host_id:row.host_id||'mac',path:row.path});
 }
 return result.slice(0,limit);
}

// Screens are pure: what the list shows for a location, a folder listing and the typed text.
function homeItems({hosts,recents,value,separator}){
 const head=label=>({label,kind:separator});
 const typed=typedPath(value)?hosts.map(host=>({label:'$(arrow-right) Go to '+value.trim(),description:'on '+hostLabel(hosts,host.id),alwaysShow:true,go:{host:host.id,path:value.trim()}})):[];
 return [...typed,head('Locations'),
  ...hosts.map(host=>({label:(mac(host.id)?'$(device-desktop) ':connection(host)==='Not connected'?'$(debug-disconnect) ':'$(remote) ')+hostLabel(hosts,host.id),
   description:connection(host)+(mac(host.id)?'':' · read-only')+(connection(host)==='Not connected'?' · select to reconnect':''),go:{host:host.id,path:'~'},reconnect:connection(host)==='Not connected'})),
  ...recents.length?[head('Recent workspaces'),...recents.map(row=>({label:'$(history) '+(posix.basename(row.path)||row.path),description:hostLabel(hosts,row.host_id),detail:row.path,open:row}))]:[]];
}

function folderItems({host,listing,value,files,separator}){
 const entries=[...listing.entries].sort((a,b)=>Number(b.directory)-Number(a.directory)||Number(a.name.startsWith('.'))-Number(b.name.startsWith('.'))||a.name.localeCompare(b.name)).filter(e=>files||e.directory);
 const join=name=>posix.join(listing.path,name);
 return [
  ...typedPath(value)?[{label:'$(arrow-right) Go to '+value.trim(),alwaysShow:true,go:{host,path:value.trim()}}]:[],
  {label:'$(check) Open this folder',description:listing.path,alwaysShow:!typedPath(value),open:{host_id:host,path:listing.path}},
  ...listing.path==='/'?[]:[{label:'$(arrow-up) Parent folder',go:{host,path:posix.dirname(listing.path)}}],
  ...mac(host)?[{label:'$(folder-opened) Choose in Finder…',finder:true}]:[],
  {label:listing.truncated?'Folder contents (first 10,000)':'Folder contents',kind:separator},
  ...entries.map(e=>e.directory?{label:'$(folder) '+e.name,go:{host,path:join(e.name)},target:{host_id:host,path:join(e.name)}}:{label:'$(file) '+e.name,open:{host_id:host,path:listing.path,file:join(e.name)}})
 ];
}

function createFolderOpener(vscode,{api,memory,open,list=remoteBrowser.list,local=listLocal}){
 let active;
 async function run({files=false}={}){
  if(active){active.show();return;}
  const pick=vscode.window.createQuickPick();active=pick;
  const back={iconPath:new vscode.ThemeIcon('arrow-left'),tooltip:'All locations'},home={iconPath:new vscode.ThemeIcon('home'),tooltip:'Home folder'},openRow={iconPath:new vscode.ThemeIcon('check'),tooltip:'Open this folder'};
  const separator=vscode.QuickPickItemKind.Separator;
  let hosts=[{id:'mac'}],recents=recentFolders(memory.get(RECENT,[]),[]),screen={name:'home'},turn=0;
  pick.matchOnDescription=true;pick.matchOnDetail=true;pick.sortByLabel=false;
  const draw=()=>{
   if(screen.name==='home'){
    pick.title='Open Folder';pick.placeholder='Choose a location or a recent workspace, or paste a path';pick.buttons=[];
    pick.items=homeItems({hosts,recents,value:pick.value,separator});
   }else if(screen.name==='folder'){
    pick.title='Open Folder · '+hostLabel(hosts,screen.host)+' · '+screen.listing.path+(mac(screen.host)?'':' (read-only)');
    pick.placeholder='Filter folders, or paste a path';pick.buttons=[back,home];
    pick.items=folderItems({host:screen.host,listing:screen.listing,value:pick.value,files,separator}).map(item=>item.target?{...item,buttons:[openRow]}:item);
   }
  };
  const failed=(host,path,error)=>{
   screen={name:'failed'};pick.value='';pick.buttons=[back];
   pick.title='Open Folder · '+hostLabel(hosts,host)+' · could not open '+path;
   pick.placeholder=String(error.message||error).replace(/\s+/g,' ').slice(0,200);
   const alias=!mac(host)&&hosts.find(h=>h.id===host)?.read_alias;
   pick.items=[
    ...mac(host)?[]:[{label:'$(debug-restart) Reconnect and retry',alwaysShow:true,reconnect:true,go:{host,path}}],
    {label:'$(refresh) Retry',alwaysShow:true,go:{host,path}},
    ...alias?[{label:'$(terminal) Sign in via SSH in a terminal',alwaysShow:true,ssh:host}]:[],
    ...path==='~'?[]:[{label:'$(home) Go to the home folder',alwaysShow:true,go:{host,path:'~'}}],
    {label:'$(arrow-left) Choose another location',alwaysShow:true,home:true}];
  };
  const goHome=()=>{turn++;screen={name:'home'};pick.busy=false;pick.value='';draw();};
  const go=async(host,path,reconnect)=>{
   const mine=++turn;pick.busy=true;pick.value='';
   pick.title='Open Folder · '+hostLabel(hosts,host)+' · '+(reconnect?'reconnecting…':'loading…');pick.items=[];
   try{
    if(reconnect){const {host:probed}=await api('/api/hosts/probe',{id:host,reconnect:true});hosts=hosts.map(h=>h.id===host?{...h,...probed}:h);}
    const row=hosts.find(h=>h.id===host);
    const listing=mac(host)?await local(path):await list(row,path);
    if(mine!==turn)return;
    screen={name:'folder',host,listing};draw();
   }catch(error){if(mine===turn)failed(host,path,error);}
   finally{if(mine===turn)pick.busy=false;}
  };
  const finish=async target=>{
   turn++;pick.hide();
   try{
    await open(target);
    await memory.update(RECENT,recentFolders([{host_id:target.host_id,path:target.path},...memory.get(RECENT,[])],[]));
   }catch(error){
    const again=await vscode.window.showErrorMessage('Could not open '+target.path+': '+error.message,'Choose Again');
    if(again)void run({files});
   }
  };
  pick.onDidChangeValue(()=>{if(screen.name!=='failed'&&!pick.busy)draw();});
  pick.onDidTriggerButton(button=>{if(button===back)goHome();else void go(screen.host,'~');});
  pick.onDidTriggerItemButton(({item})=>void finish(item.target));
  pick.onDidAccept(async()=>{
   const item=pick.selectedItems[0]||pick.activeItems[0];if(!item)return;
   if(item.home)goHome();
   else if(item.go)void go(item.go.host,item.go.path,item.reconnect);
   else if(item.open)void finish(item.open);
   else if(item.ssh){pick.hide();const terminal=vscode.window.createTerminal({name:'Connect · '+hostLabel(hosts,item.ssh)});terminal.show();terminal.sendText("ssh "+remoteBrowser.aliasFor(hosts.find(h=>h.id===item.ssh)));}
   else if(item.finder){
    const from=screen.listing.path;pick.hide();
    const found=await vscode.window.showOpenDialog({canSelectFiles:files,canSelectFolders:true,canSelectMany:false,defaultUri:vscode.Uri.file(from),title:'Open Folder'});
    if(!found?.length)return;
    const chosen=found[0].fsPath,directory=(await fs.stat(chosen)).isDirectory();
    void finish(directory?{host_id:'mac',path:chosen}:{host_id:'mac',path:posix.dirname(chosen),file:chosen});
   }
  });
  pick.onDidHide(()=>{turn++;if(active===pick)active=undefined;pick.dispose();});
  draw();pick.show();
  pick.busy=true;
  const [live,roots]=await Promise.allSettled([api('/api/hosts'),api('/api/files/roots')]);
  if(active!==pick)return;
  if(live.status==='fulfilled')hosts=(live.value.hosts||[]).filter(openable);
  else pick.title='Open Folder · the Library server is not answering, so only This Mac is listed';
  recents=recentFolders(memory.get(RECENT,[]),roots.status==='fulfilled'?roots.value.roots||[]:[]);
  if(screen.name==='home'){pick.busy=false;const title=pick.title;draw();if(live.status!=='fulfilled')pick.title=title;}
 }
 return {open:run};
}

module.exports={createFolderOpener,homeItems,folderItems,recentFolders,listLocal};
