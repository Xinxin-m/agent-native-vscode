"use strict";
const vscode=require('vscode');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,randomBytes}=require('node:crypto');
const {createWorkspaceTrustGuard}=require('./workspace-trust.cjs');
const bridge=require('./bridge.cjs');const {tabTitle,tabIcon}=require('./tab-title.cjs');
const {createReadCache,createDispatcher,scopeState}=require('./rpc-flow.cjs');
const {utilityDestination,targetColumn,resourceKey,besideFileColumn}=require('./panes.cjs');
const agentTabs=require('./agent-tabs.cjs');
const {splitStorage,named,linkedKey,hasUserContent,nativeChatKey}=require('./chat-identity.cjs');
const {revealWorkspaceFolder,showInitialChats,createWorkspaceChoice,canBrowseFilesHost}=require('./workspace-navigation.cjs');
const defaults={theme:'dark',fontSize:14,lineHeight:1.65,readingWidth:780,openDefault:'right',maxAutoPanes:3,defaultProvider:'ask',defaultModels:{},thinking:'collapsed',toolOutput:'folded',composerMax:null,foldComposer:true,sendKey:'enter',whileWorking:'queue',openAtLatest:true,tabGroups:'manual',groupFiles:false,confirmMoves:'some',showHidden:false,liveRefresh:15};
async function revealExisting(vscode,resource,column,background=false){
 try{return await vscode.commands.executeCommand('_library.revealExisting',resource,column,background);}
 catch(error){if(error?.message === "command '_library.revealExisting' not found")return false;throw error;}
}
// A restored tab stays unresolved until shown, so neither the panel map nor revealExisting sees a Sessions tab; match it by title.
async function focusTab(vscode,match){
 for(const group of vscode.window.tabGroups.all){
  const index=group.tabs.findIndex(match);if(index<0)continue;
  const nth=['First','Second','Third','Fourth','Fifth','Sixth','Seventh','Eighth'][group.viewColumn-1];
  if(nth)await vscode.commands.executeCommand(`workbench.action.focus${nth}EditorGroup`);
  await vscode.commands.executeCommand('workbench.action.openEditorAtIndex',index);return true;
 }
 return false;
}
async function choosePaneChat(vscode, api, open, storage){
 const group=vscode.window.tabGroups.activeTabGroup;
 if(!group)return;
 const state=await api('/api/state');
 const projects=new Map((state.projects?.projects||[]).map(project=>[project.id,project.name]));
 const assignments=state.projects?.assignments||{};
 const items=(state.chats||[]).filter(historyChat).map(chat=>{
  const source=String(chat.source||chat.provider||'').toLowerCase();
  const provider=source==='claude'?'Claude':source==='codex'?'Codex':source;
  return {label:chat.title||'Untitled conversation',description:[provider,projects.get(assignments[chat.key])].filter(Boolean).join(' · '),detail:[chat.model_main,chat.node||chat.host_id,chat.key].filter(Boolean).join(' · '),chat,provider:source};   // the key in the detail line lets a session ID (full or prefix) find the chat
 });
 const options=[{id:'all',label:'All agents',icon:'list-unordered'},{id:'codex',label:'Codex',icon:'code'},{id:'claude',label:'Claude',icon:'comment-discussion'}];
 const saved=storage.get('paneHistoryProvider','all');let provider=options.some(option=>option.id===saved)?saved:'all',saveQueue=Promise.resolve();
 const picker=vscode.window.createQuickPick();picker.title='Open chat in this pane';picker.placeholder='Search conversations';picker.matchOnDescription=true;picker.matchOnDetail=true;
 function render(){
  picker.prompt=`Provider: ${options.find(option=>option.id===provider).label} · Use the filter buttons to switch`;
  picker.items=provider==='all'?items:items.filter(item=>item.provider===provider);
  picker.buttons=options.map(option=>({iconPath:new vscode.ThemeIcon(option.icon),tooltip:option.label,toggle:{checked:option.id===provider}}));
 }
 const selected=await new Promise(resolve=>{
  let selection;
  picker.onDidTriggerButton(button=>{
   const next=options.find(option=>option.label===button.tooltip);if(!next)return;
   provider=next.id;render();
   saveQueue=saveQueue.then(()=>storage.update('paneHistoryProvider',next.id)).catch(error=>{void vscode.window.showErrorMessage(`Could not save provider filter: ${error.message||String(error)}`);});
  });
  picker.onDidAccept(()=>{if(picker.selectedItems[0]){selection=picker.selectedItems[0];picker.hide();}});
  picker.onDidHide(()=>{picker.dispose();resolve(selection);});
  render();picker.show();
 });
 await saveQueue;
 if(!selected||!vscode.window.tabGroups.all.includes(group)||!group.viewColumn)return;
 return open({kind:'chat',key:selected.chat.key,title:selected.chat.title||'Untitled conversation',meta:selected.chat},'tab',group.viewColumn);
}
// Same rule as the workbench history: no subagent or automation chats.
function historyChat(chat){return typeof chat.key==='string'&&Boolean(chat.key)&&!chat.automation&&!chat.is_child&&!chat.parent_key&&!chat.parent_agent_id&&!chat.parent_session_id&&(!chat.root_key||chat.root_key===chat.key);}
function validProjectMapId(id){return typeof id==='string'&&/^[A-Za-z0-9_.:-]{1,512}$/.test(id)&&!id.includes('..');}
async function chooseProjectMap(vscode, api, open, project, title){
 if(!project){
  const ledger=await api('/api/tasks').catch(()=>({}));
  const catalog=Array.isArray(ledger.managed_projects)?{projects:ledger.managed_projects}:await api('/api/project_catalog');
  const items=(catalog.projects||[]).filter(item=>typeof item.id==='string'&&/^[A-Za-z0-9_.:-]{1,512}$/.test(item.id)&&!item.id.includes('..')).map(item=>({label:item.name||item.title||item.id,id:item.id}));
  const selected=await vscode.window.showQuickPick(items,{title:'Open project map',placeHolder:'Search projects'});
  if(!selected)return;
  project=selected.id;title=selected.label;
 }
 return open({kind:'project-map',project_id:project,title});
}
function activate(context){
 const doubleClickMs=require('./gestures.cjs').doubleClickInterval();
 const {revealFileTab,serializeFileOpens}=require('./file-tab.cjs');
 const fileOpens=serializeFileOpens();
 const panels=new Map(),views=new Set(),fileViews=new Set();let preferences={...defaults,...context.globalState.get('preferences',{})};
 const preferenceWrites={settled:Promise.resolve()};
 const chatNavigationViews=new Set();
 const workspaceChoice=createWorkspaceChoice(context.workspaceState,choice=>{for(const w of chatNavigationViews)void w.postMessage({type:'workspaceChoice',choice});});
 const base=()=>bridge.endpoint(vscode.workspace.getConfiguration('library').get('endpoint'));
 // A new chat list tells every view to ask for its part at once instead of at its next poll.
 const reads=createReadCache(bridge.request,{sendState:bridge.requestState,onState:()=>{for(const w of views)void w.postMessage({type:'stateChanged'});}});
 const api=(p,b,options)=>reads.request(base(),p,b,options);
 // Index new transcripts when the app opens; views pick them up through the revision poll.
 void Promise.resolve().then(()=>api('/api/sync',{})).catch(()=>{});
 const projectMaps=require('./project-map.cjs').create({vscode,context,openSession:key=>open({kind:'chat',key,title:'Conversation'}),theme:()=>preferences.theme==='system'?(vscode.window.activeColorTheme.kind===vscode.ColorThemeKind.Dark?'dark':'light'):preferences.theme});
 const showError=e=>vscode.window.showErrorMessage(e.message||String(e));
 const trusted=createWorkspaceTrustGuard(vscode,showError);
 const notificationPoller=require('./notifications.cjs').create({vscode,api,canAct:()=>vscode.workspace.isTrusted});notificationPoller.start();context.subscriptions.push({dispose:()=>notificationPoller.stop()});
 if(preferences.openDefault==='preview')preferences.openDefault='tab';
 if(!preferences.interfaceScaleVersion){preferences={...preferences,fontSize:14,interfaceScaleVersion:1};void context.globalState.update('preferences',preferences).catch(showError);}
 void require('./interface-scale.cjs').apply(vscode,preferences.fontSize).catch(showError);
 if(['beige','sage'].includes(preferences.theme))void require('./themes.cjs').apply(vscode,preferences.theme).catch(showError);
 const filesTab=require('./files-tab.cjs').create(vscode,{api,backups:vscode.Uri.joinPath(context.globalStorageUri,'file-backups')});
 let navigationView=null;
 const refreshFiles=()=>{for(const w of fileViews)void w.postMessage({type:'refresh'});};
 context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(()=>{for(const w of views)void w.postMessage({type:'refresh'});}));
 context.subscriptions.push(require('./github-accounts.cjs').watch(vscode,()=>{for(const w of views)void w.postMessage({type:'refresh'});}));
 context.subscriptions.push(vscode.workspace.onDidRenameFiles(refreshFiles),vscode.workspace.onDidCreateFiles(refreshFiles),vscode.workspace.onDidDeleteFiles(refreshFiles),vscode.workspace.onDidChangeWorkspaceFolders(refreshFiles));
 const remoteProvider=require('./remote-files.cjs').createProvider(vscode,api,p=>bridge.requestBytes(base(),p));
 context.subscriptions.push(remoteProvider,vscode.workspace.registerFileSystemProvider('library-file',remoteProvider,{isCaseSensitive:true,isReadonly:true}));
 require('./remote-search.cjs').register(vscode,context,api);
 const referenceProvider=require('./remote-document-reference.cjs').createProvider(vscode,api,p=>bridge.requestBytes(base(),p));
 context.subscriptions.push(referenceProvider,vscode.workspace.registerFileSystemProvider('library-reference',referenceProvider,{isCaseSensitive:true,isReadonly:true}));
 async function addWorkspace(){
  const hosts=(await api('/api/hosts')).hosts||[];
  const choice=await vscode.window.showQuickPick([{label:'This Mac',id:'mac'},...hosts.filter(h=>h.id!=='mac'&&canBrowseFilesHost(h)).map(h=>({label:h.label||h.id,description:'Remote files · read-only',id:h.id}))],{title:'Add a workspace to Files'});if(!choice)return;
  let folderPath,selectedFile,remoteFile;
  if(choice.id==='mac'){const picked=await vscode.window.showOpenDialog({canSelectFolders:true,canSelectFiles:true,canSelectMany:false,title:'Add a folder to Files'});if(!picked?.length)return;const stat=await vscode.workspace.fs.stat(picked[0]);if(stat.type&vscode.FileType.Directory)folderPath=picked[0].fsPath;else {selectedFile=picked[0];folderPath=path.dirname(selectedFile.fsPath);}}
  else {const host=hosts.find(h=>h.id===choice.id);const selected=await require('./remote-browser.cjs').browse(vscode,{...host,label:choice.label});if(!selected)return;folderPath=selected.folder;remoteFile=selected.file;}
  const root=await revealWorkspaceFolder(vscode,api,context.globalState,{host_id:choice.id,path:folderPath,access:choice.id==='mac'?'write':'read'});
  if(remoteFile){const uri=vscode.Uri.from({scheme:'library-file',authority:root.id||root.root_id,path:'/'});selectedFile=vscode.Uri.joinPath(uri,path.posix.basename(remoteFile));}
  if(navigationView)void navigationView.webview.postMessage({type:'openWorkspace',workspace:{id:root.id||root.root_id,host_id:choice.id,path:root.path,label:root.label||root.path}});
  if(selectedFile)await vscode.commands.executeCommand('vscode.open',selectedFile,{preview:false});
 }

 async function layout(development){
  await vscode.workspace.getConfiguration('library').update('layout',development?'development':'library',vscode.ConfigurationTarget.Global);
  await vscode.workspace.getConfiguration('workbench').update('activityBar.location',require('./icon-bar.cjs').location(vscode),vscode.ConfigurationTarget.Global);
  await vscode.workspace.getConfiguration('workbench').update('statusBar.visible',development,vscode.ConfigurationTarget.Global);
  await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
  await vscode.commands.executeCommand(development?'workbench.view.explorer':'workbench.view.extension.library');
 }
 // fromColumn: the pane of the tab that asked (a link in a chat opens beside that chat, not beside the focused pane).
 async function open(resource,destination,explicitColumn,fromColumn){
  if(resource?.kind==='file')return fileOpens(()=>openResolved(resource,destination,explicitColumn,fromColumn));
  return openResolved(resource,destination,explicitColumn,fromColumn);
 }
 async function openResolved(resource,destination,explicitColumn,fromColumn){
  if(!resource||typeof resource.kind!=='string')throw Error('Invalid resource');
  await preferenceWrites.settled;
  const utility=utilityDestination(resource.kind,destination,explicitColumn,preferences);
  if(utility!==undefined)explicitColumn=await vscode.commands.executeCommand('_library.utilityColumn',utility);
  async function findRemoteRoot(){
   if(resource.file_id&&!resource.root_id)return undefined;
   const {roots=[]}=await api('/api/files/roots?host_id='+encodeURIComponent(resource.host_id));
   return roots.filter(r=>r.host_id===resource.host_id&&(resource.root_id?
    (r.id||r.root_id)===resource.root_id:resource.path===r.path||resource.path.startsWith(r.path.replace(/\/$/,'')+'/')))
    .sort((a,b)=>b.path.length-a.path.length)[0];
  }
  const preferRemoteRoot=resource.kind==='file'&&resource.meta?.workbench_link===true&&!resource.root_id&&!resource.file_id
   &&!['mac','local',undefined].includes(resource.host_id);
  const preferredRoot=preferRemoteRoot?await findRemoteRoot():undefined;
  if(resource.kind==='file'&&resource.meta?.chat_key&&!resource.root_id&&!resource.file_id&&!preferredRoot&&path.isAbsolute(resource.path||'')){
   try{
    const {resource:reference}=await api('/api/files/reference',{chat_key:resource.meta.chat_key,path:resource.path});
    if(preferRemoteRoot&&reference.host_id!==resource.host_id&&
       !(reference.relocated_from_host===resource.host_id&&reference.evidence_path===resource.path))throw Error('The file reference belongs to a different host.');
    resource={...resource,path:reference.host_id==='mac'?reference.path:resource.path,host_id:reference.host_id,file_id:reference.file_id};
   }catch(error){
    const local=['mac','local',undefined].includes(resource.host_id);
    if(!local||!(await fs.stat(resource.path).then(info=>info.isFile(),()=>false)))throw error;
   }
  }
  if(resource.kind==='files'&&resource.root_id===undefined){const location=await require('./file-context.cjs').workspaceFor(vscode,filesTab);if(vscode.workspace.getConfiguration('library').get('files.tabWorkspace')==='all')location.root_id='all';resource={...resource,...location};}
  if(resource.kind==='project-map'){
   if(!resource.project_id||!validProjectMapId(resource.project_id))throw Error('Select a project to open its map.');
   if(resource.meta?.sessionHistory){await projectMaps.open(resource.project_id,resource.title,explicitColumn);return;}
   resource={...resource,kind:'project-threads'};
  }
  const columns=vscode.window.tabGroups.all.map(g=>g.viewColumn),active=vscode.window.tabGroups.activeTabGroup.viewColumn;
  const dest=destination||(resource.kind==='file'?preferences.openDefault:'tab')||'tab';
  const newBrowserWindow=dest==='default-browser-window';
  const external=['default-browser','default-browser-window','browser-tab','system'].includes(dest);
  async function openExternally(uri,href=uri.toString()){
   const fragment=resource.page?'page='+resource.page:resource.anchor?encodeURIComponent(resource.anchor):'';
   if(newBrowserWindow&&fragment&&uri.scheme==='file')href+='#'+fragment;
   if(await require('./external-open.cjs').openExternal(href,dest!=='system',newBrowserWindow))return;
   if(newBrowserWindow)throw Error('Opening a separate default-browser window is supported on macOS');
   await vscode.env.openExternal(uri);
  }
  let column=explicitColumn||targetColumn(columns,active,dest,preferences.maxAutoPanes);
  const beside=!destination&&!explicitColumn&&resource.kind==='file'&&dest==='right';
  async function place(){
   if(!beside&&!explicitColumn&&['right','below'].includes(dest)&&(preferences.maxAutoPanes<=0||columns.length<preferences.maxAutoPanes)){
   await vscode.commands.executeCommand(dest==='below'?'workbench.action.newGroupBelow':'workbench.action.newGroupRight');
   column=vscode.window.tabGroups.activeTabGroup.viewColumn;
  }
  }
  if(resource.kind==='file'){
   if(!['mac','local',undefined].includes(resource.host_id)){
    const root=preferRemoteRoot?preferredRoot:await findRemoteRoot(),root_id=root?.id||root?.root_id;
    let uri,reader=remoteProvider;
    if(root){
     const relative=path.posix.relative(root.path,resource.path);if(relative.startsWith('..')||path.posix.isAbsolute(relative))throw Error('Remote file is outside its workspace');
     uri=vscode.Uri.from({scheme:'library-file',authority:root_id,path:'/'+relative});
    }else{
     if(resource.meta?.workbench_link&&(!resource.file_id&&!(resource.meta?.chat_key||resource.chat_key)||resource.root_id))throw Error('This file is outside the available folders. Add its folder in Files to view it.');
     uri=await referenceProvider.resolve(resource);reader=referenceProvider;
    }
    if(newBrowserWindow){
     const {host_id,path,page,line,anchor,title,file_id,mode}=resource;
     const link={kind:'file',host_id,path,page,line,anchor,title,file_id,mode,root_id,meta:{chat_key:resource.meta?.chat_key}};
     const href=base()+'/workbench#resource='+encodeURIComponent(JSON.stringify(link));
     await openExternally(vscode.Uri.parse(href),href);return;
    }
    if(external){
     const bytes=await reader.readFile(uri);const folder=path.join(context.globalStorageUri.fsPath,'remote-open',randomUUID());await fs.mkdir(folder,{recursive:true});
     const cached=path.join(folder,path.posix.basename(resource.path)||'remote-file');await fs.writeFile(cached,bytes,{flag:'wx'});
     await openExternally(vscode.Uri.file(cached));return;
    }
    if(await revealFileTab(vscode,uri,api))return;
    await place();
    if(beside)column=await besideFileColumn(vscode,uri,fromColumn);
    await vscode.commands.executeCommand('vscode.open',uri,{viewColumn:column,preview:false});return;
   }
   if(typeof resource.path!=='string'||!path.isAbsolute(resource.path)||resource.path.includes('\0'))throw Error('An absolute file path is required');
   const stat=await fs.stat(resource.path);if(!stat.isFile())throw Error('Select a regular file');
   const uri=vscode.Uri.file(resource.path);
   if(external){await openExternally(uri);return;}
   const selection=resource.line?{selection:new vscode.Range(Math.max(0,resource.line-1),0,Math.max(0,resource.line-1),0)}:{};
   if(await revealFileTab(vscode,uri,api,selection))return;
   await place();
   if(beside)column=await besideFileColumn(vscode,uri,fromColumn);
   // Adding the first workspace folder can restart the extension host. Open the
   // requested document first so the editor is present when the window restores.
   await vscode.commands.executeCommand('vscode.open',uri,{viewColumn:column,preview:false,...selection});
   await require('./file-context.cjs').workspaceFor(vscode,filesTab,uri);return;
  }
  await place();
  if(resource.kind==='url'){
   if(dest==='system'&&typeof resource.url==='string'&&/^message:\/\/%3C[\w.+%-]+%40[\w.-]+%3E$/i.test(resource.url)){
    await vscode.env.openExternal(vscode.Uri.parse(resource.url));return;
   }
   const u=new URL(resource.url);if(!['https:','http:'].includes(u.protocol))throw Error('Unsupported link');
   if(external){await openExternally(vscode.Uri.parse(u.href),u.href);}
   else await vscode.commands.executeCommand('simpleBrowser.show',u.href,{viewColumn:column,preserveFocus:false});return;
  }
  if(dest!=='background'&&resource.kind==='chat'&&await officialChats.open(resource,explicitColumn))return;
  if(resource.kind==='chat'&&resource.draftId&&!resource.key&&Object.keys(resource.meta||{}).every(k=>k==='source')&&dest==='tab'&&await vscode.commands.executeCommand('_library.focusUnusedChat',column))return;
  if(utility!==undefined&&await revealExisting(vscode,resource,column))return;
  const key=resourceKey(resource);if(panels.has(key)){const panel=panels.get(key);if(resource.kind==='files'&&resource.meta?.filesPath)void panel.webview.postMessage({type:'filesContext',resource});if(dest!=='background')panel.reveal(destination||explicitColumn?column:undefined);return;}
  // A restored tab saved under this chat may show the linked chat it moved on to; that tab is not this chat's.
  const moved=resource.kind==='chat'&&resource.key&&linkedKey(resource.key,context.workspaceState.get('draft:'+key));
  if(!moved&&await revealExisting(vscode,resource,destination||explicitColumn?column:undefined,dest==='background'))return;
  if(['sessions','files'].includes(resource.kind)&&await focusTab(vscode,t=>/library\.conversation$/.test(t.input?.viewType||'')&&t.label===resource.title))return;
  if(panels.has(key)){const panel=panels.get(key);if(resource.kind==='files'&&resource.meta?.filesPath)void panel.webview.postMessage({type:'filesContext',resource});if(dest!=='background')panel.reveal(destination||explicitColumn?column:undefined);return;}
  const panel=vscode.window.createWebviewPanel('library.conversation',resource.kind==='chat'?tabTitle(resource.title):resource.title||'New chat',dest==='background'?{viewColumn:column,preserveFocus:true}:column,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[vscode.Uri.joinPath(context.extensionUri,'media')]});
  panels.set(key,panel);panel.iconPath=new vscode.ThemeIcon(resource.kind==='chat'?'comment-discussion':resource.kind==='settings'?'settings-gear':resource.kind==='notifications'?'bell':resource.kind==='files'?'folder':'library');
  connect(panel,resource.kind,resource,key);
 }
 // A chat dropped on the editor center shows in the chat tab that pane shows; that tab keeps a draft or a running turn and opens the chat beside it.
 // A chat that is already open (also a restored tab not shown yet) is focused where it is.
 async function openInCurrent(resource,column){
  const existing=resource?.kind==='chat'&&resource.key&&panels.get(resourceKey(resource));
  if(existing){existing.reveal(existing.viewColumn);return;}
  if(resource?.kind==='chat'&&resource.key&&await revealExisting(vscode,resource))return;
  const current=resource?.kind==='chat'&&resource.key&&!officialChats.enabled()&&!panels.has(resourceKey(resource))&&[...panels.entries()].find(([k,p])=>k.startsWith('chat:')&&p.visible&&p.viewColumn===column)?.[1];
  if(!current)return open(resource,'tab',column);
  current.reveal(column);return current.webview.postMessage({type:'dropChat',resource});
 }
 // Saved state left by a model switch can still show the linked chat; give each chat its own before a tab opens it.
 const chatStateName=chatKey=>'draft:'+resourceKey({kind:'chat',key:chatKey});
 function splitChat(chatKey,values){
  const split=splitStorage(chatKey,values,linked=>!panels.has(resourceKey({kind:'chat',key:linked}))&&!hasUserContent(context.workspaceState.get(chatStateName(linked))));
  if(split.linked)void context.workspaceState.update(chatStateName(split.linked.key),split.linked.values);
  if(split.linked||split.values!==context.workspaceState.get(chatStateName(chatKey)))void context.workspaceState.update(chatStateName(chatKey),split.values);
  return split;
 }
 function chatStorage(chatKey){const values=context.workspaceState.get(chatStateName(chatKey));return values?splitChat(chatKey,values).values:{};}
 function connect(view,kind,resource,key){
  const webview=view.webview,disposables=[],streams=new Map();views.add(webview);if(kind==='files')fileViews.add(webview);
  if(['sidebar','projects','recent'].includes(kind))chatNavigationViews.add(webview);
  let storageKey='draft:'+key;
  let build;try{build=require('./build-info.json')}catch{}
  const configuration={id:randomUUID(),kind,resource,preferences,build,doubleClickMs,endpoint:vscode.workspace.getConfiguration('library').get('endpoint'),workspaceChoice:workspaceChoice.get(),initialWorkspace:kind==='sidebar'?context.globalState.get('library.pendingWorkspace'):undefined,storage:kind==='chat'&&resource?.key?chatStorage(resource.key):context.workspaceState.get(storageKey,{})};
  webview.options={enableScripts:true,localResourceRoots:[vscode.Uri.joinPath(context.extensionUri,'media')]};
  const nonce=randomBytes(24).toString('base64');const media=n=>webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri,'media',n)).with({query:'v='+encodeURIComponent(nonce)}).toString();
  webview.html=`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource} data:; img-src ${webview.cspSource} data: blob: https:; connect-src 'none';"><link rel="stylesheet" href="${media('main.css')}"></head><body><div id="root"></div><script nonce="${nonce}">window.__LIBRARY_BOOT__=${JSON.stringify(configuration).replace(/</g,'\\u003c')};</script><script nonce="${nonce}" type="module" src="${media('boot.js')}"></script></body></html>`;
  async function handle(m){
   // A Files tab reads and moves workspace files itself; other tabs and the tree refresh after a move.
   if(m.action==='api'&&kind==='files'&&String(m.path).startsWith('/api/files/')){if(m.body!==undefined)trusted();const value=await filesTab.request(m.path,m.body);if(m.body!==undefined)for(const w of fileViews)if(w!==webview)void w.postMessage({type:'refresh'});return value;}
   if(m.action==='filesRoot'){if(kind!=='files'||typeof m.root_id!=='string'||typeof m.title!=='string')throw Error('Invalid workspace');if(panels.get(key)===view)panels.delete(key);resource={...resource,root_id:m.root_id,title:m.title.slice(0,150)};key=resourceKey(resource);panels.set(key,view);view.title=resource.title;return true;}
   // A model switch continued this tab in a new linked chat. The tab takes that chat's identity, so the source chat opens in its own tab again.
   if(m.action==='chatMoved'){
    if(kind!=='chat'||!resource?.key||!nativeChatKey(m.key))throw Error('Invalid linked chat');
    const nextKey=resourceKey({kind:'chat',key:m.key}),previous=key;if(nextKey===previous)return true;
    // A closed or reused tab no longer owns its key, and another tab or an unsent draft of the linked chat must survive.
    if(panels.get(previous)!==view||panels.has(nextKey)||hasUserContent(context.workspaceState.get('draft:'+nextKey)))return false;
    const saved=context.workspaceState.get(storageKey),savedAt=storageKey;
    panels.delete(previous);resource={...resource,key:m.key};key=nextKey;storageKey='draft:'+key;panels.set(key,view);
    if(saved!==undefined)await context.workspaceState.update(storageKey,named(m.key,saved));
    await context.workspaceState.update(savedAt,undefined);
    await Promise.resolve(vscode.commands.executeCommand('_library.renameTabKey',previous,nextKey)).catch(()=>{});return true;
   }
   if(m.action==='api'){
    bridge.route(m.path,m.body===undefined?'GET':'POST');
    const inboxAction=(m.path==='/api/notices'&&['read','archive'].includes(m.body?.action))||m.path==='/api/seen';
    if(m.body!==undefined&&!inboxAction){
     const route=m.path.split('?')[0];
     trusted(['/api/runs','/api/run/control','/api/run/queue','/api/hosts/probe'].includes(route)||route.startsWith('/api/accounts/'));
    }
    if(m.path==='/api/conversation/folder'){
     if(m.body?.host_id!=='mac')return api(m.path,m.body);
     const found=await vscode.window.showOpenDialog({canSelectFiles:false,canSelectFolders:true,canSelectMany:false,defaultUri:m.body.path?vscode.Uri.file(m.body.path):undefined});return {path:found?.[0]?.fsPath||''};
    }
    if(m.path==='/api/state'&&m.body===undefined)return scopeState(await api(m.path,undefined,{fresh:m.fresh===true}),kind==='chat'?(Array.isArray(m.keys)?m.keys:[resource?.key]):undefined,m.since);
    const value=await api(m.path,m.body,{fresh:m.fresh===true});
    if(m.path==='/api/notices'&&m.body?.action==='settings')await notificationPoller.syncDuration(value.settings?.duration_seconds);
    return value;
   }
   if(m.action==='officialRecovery'){
    trusted();
    if(kind!=='sidebar'||!officialChats.enabled())throw Error('Official recovery is unavailable in this view.');
    return officialChats.recover(m.key);
   }
   if(m.action==='projectChatGroup'&&kind==='chat'&&typeof m.key==='string'){
    const state=await api('/api/state');
    const assignments=state.projects?.assignments||{},id=assignments[m.key];
    if(!id)return {id:null,chats:[]};
    const chats=(state.chats||[]).filter(chat=>assignments[chat.key]===id).map(({key,title,root_key,parent_key,source,host_id,execution_host,node,cwd})=>({key,title,root_key,parent_key,source,host_id,execution_host,node,cwd}));
    return {id,chats};
   }
   if(m.action==='workspaceRoots')return filesTab.request('/api/files/roots');
   if(m.action==='setWorkspaceChoice'&&chatNavigationViews.has(webview))return workspaceChoice.set(m.choice);
   if(m.action==='tabIdentityReady')return vscode.commands.executeCommand('_library.refreshTabGroups');
   if(m.action==='storage'){if(!m.values||typeof m.values!=='object'||JSON.stringify(m.values).length>12000000)throw Error('Draft storage limit exceeded; keep this tab open.');await context.workspaceState.update(storageKey,m.values);return true;}
   if(m.action==='copy'){if(typeof m.text==='string')await vscode.env.clipboard.writeText(m.text);return true;}
   if(m.action==='open'){
    if(m.destination==='background'&&m.resource?.kind==='chat'){
     const column=await vscode.commands.executeCommand('_library.utilityColumn','background');
     return open(m.resource,'background',column);
    }
    const navigateFromUtility=['command-center','settings','accounts','notifications','recent','projects'].includes(kind)&&['chat','project-map'].includes(m.resource?.kind);
    // Leaving a utility modal disposes its webview panel before the command resolves.
    const fromColumn=navigateFromUtility?undefined:view.viewColumn;
    const column=navigateFromUtility?await vscode.commands.executeCommand('_library.utilityColumn','pane'):undefined;
    return open(m.resource,m.destination,column,fromColumn);
   }
   if(m.action==='closeCommandCenter'){
    if(kind!=='command-center'||panels.get(key)!==view||!view.active)return;
    return vscode.commands.executeCommand('workbench.action.closeModalEditor');
   }
   if(m.action==='history')return choosePaneChat(vscode,api,async(next,destination,column)=>{
    // A tab with a draft or a running turn keeps it; the chosen chat opens beside it in this pane.
    const nextKey=resourceKey(next);
    if(m.busy||kind!=='chat'||panels.has(nextKey)||officialChats.enabled())return open(next,destination,column);
    if(await revealExisting(vscode,next,column))return;
    if(panels.get(key)===view)panels.delete(key);release();
    panels.set(nextKey,view);view.title=tabTitle(next.title);connect(view,'chat',next,nextKey);
   },context.globalState);
   // Agent tree "Open in current tab" and its back arrow: this chat tab shows another chat, as history does.
   if(m.action==='replace'){const next=m.resource;if(kind!=='chat'||next?.kind!=='chat'||typeof next.key!=='string'||!next.key)throw Error('Only a chat tab can show another chat');const nextKey=resourceKey(next);
    if(panels.has(nextKey)||officialChats.enabled())return open(next,'tab');if(await revealExisting(vscode,next))return true;
    if(panels.get(key)===view)panels.delete(key);release();panels.set(nextKey,view);view.title=tabTitle(next.title);connect(view,'chat',next,nextKey);return true;}
   if(m.action==='title'){if('title' in view&&typeof m.title==='string')view.title=kind==='chat'?tabTitle(m.title):m.title.slice(0,150);if(kind==='chat'&&'iconPath' in view&&'status' in m)view.iconPath=tabIcon(vscode,m.status);return true;}
   if(m.action==='preferences'){const previous=preferences,next={...preferences,...m.value};require('./interface-scale.cjs').zoomLevel(next.fontSize);try{if(previous.fontSize!==next.fontSize)await require('./interface-scale.cjs').apply(vscode,next.fontSize);if(previous.theme!==next.theme)await require('./themes.cjs').apply(vscode,next.theme);await context.globalState.update('preferences',next);}catch(error){await require('./interface-scale.cjs').apply(vscode,previous.fontSize).catch(()=>{});throw error;}preferences=next;for(const w of views)void w.postMessage({type:'preferences',value:preferences});projectMaps.setTheme(preferences.theme==='system'?(vscode.window.activeColorTheme.kind===vscode.ColorThemeKind.Dark?'dark':'light'):preferences.theme);return true;}
   if(m.action==='githubAccounts'){if(kind!=='accounts'&&kind!=='settings')throw Error('Account actions are only available in Accounts.');if(m.connect)trusted(true);return require('./github-accounts.cjs').list(vscode,Boolean(m.connect));}
   if(m.action==='rename'){trusted();if(typeof m.key!=='string'||!m.key)throw Error('Conversation is unavailable');if(typeof m.title!=='string'||!m.title.trim()||m.title.length>200)throw Error('Enter a title between 1 and 200 characters');const result=await api('/api/chat_state',{action:'rename',key:m.key,title:m.title.trim()});for(const w of views)void w.postMessage({type:'refresh'});return result.title;}
   if(m.action==='sessionDetails'){const session=(await api('/api/live')).sessions?.find(s=>s.id===m.id);if(!session)throw Error('This session is no longer observed');const owner=session.where==='vscode'?'Visual Studio Code':session.where||'its original app';const options=session.where==='vscode'?['Open Visual Studio Code','Refresh Library']:['Refresh Library'];const choice=await vscode.window.showInformationMessage(`${session.name||'This session'} is running in ${owner}. Its conversation is not indexed in Library yet.`,...options);if(choice==='Open Visual Studio Code')await require('node:util').promisify(require('node:child_process').execFile)('/usr/bin/open',['-b','com.microsoft.VSCode']);if(choice==='Refresh Library')for(const w of views)void w.postMessage({type:'refresh'});return;}
   if(m.action==='imageResource')return bridge.imageResource(base(),m.path);
   if(m.action==='models'){trusted();if(m.host_id!=='mac')return api('/api/models/discover',{host_id:m.host_id,provider:m.provider||'claude',account_id:m.account,cwd:m.cwd});return require('./models.cjs').models(await api('/api/accounts'),m.account,m.cwd);}
   if(m.action==='confirm'){if(typeof m.message!=='string'||m.message.length>2000)throw Error('Invalid confirmation');const label=['Stop','Delete','Dissolve'].includes(m.button)?m.button:'Continue';return (await vscode.window.showWarningMessage(m.message,{modal:true},label))===label;}
   if(m.action==='terminal')return vscode.commands.executeCommand('workbench.action.terminal.toggleTerminal');
   if(m.action==='toggleSecondarySidebar')return vscode.commands.executeCommand('library.toggleNotificationsSidebar');
   if(m.action==='toggleSidebar')return vscode.commands.executeCommand('workbench.action.toggleSidebarVisibility');
   if(m.action==='development')return layout(true);
   if(m.action==='config'){if(kind!=='settings')throw Error('Settings are only available in Settings.');return require('./settings-config.cjs').handle(vscode,m);}
   if(m.action==='advancedEditor'){if(kind!=='settings')throw Error('Editor tools are only available in Settings.');return require('./advanced-editor.cjs').run(vscode,m.tool);}
   if(m.action==='workspaceShown'){const current=context.globalState.get('library.pendingWorkspace');if(current?.id===m.id)await context.globalState.update('library.pendingWorkspace',undefined);return true;}
   if(m.action==='endpoint'){const value=await vscode.window.showInputBox({title:'Connect to Library',value:base(),prompt:'HTTP loopback address of your existing Library service',validateInput:v=>{try{bridge.endpoint(v)}catch(e){return e.message}}});if(value)await vscode.workspace.getConfiguration('library').update('endpoint',value,vscode.ConfigurationTarget.Global);return true;}
   if(m.action==='subscribe'){
    if(typeof m.runId!=='string'||typeof m.token!=='string'||streams.size>=12)throw Error('Invalid event subscription');
    streams.get(m.token)?.();streams.set(m.token,bridge.subscribe(base(),m.runId,m.after,entry=>webview.postMessage({type:'event',token:m.token,entry}),()=>{streams.delete(m.token);void webview.postMessage({type:'eventEnd',token:m.token});}));return true;
   }
   if(m.action==='unsubscribe'){streams.get(m.token)?.();streams.delete(m.token);return true;}
   throw Error('Unsupported Library action');
  }
  const dispatch=createDispatcher(handle,preferenceWrites);
  disposables.push(webview.onDidReceiveMessage(m=>{
   if(m?.type!=='rpc'||typeof m.id!=='string')return;
   // Draft persistence and all mutations share FIFO; reads/UI never wait for a slow GET.
   void dispatch(m).then(value=>webview.postMessage({type:'reply',id:m.id,value}),e=>webview.postMessage({type:'reply',id:m.id,error:e.message,details:{status:e.status,data:e.data,code:e.data?.code}})).catch(()=>{});
  }));
  function release(){views.delete(webview);chatNavigationViews.delete(webview);fileViews.delete(webview);for(const stop of streams.values())stop();for(const d of disposables)d.dispose();}
  disposables.push(view.onDidDispose(()=>{if(panels.get(key)===view)panels.delete(key);release();}));
  // A background tab or collapsed sidebar stops polling until it is shown again.
  disposables.push((view.onDidChangeViewState||view.onDidChangeVisibility).call(view,()=>void webview.postMessage({type:'visibility',visible:view.visible})));
 }
 context.subscriptions.push(vscode.window.registerWebviewViewProvider('library.navigation',{resolveWebviewView(view){navigationView=view;view.onDidDispose(()=>{if(navigationView===view)navigationView=null});connect(view,'sidebar',null,'sidebar');}},{webviewOptions:{retainContextWhenHidden:true}}));
 context.subscriptions.push(vscode.window.registerWebviewViewProvider('library.tasksSidebar',{resolveWebviewView(view){connect(view,'tasks',null,'tasks:sidebar');}},{webviewOptions:{retainContextWhenHidden:true}}));
 // The secondary side bar (Cmd+L) lists what waits for her and what failed; same cards as the Notifications pane.
 let notificationsView=null;
 context.subscriptions.push(vscode.window.registerWebviewViewProvider('library.notificationsSidebar',{resolveWebviewView(view){notificationsView=view;view.onDidDispose(()=>{if(notificationsView===view)notificationsView=null});connect(view,'notifications',{kind:'notifications',meta:{view:'sidebar'}},'notifications:sidebar');}},{webviewOptions:{retainContextWhenHidden:true}}));
 // Cmd+L shows Notifications in the secondary side bar even when another view was last open there, and hides the bar when Notifications is showing.
 context.subscriptions.push(vscode.commands.registerCommand('library.toggleNotificationsSidebar',()=>vscode.commands.executeCommand(notificationsView?.visible?'workbench.action.closeAuxiliaryBar':'library.notificationsSidebar.focus')));
 context.subscriptions.push(vscode.window.registerWebviewPanelSerializer('library.conversation',{async deserializeWebviewPanel(panel,state){let resource=state?.resource;if(resource){
  // A tab saved while it showed a linked chat comes back as that chat when the chat is free, otherwise as its own chat.
  if(resource.kind==='chat'&&resource.key&&linkedKey(resource.key,state.storage)){const {linked}=splitChat(resource.key,state.storage);if(linked)resource={...resource,key:linked.key};}
  const key=resourceKey(resource);panels.set(key,panel);connect(panel,resource.kind,resource,key);}else{panel.dispose();}}}));
 require('./tab-cleanup.cjs').register(vscode,context);
 require('./tab-project-groups.cjs').register(vscode,context,api);
 require('./icon-bar.cjs').register(vscode,context);
 context.subscriptions.push(vscode.commands.registerCommand('_library.finishedSessionKeys',async keys=>{
  if(!Array.isArray(keys)||!keys.length)return [];
  const read=path=>api(path,undefined,{fresh:true});
  let state,live,attention;try{[state,live,attention]=await Promise.all([read('/api/state'),read('/api/live'),read('/api/attention')]);}catch{return [];}
  const now=Date.now(),observed=Number(live?.fetched_at)*1000;
  const healthy=Array.isArray(state?.chats)&&Array.isArray(live?.sessions)&&Array.isArray(live?.nodes)&&live.nodes.length>0&&observed>0&&observed<=now+5000&&now-observed<150000&&Array.isArray(attention?.items);
  if(!healthy)return [];
  const {eligible}=require('./finished-sessions.cjs');
  const results=await Promise.all([...new Set(keys)].map(async key=>{try{const chat=state.chats.find(c=>c.key===key);const host=chat?.host_id||chat?.node;if(typeof host!=='string'||!host||host.includes('+')||!live.nodes.some(n=>n.name===(host==='local'?'mac':host)&&n.ok===true))return null;const reply=await read('/api/runs?key='+encodeURIComponent(key));return eligible({kind:'chat',key},{healthy,runs:reply?.runs,attention:attention.items,liveSessions:live.sessions,chats:state.chats,now})?key:null;}catch{return null;}}));
  return results.filter(Boolean);
 }));
 const command=(name,fn)=>context.subscriptions.push(vscode.commands.registerCommand(name,(...args)=>Promise.resolve().then(()=>fn(...args)).catch(showError)));
 command('library.addWorkspace',addWorkspace);
 command('library.openTabInBrowser',async uri=>{
  if(uri?.scheme==='file')return open({kind:'file',host_id:'mac',path:uri.fsPath},'default-browser');
  if(uri?.scheme==='library-reference'){
   const query=new URLSearchParams(uri.query);
   return open({kind:'file',host_id:uri.authority,path:uri.path,file_id:query.get('file_id'),meta:{chat_key:query.get('chat_key')}},'default-browser-window');
  }
  if(uri?.scheme==='library-file'){
   const {roots=[]}=await api('/api/files/roots');
   const root=roots.find(r=>(r.id||r.root_id)===uri.authority);
   if(root)return open({kind:'file',host_id:root.host_id,root_id:uri.authority,path:path.posix.join(root.path,uri.path)},'default-browser-window');
  }
  throw Error('The selected file is unavailable.');
 });
 command('library.newFile',uri=>{trusted();return require('./file-actions.cjs').createItem(vscode,filesTab,'file',uri).then(refreshFiles);});
 command('library.newFolder',uri=>{trusted();return require('./file-actions.cjs').createItem(vscode,filesTab,'directory',uri).then(refreshFiles);});
 command('library.openExplorerFile',(uri,options)=>fileOpens(async()=>{
  if(await revealFileTab(vscode,uri,api,options))return true;
  if(preferences.openDefault==='tab')return false;
  let viewColumn;
  if(preferences.openDefault==='below'){
   const columns=vscode.window.tabGroups.all.map(g=>g.viewColumn);
   if(preferences.maxAutoPanes<=0||columns.length<preferences.maxAutoPanes){
    await vscode.commands.executeCommand('workbench.action.newGroupBelow');
    viewColumn=vscode.window.tabGroups.activeTabGroup.viewColumn;
   }else viewColumn=targetColumn(columns,vscode.window.tabGroups.activeTabGroup.viewColumn,'below',preferences.maxAutoPanes);
  }else viewColumn=await besideFileColumn(vscode,uri);
  await vscode.commands.executeCommand('vscode.open',uri,{...options,viewColumn});
  return true;
 }));
 command('library.openResource',(resource,column,place)=>place==='current'?openInCurrent(resource,column):open(resource,resource?.kind==='file'&&!column?undefined:'tab',column));
 context.subscriptions.push(agentTabs.watchCodexTurns(vscode));
 const openAgentChat=agentTabs.create(vscode,()=>open({kind:'chat',draftId:randomUUID(),title:'New chat'}));
 command('_library.openAgentChat',openAgentChat);
 const officialChats=agentTabs.official(vscode,context,openAgentChat);
 command('library.arrange',async()=>{const choice=await vscode.window.showQuickPick([{label:'Arrange automatically',command:'library.arrangeAutomatically'},{label:'Split right',command:'workbench.action.newGroupRight'},{label:'Split down',command:'workbench.action.newGroupBelow'},{label:'Stack panes vertically',command:'workbench.action.editorLayoutTwoRows'},{label:'Move whole pane left',command:'workbench.action.moveActiveEditorGroupLeft'},{label:'Move whole pane right',command:'workbench.action.moveActiveEditorGroupRight'},{label:'Move whole pane up',command:'workbench.action.moveActiveEditorGroupUp'},{label:'Move whole pane down',command:'workbench.action.moveActiveEditorGroupDown'}],{title:'Arrange panes',ignoreFocusOut:false});if(!choice)return;await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');return vscode.commands.executeCommand(choice.command||'_library.arrangeEditors',choice.preset);});
 command('library.transferFiles',async request=>{trusted();return require('./transfer-files.cjs').transferFiles(vscode,filesTab,request,async()=>{remoteProvider.refresh();refreshFiles();await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');});});
 command('library.removeWorkspace',uri=>{const folder=(vscode.workspace.workspaceFolders||[]).find(f=>f.uri.toString()===uri);if(folder&&!vscode.workspace.updateWorkspaceFolders(folder.index,1))throw Error('Could not close workspace');});
 command('library.search',async()=>{await vscode.commands.executeCommand('library.navigation.focus');for(const w of chatNavigationViews)void w.postMessage({type:'search'});});
 command('library.refresh',require('./history-refresh.cjs').createHistoryRefresh({
  api,
  redraw:()=>{
   reads.invalidate();
   remoteProvider.refresh();
   for(const w of views)void w.postMessage({type:'refresh'});
  },
  progress:message=>vscode.window.setStatusBarMessage(message),
  warn:message=>void vscode.window.showWarningMessage(message),
  complete:()=>vscode.window.setStatusBarMessage('Chat history refreshed', 3000),
 }));
 command('library.splitRight',()=>vscode.commands.executeCommand('workbench.action.newGroupRight'));
 command('library.splitDown',()=>vscode.commands.executeCommand('workbench.action.newGroupBelow'));
 // The pane plus opens immediately. Other launchers can still ask which provider to use.
 const newChatSources=new Map();
 function libraryProvider(column){
  for(const [key,panel] of panels)if(panel.visible&&panel.viewColumn===column)return /^chat:(claude|codex)-/.exec(key)?.[1]||newChatSources.get(key);
 }
 command('library.new',async options=>{
  const column=options?.column||vscode.window.tabGroups.activeTabGroup.viewColumn;
  const group=vscode.window.tabGroups.all.find(group=>group.viewColumn===column);
  const source=options?.immediate
   ? agentTabs.providerOf(group?.activeTab)||libraryProvider(column)||(['codex','claude'].includes(preferences.defaultProvider)?preferences.defaultProvider:'claude')
   : await agentTabs.chooseProvider(vscode,context.globalState,libraryProvider(column));
  if(!source)return;
  const draftId=randomUUID();
  newChatSources.set('chat:'+draftId,source);
  return open({kind:'chat',draftId,title:'New chat',meta:{source}},'tab',column);
 });
 command('library.newNote',async()=>{trusted();return require('./notes.cjs').createNote(vscode,context);});
 command('library.openChat',()=>choosePaneChat(vscode,api,open,context.globalState));
 command('library.show',()=>layout(false));command('library.development',()=>layout(true));
 command('library.openProjectMap',(project,title)=>chooseProjectMap(vscode,api,open,project,title));
 command('library.accounts',()=>open({kind:'accounts',title:'Accounts'}));
 // The bell and toast actions share the user's utility destination.
 command('library.notifications',()=>open({kind:'notifications',title:'Notifications'},'tab'));
 command('library.commandCenter',()=>open({kind:'command-center',title:'Command center'}));
 command('library.settings',()=>open({kind:'settings',title:'Settings'}));command('library.projects',()=>open({kind:'projects',title:'Projects'}));
 command('library.openFiles',async uri=>{const location=uri?await require('./file-context.cjs').workspaceFor(vscode,filesTab,uri):{};return open({kind:'files',title:'Files',...location});});
 if(true){
  if(!context.globalState.get('quietChromeV3')){void (async()=>{const config=vscode.workspace.getConfiguration('workbench');await config.update('statusBar.visible',false,vscode.ConfigurationTarget.Global);await config.update('layoutControl.enabled',false,vscode.ConfigurationTarget.Global);await context.globalState.update('quietChromeV3',true);})().catch(showError);}
  if(!context.globalState.get('unifiedRailV1')){
   void vscode.workspace.getConfiguration('workbench').update('activityBar.location',require('./icon-bar.cjs').location(vscode),vscode.ConfigurationTarget.Global);
   void vscode.workspace.getConfiguration('library').update('layout','library',vscode.ConfigurationTarget.Global);
   void context.globalState.update('unifiedRailV1',true);
  }
  void vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar').catch(()=>{});
  void showInitialChats(vscode,context.workspaceState,()=>{if(!officialChats.enabled())return open({kind:'chat',draftId:randomUUID(),title:'New chat'});}).catch(showError);
 }
 require('./audio.cjs').register(vscode,context);
 if(require('node:fs').existsSync(path.join(__dirname,'documents.cjs')))require('./documents.cjs').register(context);
}
module.exports={activate,deactivate:()=>require('./document-review.cjs').flushEditors()};
