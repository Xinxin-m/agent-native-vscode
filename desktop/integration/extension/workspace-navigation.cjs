'use strict';

async function revealWorkspaceFolder(vscode,api,state,{host_id,path,access}){
 // Registering a Files root leaves VS Code's existing workspace and chats untouched.
 const {root}=await api('/api/files/roots',{host_id,path,access});
 const workspace={id:root.id||root.root_id,host_id,path:root.path,label:root.label||root.path};
 await state.update('library.pendingWorkspace',workspace);
 await vscode.commands.executeCommand('workbench.view.extension.library');
 await vscode.commands.executeCommand('library.navigation.focus');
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

module.exports={revealWorkspaceFolder,showInitialChats,createWorkspaceChoice,canBrowseFilesHost};
