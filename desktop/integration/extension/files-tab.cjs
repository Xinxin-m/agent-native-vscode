"use strict";
// The Files tab's file API, served from the open workspace folders with the same routes and
// answers as the Library server, so the shared tree component runs unchanged in the webview.
// Moves go through a WorkspaceEdit, so open editors follow the file and keep unsaved edits.
const fail=(code,message,status=400,extra={})=>Object.assign(new Error(message),{status,data:{code,error:message,...extra}});

// Keep both uses VS Code's naming: 'name copy.ext', then 'name copy 2.ext'.
function freeName(taken,name,isDirectory){
 let stem=name,ext='';const dot=name.lastIndexOf('.');
 if(!isDirectory&&dot>0){stem=name.slice(0,dot);ext=name.slice(dot);}
 while(taken.has(stem+ext)){const copy=/^(.+ copy)( \d+)?$/.exec(stem);stem=copy?`${copy[1]} ${Number(copy[2]||1)+1}`:stem+' copy';}
 return stem+ext;
}

function create(vscode,{api,backups}){
 const moves=new Map(),fs=vscode.workspace.fs;
 const parts=path=>{const list=String(path||'').split('/').filter(Boolean);if(list.some(p=>p==='..'||p==='.')||String(path||'').startsWith('/'))throw fail('outside_root','The path is outside the workspace',403);return list;};
 const exists=async uri=>{try{await fs.stat(uri);return true;}catch{return false;}};
 // Mac folders Files shows without adding them to the window's workspace (see addRoot).
 const loose=new Map();
 async function roots(){
  const folders=vscode.workspace.workspaceFolders||[],remote=new Map();
  if(folders.some(f=>f.uri.scheme!=='file'))try{for(const r of (await api('/api/files/roots')).roots||[])remote.set(r.id||r.root_id,r);}catch{}
  const open=folders.map(f=>f.uri.scheme==='file'?{id:f.uri.toString(),host_id:'mac',path:f.uri.fsPath,label:f.name,access:'write',uri:f.uri}
   :{id:f.uri.authority,scope_known:remote.has(f.uri.authority),host_id:remote.get(f.uri.authority)?.host_id||f.name.split(' · ').pop(),path:remote.get(f.uri.authority)?.path||'/',label:f.name,access:'read',uri:f.uri});
  return [...open,...[...loose.values()].filter(r=>!open.some(f=>f.id===r.id))];
 }
 // Adding a folder to a window with none would turn it into an untitled workspace, which asks to be saved on close.
 async function addRoot({host_id,path:folder}={}){
  if(host_id!=='mac'||typeof folder!=='string'||!folder.startsWith('/'))throw fail('unsupported','Only a folder on this Mac can be added here');
  const uri=vscode.Uri.file(folder);
  if(!((await fs.stat(uri)).type&vscode.FileType.Directory))throw fail('not_directory','This is not a folder');
  const root=(await roots()).find(r=>r.id===uri.toString())||{id:uri.toString(),host_id:'mac',path:uri.fsPath,label:folder.split('/').filter(Boolean).pop()||'/',access:'write',uri};
  if(!(vscode.workspace.workspaceFolders||[]).some(f=>f.uri.toString()===root.id))loose.set(root.id,root);
  const {uri:_,...shown}=root;return {ok:true,root:shown};
 }
 const find=(all,id)=>all.find(r=>r.id===id)||(()=>{throw fail('not_found','This workspace is no longer open',404);})();
 const at=(root,path)=>{const list=parts(path);return list.length?vscode.Uri.joinPath(root.uri,...list):root.uri;};
 async function list(id,path){
  const root=find(await roots(),id),excluded=vscode.workspace.getConfiguration('files').get('exclude')||{};
  const entries=(await fs.readDirectory(at(root,path))).filter(([name])=>excluded['**/'+name]!==true)
   .map(([name,type])=>({name,path:[...parts(path),name].join('/'),type:type&vscode.FileType.Directory?'directory':'file'}))
   .sort((a,b)=>(a.type==='directory'?0:1)-(b.type==='directory'?0:1)||a.name.localeCompare(b.name));
  return {entries,next_cursor:''};
 }
 async function rename(from,to,overwrite=false){const edit=new vscode.WorkspaceEdit();edit.renameFile(from,to,{overwrite});if(!await vscode.workspace.applyEdit(edit))throw fail('move_failed','The move was not applied',500);}
 async function move({items,dest_root_id,dest_dir='',copy=false,conflict='ask',confirmed_move=false}={}){
  if(!['ask','replace','keep_both'].includes(conflict)||!Array.isArray(items)||!items.length||items.length>500)throw fail('invalid_request','Invalid move request');
  const all=await roots(),dest=find(all,dest_root_id),sources=items.map(i=>({root:find(all,i.root_id),path:parts(i.path)}));
  const hosts=new Set([dest.host_id,...sources.map(s=>s.root.host_id)]),other=[...hosts].find(h=>h!=='mac');
  if(other){
   if(!copy&&!confirmed_move)throw fail('move_confirmation_required','Choose Move to confirm transfer and recoverable source removal',409);
   if(!hosts.has('mac'))throw fail('cross_host','Transfer one direction at a time between this Mac and one remote host',409);
   const mapped=new Map();
   async function backend(root){if(root.scope_known===false)throw fail('host_unavailable','Remote workspace metadata is unavailable',503);if(mapped.has(root.id))return mapped.get(root.id);const registered=root.host_id==='mac'?(await api('/api/files/roots',{host_id:'mac',path:root.path,access:root.access})).root:root;mapped.set(root.id,registered.id);return registered.id;}
   const backendItems=[];for(const source of sources)backendItems.push({root_id:await backend(source.root),path:source.path.join('/')});
   const result=await api('/api/files/move',{items:backendItems,dest_root_id:await backend(dest),dest_dir,copy,conflict,confirmed_move});
   const reverse=new Map([...mapped].map(([native,id])=>[id,native]));
   return {...result,moved:(result.moved||[]).map(row=>({...row,root_id:reverse.get(row.root_id)||row.root_id,dest_root_id:reverse.get(row.dest_root_id)||row.dest_root_id}))};
  }
  const folder=at(dest,dest_dir),folderKey=folder.toString();
  if(!await exists(folder))throw fail('not_found','Destination folder no longer exists',404);
  const plan=[],names=new Set();
  for(const {root,path} of sources){
   if(!path.length)throw fail('invalid_path','A workspace root cannot be moved');
   const src=at(root,path.join('/')),srcKey=src.toString(),name=path.at(-1);
   if(!await exists(src))throw fail('not_found',name+' no longer exists',404);
   if(folderKey===srcKey||folderKey.startsWith(srcKey+'/'))throw fail('into_itself',`'${name}' cannot be moved into itself`,409);
   const same=vscode.Uri.joinPath(src,'..').toString()===folderKey;
   if(same&&!copy)continue;
   if(names.has(name))throw fail('duplicate_names','Two selected items have the same name: '+name,409);
   names.add(name);plan.push({root,path,src,name,same});
  }
  const taken=new Set((await fs.readDirectory(folder)).map(([n])=>n));
  const clashes=plan.filter(p=>!p.same&&taken.has(p.name)).map(p=>p.name);
  if(clashes.length&&conflict==='ask')throw fail('destination_exists','An item with the same name already exists in the destination',409,{names:clashes});
  const done=[];
  try{
   for(const p of plan){
    let target=vscode.Uri.joinPath(folder,p.name),backup=null;
    if(taken.has(p.name)){
     if(conflict==='replace'&&!p.same){backup=vscode.Uri.joinPath(backups,Date.now()+'-'+Math.random().toString(16).slice(2,8),p.name);await fs.copy(target,backup,{overwrite:false});}
     else target=vscode.Uri.joinPath(folder,freeName(taken,p.name,(await fs.stat(p.src)).type&vscode.FileType.Directory));
    }
    if(copy)await fs.copy(p.src,target,{overwrite:Boolean(backup)});else await rename(p.src,target,Boolean(backup));
    taken.add(target.path.split('/').pop());
    done.push({src:p.src,dst:target,backup,copy:Boolean(copy),root_id:p.root.id,path:p.path.join('/'),dest_root_id:dest.id,dest_path:[...parts(dest_dir),target.path.split('/').pop()].join('/')});
   }
  }catch(error){await reverse(done).catch(()=>{});throw error;}
  const token=done.length?Math.random().toString(16).slice(2)+Date.now().toString(16):null;
  if(token){moves.set(token,done);while(moves.size>20)moves.delete(moves.keys().next().value);}
  return {ok:true,token,moved:done.map(({root_id,path,dest_root_id,dest_path})=>({root_id,path,dest_root_id,dest_path}))};
 }
 async function reverse(done){
  for(const d of [...done].reverse()){
   if(d.copy)await fs.delete(d.dst,{recursive:true,useTrash:true});else await rename(d.dst,d.src);
   if(d.backup)await fs.copy(d.backup,d.dst,{overwrite:false});
  }
 }
 async function undo({token}={}){
  const done=moves.get(String(token));if(!done)throw fail('not_found','Nothing to undo',404);
  for(const d of done)if(!await exists(d.dst)||(!d.copy&&await exists(d.src)))throw fail('undo_conflict','The moved items changed since the move, so Undo was not applied',409);
  moves.delete(String(token));await reverse(done);return {ok:true,restored:done.length};
 }
 async function createItem({root_id,path,type='file'}={}){
  if(!['file','directory'].includes(type))throw fail('invalid_type','Choose a file or folder');
  const root=find(await roots(),root_id),names=parts(path);
  if(root.host_id!=='mac'||root.uri.scheme!=='file'||root.access!=='write')throw fail('read_only','This workspace is read-only',403);
  if(!names.length)throw fail('invalid_path','Choose a new name');
  const nodeFs=require('node:fs/promises'),nodePath=require('node:path'),target=at(root,path);
  const base=await nodeFs.realpath(root.uri.fsPath),parent=await nodeFs.realpath(nodePath.dirname(target.fsPath));
  const relative=nodePath.relative(base,parent);
  if(relative==='..'||relative.startsWith('..'+nodePath.sep)||nodePath.isAbsolute(relative))throw fail('outside_root','The path is outside the workspace',403);
  try{if(type==='directory')await nodeFs.mkdir(target.fsPath);else await (await nodeFs.open(target.fsPath,'wx')).close();}
  catch(error){if(error.code==='EEXIST')throw fail('destination_exists','A file or folder with this name already exists',409);throw error;}
  return {ok:true,root_id,path:names.join('/'),type};
 }
 const local=root=>{if(root.host_id!=='mac'||root.uri.scheme!=='file'||root.access!=='write')throw fail('read_only','This workspace is read-only',403);return root;};
 const validName=name=>{if(typeof name!=='string'||!name||name==='.'||name==='..'||/[\\/\0]/.test(name))throw fail('invalid_name','Enter a name without slashes');return name;};
 // Rename through a WorkspaceEdit so open editors follow; never replace an existing item.
 async function renameItem({root_id,path,name}={}){
  const root=local(find(await roots(),root_id)),names=parts(path);validName(name);
  if(!names.length)throw fail('invalid_path','A workspace root cannot be changed here');
  const from=at(root,path),to=vscode.Uri.joinPath(from,'..',name);
  if(name.toLowerCase()!==names.at(-1).toLowerCase()&&await exists(to))throw fail('destination_exists',name+' already exists here',409);
  await rename(from,to);return {ok:true,root_id,path:[...names.slice(0,-1),name].join('/')};
 }
 async function trashItems({root_id,paths}={}){
  if(!Array.isArray(paths)||!paths.length||paths.length>500)throw fail('invalid_request','Choose files or folders to delete');
  const root=local(find(await roots(),root_id)),trashed=[];
  const gone=[];
  for(const path of paths){if(!parts(path).length)throw fail('invalid_path','A workspace root cannot be changed here');await fs.delete(at(root,path),{recursive:true,useTrash:true});gone.push(at(root,path).fsPath);trashed.push({path:parts(path).join('/')});}
  await closeTabs(gone).catch(()=>{});
  return {ok:true,root_id,trashed};
 }
 // Close the editor tabs of deleted files; a tab with unsaved edits stays open, marked deleted by the editor.
 async function closeTabs(paths){
  const inside=uri=>uri?.scheme==='file'&&paths.some(p=>uri.fsPath===p||uri.fsPath.startsWith(p+'/'));
  const tabs=(vscode.window?.tabGroups?.all||[]).flatMap(g=>g.tabs).filter(t=>!t.isDirty&&(inside(t.input?.uri)||inside(t.input?.modified)));
  if(tabs.length)await vscode.window.tabGroups.close(tabs);
 }
 async function upload({root_id,dir='',name,data}={}){
  const root=local(find(await roots(),root_id)),folder=at(root,dir);validName(name);
  const free=freeName(new Set((await fs.readDirectory(folder)).map(([n])=>n)),name,false);
  await fs.writeFile(vscode.Uri.joinPath(folder,free),Buffer.from(String(data||''),'base64'));
  return {ok:true,root_id,path:[...parts(dir),free].join('/')};
 }
 // Removes the folder from this window's workspace; its files are untouched.
 async function removeRoot({root_id}={}){
  if(loose.delete(root_id))return {ok:true,removed:root_id};
  const index=(vscode.workspace.workspaceFolders||[]).findIndex(f=>rootId(f.uri)===root_id);
  if(index<0)throw fail('not_found','This workspace is no longer open',404);
  if(!vscode.workspace.updateWorkspaceFolders(index,1))throw fail('remove_failed','The folder was not removed',500);
  return {ok:true,removed:root_id};
 }
 async function request(path,body){
  const [route,search]=String(path).split('?'),query=Object.fromEntries(new URLSearchParams(search||''));
  if(route==='/api/files/roots'&&body===undefined)return {ok:true,roots:(await roots()).map(({uri,...root})=>root)};
  if(route==='/api/files/roots'&&body!==undefined)return addRoot(body);
  if(route==='/api/files/list'&&body===undefined)return {ok:true,...await list(query.root_id,query.path||'')};
  if(route==='/api/files/create'&&body!==undefined)return createItem(body);
  if(route==='/api/files/move'&&body!==undefined)return move(body);
  if(route==='/api/files/move/undo'&&body!==undefined)return undo(body);
  if(route==='/api/files/rename'&&body!==undefined)return renameItem(body);
  if(route==='/api/files/trash'&&body!==undefined)return trashItems(body);
  if(route==='/api/files/upload'&&body!==undefined)return upload(body);
  if(route==='/api/files/roots/remove'&&body!==undefined)return removeRoot(body);
  throw fail('unsupported','The Files tab does not support this request',404);
 }
 // The Files tab's id for a workspace folder: its URI on this Mac, the Library root id for a remote one.
 const rootId=uri=>uri.scheme==='file'?uri.toString():uri.authority;
 return {request,rootId};
}
module.exports={create,freeName};
