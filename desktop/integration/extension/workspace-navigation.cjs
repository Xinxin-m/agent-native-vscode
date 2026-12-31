'use strict';

const {stat}=require('node:fs/promises');
const {posix}=require('node:path');

async function showWorkspace(vscode,state,root){
 // Files navigation does not switch the VS Code workspace or reload its editors.
 const workspace={id:root.id||root.root_id,host_id:root.host_id,path:root.path,label:root.label||root.path};
 await state.update('library.pendingWorkspace',workspace);
 await vscode.commands.executeCommand('workbench.view.extension.library');
 await vscode.commands.executeCommand('library.navigation.focus');
 return root;
}

async function revealWorkspaceFolder(vscode,api,state,{host_id,path,access}){
 const {root}=await api('/api/files/roots',{host_id,path,access});
 await showWorkspace(vscode,state,{host_id,...root});
 return root;
}

async function transcriptWorkspace(vscode,api,state,resource){
 const {path,meta,file_id,line,page,anchor}=resource;
 if(!(meta?.chat_key||meta?.sessionFolder)||file_id||line||page||anchor||typeof path!=='string'||!posix.isAbsolute(path)||path.includes('\0'))return;
 const host_id=resource.host_id==='local'||!resource.host_id?'mac':resource.host_id;
 if(host_id==='mac'&&!await stat(path).then(info=>info.isDirectory(),()=>false))return;
 const {roots=[]}=await api('/api/files/roots?host_id='+encodeURIComponent(host_id));
 const folder=path.replace(/\/+$/,'')||'/';
 let root=roots.find(r=>r.path===folder);
 if(!root){
  try{({root}=await api('/api/files/roots',{host_id,path,access:'read'}));}
  catch(error){if(host_id!=='mac'&&[400,403,404,415].includes(error.status))return;throw error;}
 }
 // The Library navigation webview belongs to Chats. Use the Explorer tree itself.
 const uri=host_id==='mac'?vscode.Uri.file(folder):vscode.Uri.from({scheme:'library-file',authority:root.id||root.root_id,path:'/'});
 await vscode.commands.executeCommand('workbench.view.explorer');
 await vscode.commands.executeCommand('_library.revealFolder',uri.toString(),root.label||posix.basename(folder));
 return root;
}

async function showInitialChats(vscode,state,openWelcome){
 if(state.get('initialChatsShown')||vscode.workspace.workspaceFile||vscode.workspace.workspaceFolders?.length||
    vscode.window.tabGroups.all.some(group=>group.tabs.length))return;
 await state.update('initialChatsShown',true);
 await vscode.commands.executeCommand('workbench.view.extension.library');
 if(vscode.window.tabGroups.all.every(group=>!group.tabs.length))await openWelcome();
}

// 'entire' is All chats, the default since November 20, 2026. Choices made after that live under v2;
// an older saved choice keeps a specific workspace, but its implicit 'added' default becomes All chats once.
function createWorkspaceChoice(state,publish){
 const key='chatWorkspaceChoice.v2';
 let pending=Promise.resolve();
 const legacy=()=>{const value=state.get('chatWorkspaceChoice',state.get('draft:sidebar',{})['workbench-chat-workspace']);return !value||value==='added'?'entire':value;};
 return {
  get:()=>state.get(key)||legacy(),
  set(choice){
   if(typeof choice!=='string'||choice.length>8192||!choice)throw Error('Invalid conversation workspace');
   const update=pending.then(async()=>{await state.update(key,choice);publish(choice);});
   pending=update.catch(()=>{});
   return update;
  }
 };
}

function canBrowseFilesHost(host){return host?.can_browse_files??(host?.configured!==false);}

module.exports={revealWorkspaceFolder,transcriptWorkspace,showInitialChats,createWorkspaceChoice,canBrowseFilesHost};
