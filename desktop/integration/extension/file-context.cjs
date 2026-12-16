'use strict';
const path=require('node:path');
// Files follows the active document, including custom HTML/Markdown editors.
async function workspaceFor(vscode,files,explicit){
 const tab=vscode.window.tabGroups?.activeTabGroup?.activeTab;
 const uri=explicit||(tab?tab.input?.uri:vscode.window.activeTextEditor?.document?.uri);
 const folders=vscode.workspace.workspaceFolders||[];
 if(uri&&['file','library-file'].includes(uri.scheme)){
  let folder=vscode.workspace.getWorkspaceFolder(uri);
  const isFile=uri.scheme==='file'&&!((await vscode.workspace.fs.stat(uri)).type&vscode.FileType.Directory);
  const context=isFile?{meta:{filesPath:uri.fsPath,filesHost:'mac'}}:{};
  if(!folder&&uri.scheme==='file'){
   const parent=isFile?vscode.Uri.file(path.dirname(uri.fsPath)):uri;
   folder=vscode.workspace.getWorkspaceFolder(parent);
   // Adding the first folder would turn a folder-less window into an untitled workspace, so Files shows it on its own.
   if(!folder&&!folders.length&&!vscode.workspace.workspaceFile){
    const {root}=await files.request('/api/files/roots',{host_id:'mac',path:parent.fsPath,access:'write'});
    return {root_id:root.id,title:root.label,...context};
   }
   if(!folder)folder=await addFolder(vscode,parent,folders.length);
  }
  if(folder)return {root_id:files.rootId(folder.uri),title:folder.name,...context};
 }
 return folders.length===1?{root_id:files.rootId(folders[0].uri),title:folders[0].name}:{};
}
async function addFolder(vscode,parent,index){
 let listener,timer;
 const ready=new Promise((resolve,reject)=>{
  const check=()=>{const found=vscode.workspace.getWorkspaceFolder(parent);if(found)resolve(found);};
  listener=vscode.workspace.onDidChangeWorkspaceFolders(check);
  timer=setTimeout(()=>reject(Error('The folder could not be opened in Files.')),3000);
 });
 try{if(!vscode.workspace.updateWorkspaceFolders(index,0,{uri:parent,name:path.basename(parent.fsPath)}))throw Error('Could not add the containing workspace');return await ready;}
 finally{clearTimeout(timer);listener?.dispose();}
}
module.exports={workspaceFor};
