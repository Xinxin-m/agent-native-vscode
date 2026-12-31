'use strict';
const vscode=require('vscode'),fs=require('node:fs/promises'),path=require('node:path'),{randomBytes,randomUUID}=require('node:crypto');
const {visibleRoot,orderTree,attachmentMime,endpoint,request,terminal,replay,pending,prepare,accepted,fileTarget,workbenchFileLink,workbenchChatKey,clusterWorkbenchTarget}=require('./core');
function activate(context){let panel,refreshed=0,queue=Promise.resolve(),selected='',nativeKey='',chat=null,defaults=null,runState=null,drafts=context.globalState.get('drafts',{}),chats=[],catalog=[],disposed=false,polling=false,error='',chatRevision,chatRunStamp='',metadataNotice='',commandList=[],commandKey='',runQueue=null,queueSupported=false,queueError='',tree=null,accounts=[],capabilities={};
 const api=(route,body)=>request(endpoint(vscode.workspace.getConfiguration('library').get('endpoint')),route,body);
 const filePanels=new Map();
 let transcriptCache;
 async function readTranscript(){const base=endpoint(vscode.workspace.getConfiguration('library').get('endpoint')),route='/api/chat?key='+encodeURIComponent(nativeKey),key=base+route,old=transcriptCache?.key===key?transcriptCache:null;let etag;const value=await request(base,route,undefined,{etag:old?.etag,cached:old?.value,onEtag:value=>{etag=value}});transcriptCache={key,value,etag:etag??old?.etag};return value;}
 const draft=()=>drafts[selected]||(drafts[selected]={text:'',attachments:[],pending:null});
 const save=()=>Promise.all([context.globalState.update('drafts',drafts),context.globalState.update('steers',steers)]);
 // Steers awaiting a native receipt. A rejection or the run ending first offers Resend.
 let steers=context.globalState.get('steers',[]),noticeCenter;
 // Same rule as the workbench (pendingMessages.ts): a steer shows until its receipt or the transcript has it, once.
 const norm=t=>String(t||'').replace(/\s+/g,' ').trim(),same=(id,text,x)=>id&&x.requestId?id===x.requestId:norm(text)===norm(x.message);
 const steerStates=()=>{if(!runState)return [];const claimed=new Set(),used=new Set(),turns=chat?.turns||[],done=terminal(runState.run.status),provider=runState.run.provider==='codex'?'Codex':'Claude';return steers.filter(x=>x.runId===runState.run.id).flatMap(x=>{if(x.label)return [x];const recorded=turns.findIndex((t,j)=>!used.has(j)&&t.role==='user'&&norm(t.text)===norm(x.message)&&!(Date.parse(t.ts)<x.at-60000));if(recorded>=0){used.add(recorded);return [];}if(x.sending)return [{requestId:x.requestId,message:x.message,label:'Sending…'}];const after=runState.events.filter(e=>e.seq>x.cursor&&!claimed.has(e.seq)),receipt=after.find(e=>e.event==='steered'&&same(e.data?.request_id,e.data?.message,x));if(receipt){claimed.add(receipt.seq);return [];}const rejected=after.find(e=>e.event==='control_error'&&e.data?.action==='steer');if(rejected){claimed.add(rejected.seq);return [{requestId:x.requestId,message:x.message,label:'Not delivered: '+(rejected.data.message||'rejected'),resend:true}];}if(done)return [{requestId:x.requestId,message:x.message,label:'Not delivered: the turn ended before the agent read it',resend:true}];const late=provider==='Codex'&&Date.now()-x.at>60000;return [{requestId:x.requestId,message:x.message,label:late?'No receipt yet. Resend only if the agent missed it':`Sent · ${provider} reads it when the current tool call finishes`,resend:late}];});};
 const trusted=()=>{if(!vscode.workspace.isTrusted)throw Error('Trust this workspace before executing agent actions.');};
 const publish=()=>panel?.webview.postMessage({type:'state',key:selected,chat,defaults,run:runState,steers:steerStates(),pending:pending(runState),draft:selected?draft():null,chats,catalog,accounts,capabilities,commands:commandList,queue:runQueue,queueSupported,tree,refreshed,error:error||queueError,metadataNotice,notice_center:noticeCenter,trusted:vscode.workspace.isTrusted});
 const enqueue=fn=>{queue=queue.then(fn).catch(e=>{error=e.message;if(e.data?.active_run_id)error+=' Another client has an active run; your draft is retained.';if(/native|owner|writer|locked/i.test(e.message))error+=' Release this thread in its original provider panel before continuing in Library. No session was stopped.';publish();});return queue;};
 async function loadCommands(){const snapshot=defaults;if(!snapshot)return;const key=[snapshot.provider,snapshot.host_id,snapshot.cwd].join('|');if(key===commandKey)return;commandKey=key;let items=[{name:'compact',insert:'/compact',description:'Free context in this native conversation',operation:'compact'}];try{const value=await api('/api/commands?provider='+encodeURIComponent(snapshot.provider)+'&host_id='+encodeURIComponent(snapshot.host_id||'mac')+'&cwd='+encodeURIComponent(snapshot.cwd||''));items=value.commands||items;}catch{commandKey='';}if(defaults===snapshot){commandList=items;publish();}}
 async function loadQueue(){try{const value=await api('/api/run/queue?key='+encodeURIComponent(selected));if(!value.queue)throw Error('Queue response is missing its state. Your draft is retained.');runQueue=value.queue;queueSupported=true;queueError='';}catch(e){if(e.status!==404){queueError='Queue unavailable: '+e.message;return;}runQueue=null;queueSupported=false;queueError='';}}
 let treeRead;
 async function refreshTree(force=false){
  const key=nativeKey||selected;
  if(!panel?.visible||!key||(!force&&treeRead?.key===key&&Date.now()-treeRead.at<12000))return;
  const request={key,at:Date.now()};treeRead=request;
  try{
   const value=await api('/api/session_tree?key='+encodeURIComponent(key));
   if(treeRead===request&&key===(nativeKey||selected)){tree=orderTree(value);publish();}
  }catch{if(treeRead===request&&key===(nativeKey||selected)&&tree){tree=null;publish();}}
 }
 async function refresh(loadMetadata=true){
  try{const result=await api('/api/accounts');noticeCenter=result.notice_center;accounts=[...(result.accounts||[]),...(result.pending_accounts||[])];}catch{}
  if(!selected){publish();return;}
  try{capabilities=(await api('/api/capabilities')).providers||{};}catch{capabilities={};}
  const latest=await api('/api/conversation/run?key='+encodeURIComponent(selected));
  if(latest.run){
   const after=runState?.run.id===latest.run.id?runState.cursor:0;
   const value=await api('/api/run?id='+encodeURIComponent(latest.run.id)+'&after='+after);
   runState={...replay(runState,value.run,value.events),truncatedBefore:after===0?value.events_truncated_before??null:runState?.truncatedBefore};
   if(draft().pending?.request_id&&draft().pending.request_id===value.run.request_id){accepted(draft());await save();}
  }else runState=null;
  const actualKey=runState?.run.key||selected;
  if(actualKey!==nativeKey){nativeKey=actualKey;defaults=null;chat=null;chatRevision=undefined;}
  if(!defaults&&runState){const r=runState.run;defaults={provider:r.provider,host_id:r.host_id||r.execution_host,account:r.account_id||r.account,model:r.model||'',effort:r.effort||'',cwd:r.cwd,provisional:true};}

  if(panel?.visible)void refreshTree();
  await loadQueue();
  void loadCommands();
  publish(); // Live events/decisions never depend on indexing or defaults availability.
  if(!loadMetadata)return;
  metadataNotice='';
  if(!defaults||defaults.provisional){
   try{const value=await api('/api/conversation/defaults?key='+encodeURIComponent(nativeKey));defaults={...value.defaults,...(value.notice?{notice:value.notice}:{})};}
   catch(e){metadataNotice='Native settings are awaiting indexing: '+e.message;}
  }
  if(defaults?.notice)metadataNotice=defaults.notice;
  try{
   const revision=(await api('/api/revision')).revision,stamp=JSON.stringify([runState?.run.id,runState?.run.status]);
   if(!chat||revision!==chatRevision||stamp!==chatRunStamp){chat=await readTranscript();chatRevision=revision;chatRunStamp=stamp;}
  }catch(e){metadataNotice=[metadataNotice,'Saved transcript unavailable: '+e.message].filter(Boolean).join(' ');}
  void loadCommands();
  publish();
 }
 async function select(key){if(typeof key!=='string'||!key||key.length>512)throw Error('Invalid conversation key');selected=key;nativeKey=key;chat=null;defaults=null;runState=null;chatRevision=undefined;chatRunStamp='';metadataNotice='';error='';tree=null;treeRead=null;runQueue=null;queueSupported=false;queueError='';commandKey='';commandList=[];await context.globalState.update('selected',key);publish();await refresh();if(chats.find(c=>c.key===key)?.unseen&&panel?.visible&&vscode.window.state?.focused)api('/api/seen',{key,visible:true,focused:true}).catch(()=>{});}
 async function list(){const data=await api('/api/state');const assignments=data.projects?.assignments||{};catalog=['claude','codex'].flatMap(p=>data.compose_options?.[p]?.models||[]);chats=(data.chats||[]).filter(visibleRoot).map(c=>({key:c.key,title:c.title||'New chat',source:c.source,sidebar_model_label:c.sidebar_model_label,failure:c.failure,ts_last:c.ts_last,unseen:c.unseen,live_status:c.live_status,failed:c.failed,id:c.id,project:assignments[c.key]||'',flagged:c.flagged})).sort((a,b)=>Number(!!b.flagged)-Number(!!a.flagged)||String(b.ts_last).localeCompare(String(a.ts_last)));publish();}
 async function message(m){if(!m||typeof m.type!=='string')return;
 if(m.type==='projectSuggestionsRequest'){
  try{
   let body;
   if(m.action!==undefined){trusted();if(!['accept','reject','rescan'].includes(m.action))throw Error('Unsupported project review action');
    if(m.action!=='rescan'){if(typeof m.suggestionKey!=='string'||!m.suggestionKey||typeof m.to!=='string'||!m.to)throw Error('Project suggestion identity is missing');body={action:m.action,key:m.suggestionKey,to:m.to};}
   }
   const value=await api(m.action==='rescan'?'/api/rescan':'/api/project_suggestions',m.action==='rescan'?{}:body);
   await panel?.webview.postMessage({type:'projectSuggestionsResponse',requestId:m.requestId,value});
   if(m.action==='accept')await list().catch(()=>{});
  }catch(e){await panel?.webview.postMessage({type:'projectSuggestionsResponse',requestId:m.requestId,error:e.message});}return;
 }
 if(m.type==='referenceCopy'){try{if(typeof m.body?.text!=='string')throw Error('Reference text is missing');await vscode.env.clipboard.writeText(m.body.text);await panel?.webview.postMessage({type:'recoveryResponse',requestId:m.requestId,value:{ok:true}})}catch(e){await panel?.webview.postMessage({type:'recoveryResponse',requestId:m.requestId,error:e.message})}return;}
 if(m.type==='referenceRequest'){try{if(m.key!==selected)throw Error('The selected conversation changed.');const value=await api('/api/session/reference?key='+encodeURIComponent(nativeKey||selected));await panel?.webview.postMessage({type:'recoveryResponse',requestId:m.requestId,value})}catch(e){await panel?.webview.postMessage({type:'recoveryResponse',requestId:m.requestId,error:e.message})}return;}
 if(m.type==='recoveryRequest'){
  try{const route=String(m.route).split('?')[0],inbox=['/api/notices','/api/notifications','/api/notifications/act'].includes(route);if(route==='/api/notifications/act'&&!['seen','archive'].includes(m.body?.action))trusted();if(!inbox){trusted();if(m.key!==selected)throw Error('The selected conversation changed. Your draft is retained.');}
   const allowed=['/api/accounts','/api/notices','/api/notifications','/api/notifications/act','/api/accounts/logout','/api/run/recover','/api/accounts/login','/api/accounts/login/code','/api/accounts/verify','/api/accounts/add','/api/accounts/default'];
   if(!allowed.includes(route)||(!['/api/accounts','/api/notices','/api/notifications'].includes(route)&&(!m.body||typeof m.body!=='object')))throw Error('Unsupported recovery action');
   if(route==='/api/run/recover'&&m.body.id&&m.body.id!==runState?.run.id)throw Error('The failed run changed. Refresh before recovering.');
   const value=await api(m.route,m.body);
   if(value.run){runState=replay(null,value.run,value.events||[]);nativeKey=value.run.key||nativeKey;defaults={...defaults,provider:value.run.provider,account:value.run.account_id};}
   if(value.accounts)accounts=[...value.accounts,...(value.pending_accounts||[])];
   await panel?.webview.postMessage({type:'recoveryResponse',requestId:m.requestId,value});if(!inbox)publish();
  }catch(e){await panel?.webview.postMessage({type:'recoveryResponse',requestId:m.requestId,error:e.message,status:e.status,code:e.data?.code});}return;
 }
if(m.type==='flag'){await api('/api/chat_state',{keys:[m.key],action:m.flagged?'flag':'unflag'});await list();return;}if(m.type==='projectMap'){await projectMaps.open();return;}if(m.type==='ready'){await list();if(selected)await select(selected);else await refresh();return;}if(m.type==='select'){await select(m.key);return;}if(m.type==='refresh'){error='';commandKey='';try{await list();await refresh();}finally{refreshed=m.id||0;publish();}return;}if(m.type==='copy'){if(typeof m.text==='string')await vscode.env.clipboard.writeText(m.text);return;}if(m.key!==selected||!selected)return;
 if(m.type==='earlierActivity'){const id=runState?.run.id,before=runState?.truncatedBefore;if(!id||m.runId!==id||!before)return;const value=await api('/api/run?id='+encodeURIComponent(id)+'&before='+before);if(runState?.run.id===id){runState={...replay(runState,value.run,value.events),truncatedBefore:value.events_truncated_before??null};publish();}return;}
 if(m.type==='subagents'){await refreshTree(true);return;}
 if(m.type==='draft'){if(typeof m.text!=='string'||m.text.length>2000000)return;draft().text=m.text;await save();return;}
 if(m.type==='clusterAccounts'){
  const host=defaults?.host_id;
  if(m.key!==selected||!host||['mac','local'].includes(host))return;
  const url='/workbench#resource='+encodeURIComponent(JSON.stringify({kind:'chat',draftId:'manage-host-'+host,host_id:host,title:'Cluster accounts',meta:{source:defaults.provider}}));
  await vscode.env.openExternal(vscode.Uri.parse(endpoint(vscode.workspace.getConfiguration('library').get('endpoint'))+url));
  return;
 }
 if(m.type==='reviewWriterHandoff'){
  const failed=runState?.run,key=failed?.conversation_key||failed?.key;
  if(failed?.status!=='failed'||!failed.codex_resume_locked||failed.operation!=='message'||!key)return;
  const base=endpoint(vscode.workspace.getConfiguration('library').get('endpoint'));
  const url=base+'/workbench#resource='+encodeURIComponent(JSON.stringify({kind:'chat',key}));
  await vscode.commands.executeCommand('simpleBrowser.show',url,{viewColumn:vscode.ViewColumn.Beside});
  return;
 }
 if(m.type==='openFile'){
  const base=endpoint(vscode.workspace.getConfiguration('library').get('endpoint'));
  const linkedChat=workbenchChatKey(m.href,base);
  if(linkedChat){await select(linkedChat);return;}
  const linked=workbenchFileLink(m.href,base);
  if(!linked&&typeof m.href==='string'&&/^https?:\/\//i.test(m.href)){await vscode.env.openExternal(vscode.Uri.parse(m.href));return;}
  const cwd=defaults?.cwd||chat?.cwd,target=linked?(['mac','local'].includes(linked.host_id)?linked:null):fileTarget(m.href,cwd,defaults?.host_id||chat?.execution_host||'mac');
  const stat=target?await fs.stat(target.path).catch(()=>null):null;
  const remote=stat?null:(linked||clusterWorkbenchTarget(m.href,cwd,nativeKey||selected));
  const groups=vscode.window.tabGroups,active=groups?.activeTabGroup?.viewColumn;
  const columns=(groups?.all||[]).map(g=>g.viewColumn).sort((a,b)=>a-b);
  const viewColumn=columns.find(c=>c>active)||columns.filter(c=>c<active).at(-1)||vscode.ViewColumn.Beside;
  const shown=stat?.isFile()&&groups?.all.flatMap(group=>group.tabs.map(tab=>({tab,group}))).find(({tab})=>tab.input?.uri?.scheme==='file'&&tab.input.uri.fsPath===target.path);
  if(shown&&!m.livePreview){
   await vscode.commands.executeCommand('vscode.openWith',shown.tab.input.uri,shown.tab.input.viewType||'default',{viewColumn:shown.group.viewColumn,preserveFocus:false,...(target.line>1?{selection:new vscode.Range(target.line-1,0,target.line-1,0)}:{})});
   return;
  }
  if(/\.(?:html?|markdown|md)$/i.test(remote?.path||target?.path||'')){
   let resource;
   if(linked){
    if(linked.file_id)resource=(await api('/api/files/stat?'+new URLSearchParams({file_id:linked.file_id}))).resource;
    else {
     const {roots=[]}=await api('/api/files/roots');
     const root=roots.filter(r=>r.host_id===linked.host_id&&(!linked.root_id||(r.id||r.root_id)===linked.root_id)&&linked.path.startsWith(r.path.replace(/\/$/,'')+'/')).sort((a,b)=>b.path.length-a.path.length)[0];
     if(root){const scope={root_id:root.id||root.root_id,path:path.relative(root.path,linked.path)};resource=(await api('/api/files/stat?'+new URLSearchParams(scope))).resource;}
    }
   }
   if(!resource)resource=await api('/api/files/reference',{chat_key:nativeKey||selected,path:remote?.path||target.path}).then(value=>value.resource,()=>null);
   if(linked&&resource&&(resource.host_id!==linked.host_id||resource.path!==linked.path&&resource.evidence_path!==linked.path))throw Error('The link does not match the resolved file.');
   if(!stat?.isFile()&&!resource)throw Error('Library could not resolve this document.');
   async function bytes(route){
    const response=await fetch(base+route);
    if(!response.ok)throw Error('Library could not read the preview file.');
    if(Number(response.headers.get('content-length'))>64*1024*1024)throw Error('This preview exceeds 64 MB.');
    return Buffer.from(await response.arrayBuffer());
   }
   const file=resource?.path||target.path;
   if(!m.livePreview&&stat?.isFile()&&vscode.workspace.isTrusted&&(resource?.document_editable??true)){
    const document=await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const scriptedReport=/\.html?$/i.test(file)&&/<script[\s>]|\son(?:click|load)\s*=/i.test(document.getText());
    if(!scriptedReport){await vscode.window.showTextDocument(document,{viewColumn,preview:false});return;}
   }
   let scope=resource?.root_id?{root_id:resource.root_id,path:resource.relative_path}:resource?.file_id?{file_id:resource.file_id}:null;
   if(!scope?.root_id&&stat?.isFile()){
    const roots=await api('/api/files/roots').then(result=>result.roots||[],()=>[]);
    const root=roots.filter(r=>(r.host_id||'mac')==='mac'&&file.startsWith(r.path.replace(/\/$/,'')+'/')).sort((a,b)=>b.path.length-a.path.length)[0];
    if(root)scope={root_id:root.root_id||root.id,path:path.relative(root.path,file)};
   }
   const id=JSON.stringify([resource?.host_id||'mac',file]),openPanel=filePanels.get(id);
   if(openPanel){openPanel.reveal(openPanel.viewColumn);return;}
   const name=path.basename(file);
   const viewer=vscode.window.createWebviewPanel('library.htmlPreview',name,viewColumn,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[]});
   filePanels.set(id,viewer);viewer.onDidDispose(()=>filePanels.delete(id));
   const {liveDocument,localVersions}=require('./live-document.cjs');
   try{await liveDocument({vscode,viewer,name,scope,file,api,bytes,local:scope?null:localVersions(context.globalStorageUri.fsPath,file),writableWorkspace:trusted,hostId:resource?.host_id||'mac'});}
   catch(error){viewer.dispose();throw error;}
   return;
  }
  if(remote){
   const base=endpoint(vscode.workspace.getConfiguration('library').get('endpoint'));
   await vscode.commands.executeCommand('simpleBrowser.show',base+'/workbench#resource='+encodeURIComponent(JSON.stringify(remote)),{viewColumn});
   return;
  }
  if(!target)throw Error('Only local file links can open in this editor.');
  if(!stat?.isFile())throw Error('This link is not a regular file');
  const exact=await api('/api/files/reference',{chat_key:nativeKey||selected,path:target.path}).catch(()=>null);
  const resolved=exact?.resource?.host_id==='mac'?exact.resource.path:target.path;
  const doc=await vscode.workspace.openTextDocument(vscode.Uri.file(resolved));const line=Math.min(target.line-1,doc.lineCount-1);
  await vscode.window.showTextDocument(doc,{viewColumn,selection:new vscode.Range(line,0,line,0),preview:true});
  return;
 }
 trusted();error='';if(m.type==='queueAction'){if(!['steer','edit','cancel'].includes(m.action))throw Error('Unsupported queue action');const item=runQueue?.items?.find(x=>x.id===m.itemId);if(!item)throw Error('This queued message is no longer available');const body={action:m.action,key:selected,item_id:item.id,version:m.version};if(m.action==='edit'){if(typeof m.text!=='string')throw Error('Message is required');body.message=m.text;}runQueue=(await api('/api/run/queue',body)).queue;await refresh(false);publish();return;}if(m.type==='attach'){if(!['mac','local'].includes(defaults?.host_id))throw Error('Remote attachment staging is unavailable.');const files=await vscode.window.showOpenDialog({canSelectMany:true,canSelectFiles:true,canSelectFolders:false});for(const file of files||[]){if(file.scheme!=='file')throw Error('Select a local file');const stat=await fs.stat(file.fsPath);if(!stat.isFile()||stat.size>20*1024*1024)throw Error('Attachments must be regular files of at most 20 MB');const data=await fs.readFile(file.fsPath);const result=await api('/api/attachments',{name:path.basename(file.fsPath),mime:attachmentMime(data),data_base64:data.toString('base64')});draft().attachments.push(result.attachment);await save();}publish();return;}
 if(m.type==='removeAttachment'){draft().attachments=draft().attachments.filter(a=>a.id!==m.id);await save();publish();return;}
 if(m.type==='send'){if(!defaults)throw Error('Conversation defaults have not loaded');if(chat?.is_child&&chat.native_resumable===false)throw Error('Open this child in browser Library to create an explicit linked handoff.');const retryId=draft().pending?.request_id;await refresh();if(queueError&&!m.steer&&!m.resend&&!draft().queuedRequest)throw Error(queueError);if(retryId&&!draft().pending){publish();return;}const retry=m.resend?steers.find(x=>m.resendId?x.requestId===m.resendId:x.message===m.resend):null;if(m.resend&&!retry)throw Error('Original steering message is no longer available; your draft is retained.');const text=retry?retry.message:draft().text.trim();
 const goal=/^\/goal(?:\s|$)/i.test(text),remote=/^\/(?:remote-control|remote\s+control|rc)$/i.test(text),caps=capabilities[defaults.provider]||{},live=runState&&!terminal(runState.run.status),remoteRun=live&&runState.run.operation==='remote_control';
 const currentDraft=draft(),remotePending=currentDraft.remotePending;
 if(remotePending&&(remotePending.text!==text||!remoteRun||remotePending.runId!==runState.run.id)){
  const next={...currentDraft,remoteUnconfirmed:[...(currentDraft.remoteUnconfirmed||[]),remotePending]};delete next.remotePending;
  await context.globalState.update('drafts',{...drafts,[selected]:next});drafts[selected]=next;throw Error('A previous remote message has unconfirmed delivery. Review it before sending again.');
 }
 if(!remote&&(currentDraft.remoteUnconfirmed||[]).some(item=>!item.reviewed))throw Error('Review the unconfirmed remote message before sending.');
 if(goal&&(!/^\/goal\s+\S/i.test(text)||defaults.provider!=='codex'||!caps.goal))throw Error('Native goal is unavailable or its objective is missing. Your draft is retained.');
 if(remote&&(defaults.provider!=='claude'||!caps.remote_control))throw Error('Claude Remote Control is unavailable. Your draft is retained.');
 if((goal||remote)&&draft().attachments.length)throw Error('Remove attachments before using this command.');
 const slash=text.match(/^\/([\w.:-]+)(?:\s|$)/);if(slash&&!goal&&!remote&&slash[1]!=='compact'&&!commandList.some(c=>c.name===slash[1]&&c.kind==='skill'))throw Error('This command is unavailable in Library. Your draft is retained.');
 if(remote&&remoteRun){await api('/api/run/control',{id:runState.run.id,action:'remote_control',enabled:false});if(draft().text.trim()===text)draft().text='';await save();await refresh(false);return;}
 if(remoteRun&&runState.run.status==='remote_idle'&&!goal&&!remote){const d=draft();if(d.attachments.length)throw Error('Remove attachments before sending to Remote Control.');if(d.remotePending&&d.remotePending.runId!==runState.run.id){const next={...d,remoteUnconfirmed:[...(d.remoteUnconfirmed||[]),d.remotePending]};delete next.remotePending;await context.globalState.update('drafts',{...drafts,[selected]:next});drafts[selected]=next;throw Error('A previous remote message has unconfirmed delivery. Review it before sending again.');}if(!d.remotePending){d.remotePending={id:randomUUID(),runId:runState.run.id,text};await save();}const pending=d.remotePending;if(pending.runId!==runState.run.id||pending.text!==text)throw Error('A previous remote message is unconfirmed; restore it before retrying.');await save();await api('/api/run/control',{id:pending.runId,action:'message',message:pending.text,request_id:pending.id});const current=draft();if(current.remotePending?.runId===pending.runId&&current.remotePending?.id===pending.id){const next={...current};if(next.text.trim()===pending.text)next.text='';delete next.remotePending;await context.globalState.update('drafts',{...drafts,[selected]:next});drafts[selected]=next;}await refresh(false);publish();return;}
 if(remoteRun)throw Error('Wait for Remote Control to become idle before sending.');
 if(live&&(goal||remote))throw Error('Wait for the running agent before using this command.');
 // Queue on a capable server; explicit Steer and older servers deliver immediately.
 if(draft().queuedRequest||(runState&&!terminal(runState.run.status)&&queueSupported&&!m.steer&&!m.resend&&(text||draft().attachments.length))){
  const d=draft();
  if(!d.queuedRequest){const attachments=d.attachments.map(a=>a.id);d.queuedRequest={id:randomUUID(),key:selected,message:text,attachments,signature:JSON.stringify([text,attachments])};await save();}
  const pending=d.queuedRequest;
  // Preserve older persisted requests and retry the original payload even after the run ends.
  const original=JSON.parse(pending.signature),message=pending.message??original[0],attachments=pending.attachments||original[1];
  const value=await api('/api/run/queue',{action:'enqueue',key:pending.key||selected,message,attachments,request_id:pending.id});
  if(!value.queue)throw Error('Queue confirmation is missing. Retry retains the original request.');runQueue=value.queue;
  if(d.text.trim()===message)d.text='';d.attachments=d.attachments.filter(a=>!attachments.includes(a.id));delete d.queuedRequest;await save();publish();return;
 }

 if(runState&&!terminal(runState.run.status)&&text){const item={runId:runState.run.id,cursor:runState.cursor,message:text,at:Date.now(),requestId:randomUUID(),sending:true,attachments:retry?[...(retry.attachments||[])]:draft().attachments.map(a=>a.id)};steers.push(item);await save();publish();try{await api('/api/run/control',{id:item.runId,action:'steer',message:text,request_id:item.requestId,attachments:item.attachments});item.sending=false;if(retry)steers=steers.filter(x=>x!==retry);else{if(draft().text.trim()===text)draft().text='';draft().attachments=draft().attachments.filter(a=>!item.attachments.includes(a.id));}await save();await refresh(false);publish();return;}catch(e){steers=steers.filter(x=>x!==item);await save();if(!/not active|closing/i.test(e.message)){publish();throw e;}const queued={runId:item.runId,message:text,label:'Queued · sends when this turn ends'};steers.push(queued);publish();try{for(let i=0;i<30&&runState&&!terminal(runState.run.status);i++){await new Promise(r=>setTimeout(r,1000));await refresh(false);}}finally{steers=steers.filter(x=>x!==queued);}}}
 if(retry){if(defaults.provisional)throw Error('Native conversation settings are still awaiting indexing.');const snapshot={text:retry.message,attachments:(retry.attachments||[]).map(id=>({id})),pending:retry.pending||null};const payload=prepare(snapshot,nativeKey,defaults,runState?.run.conversation_key||selected);retry.pending=payload;await save();const value=await api('/api/runs',payload);if(!value.run?.id)throw Error('No run returned; retry retains the original request');runState=replay(null,value.run,value.events);steers=steers.filter(x=>x!==retry);await save();publish();return;}if(!defaults||defaults.provisional)throw Error('Native conversation settings are still awaiting indexing. Your draft is retained; refresh before sending.');if(!draft().pending&&!draft().text.trim()&&!draft().attachments.length)return;if(draft().pending&&draft().pending.key!==nativeKey)throw Error('The conversation moved to a different native session while this send was unconfirmed. Its original request and your draft are preserved. Reconcile that request in browser Library before retrying; it has not been retargeted.');const payload=prepare(draft(),nativeKey,defaults,runState?.run.conversation_key||selected);await save();try{const value=await api('/api/runs',payload);if(!value.run?.id)throw Error('No run returned; retry uses the same request ID');runState=replay(null,value.run,value.events);accepted(draft());await save();}catch(e){await refresh().catch(()=>{});throw e;}publish();return;}
 if(m.type==='remoteRecover'){
  const d=draft(),items=d.remoteUnconfirmed||[],index=items.findLastIndex(item=>!item.reviewed),item=items[index];if(!item)return;
  const next={...d,remoteUnconfirmed:items.map((value,i)=>i===index?{...value,reviewed:true}:value)};if(next.text.trim()!==item.text.trim())next.text=next.text.trim()?next.text.replace(/\s+$/,'')+'\n\n'+item.text:item.text;
  await context.globalState.update('drafts',{...drafts,[selected]:next});drafts[selected]=next;publish();return;
 }
 if(m.type==='remoteToggle'){
  if(defaults?.provider!=='claude'||!capabilities.claude?.remote_control)throw Error('Claude Remote Control is unavailable.');
  await refresh(false);const live=runState&&!terminal(runState.run.status);
  if(live){if(runState.run.operation!=='remote_control')throw Error('Wait for the running agent.');await api('/api/run/control',{id:runState.run.id,action:'remote_control',enabled:false});await refresh(false);return;}
  const d=draft();if(!d.remoteStart)d.remoteStart={request_id:randomUUID(),key:nativeKey,conversation_key:selected,provider:'claude',host_id:defaults.host_id,account:defaults.account,model:defaults.model,effort:defaults.effort,operation:'remote_control',message:'/remote-control',attachments:[]};
  if(d.remoteStart.key!==nativeKey)throw Error('The native session changed; the previous request is retained.');await save();const value=await api('/api/runs',d.remoteStart);if(!value.run?.id)throw Error('No run returned; retry retains the same request.');runState=replay(null,value.run,value.events||[]);delete d.remoteStart;await save();publish();return;
 }
 if(m.type==='control'){await refresh(false);if(!runState)throw Error('No current run');if(m.runId!==runState.run.id)throw Error('The active run changed. Review it before using its controls.');const body={id:runState.run.id,action:m.action};if(m.action==='answer'){const event=pending(runState).find(e=>String(e.data.request_id||e.data.id)===m.request_id);if(!event){publish();return;}body.request_id=m.request_id;if(event.event==='approval'){if(!['accept','decline'].includes(m.decision))throw Error('Invalid approval decision');body.decision=m.decision;}else{if(!m.answers||typeof m.answers!=='object'||Object.values(m.answers).some(v=>typeof v!=='string'))throw Error('Invalid answers');body.answers=m.answers;}}else if(m.action!=='interrupt')throw Error('Unsupported control');await api('/api/run/control',body);await refresh(false);}}
 function open(key){if(panel){panel.reveal();if(key)enqueue(()=>select(key));return;}disposed=false;selected=key||context.globalState.get('selected','');panel=vscode.window.createWebviewPanel('libraryChat','Library',vscode.ViewColumn.Active,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[vscode.Uri.joinPath(context.extensionUri,'media')]});const nonce=randomBytes(24).toString('base64');const uri=name=>panel.webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri,'media',name));panel.webview.html=`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${panel.webview.cspSource}; script-src 'nonce-${nonce}'; img-src 'none'; connect-src 'none';"><link rel="stylesheet" href="${uri('panel.css')}"><link rel="stylesheet" href="${uri('notification-center.css')}"></head><body><header><input id="search" aria-label="Search conversations" placeholder="Search conversations"><button id="accountsToggle">Accounts</button><button id="projectMap" title="Open a project map">Projects</button><button id="projectSuggestionsToggle" aria-expanded="false">Project suggestions</button><button id="refresh" title="Refresh conversations">Refresh</button></header><select id="chats" aria-label="Conversation"></select><div class="conversation-header"><strong id="chatTitle"></strong><span id="headerStatus" role="status"></span><button id="subagents" aria-expanded="false">Subagent tree</button><button id="flag" class="flag-button" hidden aria-pressed="false"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.33 2q2 0 3.87-.96a1 1 0 0 1 1.3.96v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.53"/></svg></button></div><section id="subagentTree" hidden></section><section id="accountsPanel" hidden></section><section id="projectSuggestions" aria-label="Project suggestions" hidden></section><div id="binding"></div><section id="accountWarning"></section><div id="error" role="alert"></div><main id="history"></main><section id="authRecovery"></section><section id="decisions"></section><section id="composer"><div id="attachments"></div><textarea id="draft" aria-label="Message" placeholder="Message this conversation" rows="4"></textarea><div class="bar"><button id="attach">Attach file</button><button id="recover" hidden>Append failed message</button><button id="copyFailed" hidden>Copy failed message</button><button id="stop">Stop run</button><button id="resend" hidden>Resend</button><button id="steer" hidden>Steer</button><button id="send">Send</button><span id="status" role="status"></span></div><small id="resumeCost" hidden></small><small>Library shares one broker with your browser. Closing this panel leaves its run active.</small></section><script nonce="${nonce}" src="${uri('markdown-it.min.js')}"></script><script nonce="${nonce}" src="${uri('purify.min.js')}"></script><script nonce="${nonce}" src="${uri('state.js')}"></script><script nonce="${nonce}" src="${uri('run-phase.js')}"></script><script nonce="${nonce}" src="${uri('session-reference-menu.js')}"></script><script nonce="${nonce}" src="${uri('composer-markdown.js')}"></script><script nonce="${nonce}" src="${uri('auth-recovery.js')}"></script><script nonce="${nonce}" src="${uri('resume-cost.js')}"></script><script nonce="${nonce}" src="${uri('notification-center.js')}"></script><script nonce="${nonce}" src="${uri('panel.js')}"></script></body></html>`;
 panel.webview.onDidReceiveMessage(m=>enqueue(()=>message(m)),null,context.subscriptions);const timer=setInterval(()=>{if(disposed||polling||!selected)return;polling=true;enqueue(refresh).finally(()=>{polling=false;});},1700);panel.onDidDispose(()=>{disposed=true;clearInterval(timer);panel=undefined;});}
 for(const [field,label]of [['reference','Copy reference for an agent'],['session_id','Copy session ID'],['transcript_path','Copy transcript path'],['resume_command','Copy resume command']])context.subscriptions.push(vscode.commands.registerCommand('library.copy.'+field,async()=>{if(!selected)return;try{const value=await api('/api/session/reference?key='+encodeURIComponent(nativeKey||selected));if(typeof value[field]!=='string'||!value[field])throw Error('Session reference is unavailable');await vscode.env.clipboard.writeText(value[field]);void vscode.window.showInformationMessage('Copied')}catch(e){void vscode.window.showErrorMessage(e.message)}}));
 const projectMaps=require('./project-map.cjs').create({vscode,context,openSession:key=>open(key),theme:()=>vscode.window.activeColorTheme?.kind===1?'light':'dark'});
 context.subscriptions.push(vscode.commands.registerCommand('library.newNote',async()=>{trusted();return require('./notes.cjs').createNote(vscode,context,false);}));
 context.subscriptions.push(vscode.commands.registerCommand('library.livePreview',uri=>{
  const file=uri?.scheme==='file'?uri:vscode.window.activeTextEditor?.document.uri;
  if(file?.scheme==='file')return message({type:'openFile',href:file.fsPath,livePreview:true});
 }));
 context.subscriptions.push(vscode.commands.registerCommand('library.openProjectMap',()=>projectMaps.open().catch(e=>vscode.window.showErrorMessage(e.message))));
 context.subscriptions.push(vscode.commands.registerCommand('library.open',()=>open()),vscode.window.registerUriHandler({handleUri(uri){if(uri.path==='/open')open(new URLSearchParams(uri.query).get('key')||undefined);}}),vscode.workspace.onDidGrantWorkspaceTrust(publish));
}
module.exports={activate};
