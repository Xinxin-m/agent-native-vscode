'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');

async function createNote(vscode,context,rendered=true){
 const group=vscode.window.tabGroups.activeTabGroup;
 const current=group.activeTab?.input?.uri;
 const folders=vscode.workspace.workspaceFolders||[];
 const selected=current&&vscode.workspace.getWorkspaceFolder(current);
 const folder=(selected?.uri.scheme==='file'?selected:folders.find(f=>f.uri.scheme==='file'))?.uri.fsPath;
 const directory=path.join(folder||context.globalStorageUri.fsPath,'notes');
 await fs.mkdir(directory,{recursive:true});
 for(let n=1;;n++){
  const uri=vscode.Uri.file(path.join(directory,n===1?'New note.md':'New note '+n+'.md'));
  try{await fs.writeFile(uri.fsPath,'',{flag:'wx'});}
  catch(error){if(error.code==='EEXIST')continue;throw error;}
  if(!rendered)return vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri),{viewColumn:group.viewColumn,preview:false});
  return vscode.commands.executeCommand('vscode.openWith',uri,'library.markdown',{viewColumn:group.viewColumn,preview:false});
 }
}
module.exports={createNote};
