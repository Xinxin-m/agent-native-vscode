const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {workspaceFor}=require('../file-context.cjs');
const uri=p=>({scheme:'file',fsPath:p,toString:()=>`file://${p}`});
function fixture(){let listener;const folders=[{uri:uri('/first'),name:'First'}],v={FileType:{Directory:2},Uri:{file:uri},window:{tabGroups:{activeTabGroup:{activeTab:{input:{uri:uri('/other/note.html')}}}}},workspace:{workspaceFolders:folders,fs:{stat:async()=>({type:1})},getWorkspaceFolder:u=>folders.find(f=>u.fsPath===f.uri.fsPath||u.fsPath.startsWith(f.uri.fsPath+'/')),onDidChangeWorkspaceFolders:fn=>(listener=fn,{dispose:()=>{listener=null}}),updateWorkspaceFolders:(i,n,folder)=>{folders.push(folder);listener();return true}}};return v;}
test('Files adopts the active custom document containing folder',async()=>{const v=fixture(),r=await workspaceFor(v,{rootId:u=>u.toString()});assert.deepEqual(r,{root_id:'file:///other',title:'other',meta:{filesPath:'/other/note.html',filesHost:'mac'}});assert.equal(v.workspace.workspaceFolders.length,2);});
test('Files uses existing containing workspace and explicit resource',async()=>{const v=fixture();const r=await workspaceFor(v,{rootId:u=>u.toString()},uri('/first/sub/file.md'));assert.equal(r.root_id,'file:///first');assert.equal(v.workspace.workspaceFolders.length,1);});
test('Files falls back to sole workspace for a chat and avoids adding remote roots',async()=>{const v=fixture();v.window.tabGroups.activeTabGroup.activeTab.input={};assert.equal((await workspaceFor(v,{rootId:u=>u.toString()})).root_id,'file:///first');});
test('Files shows a file opened in a folder-less window without turning the window into a workspace',async()=>{
 const fs=require('node:fs'),dir=fs.mkdtempSync('/private/tmp/file-context-');fs.writeFileSync(path.join(dir,'note.md'),'x');
 try{
  const file=uri(path.join(dir,'note.md')),v={FileType:{Directory:2},Uri:{file:uri},window:{tabGroups:{activeTabGroup:{activeTab:{input:{uri:file}}}}},
   workspace:{workspaceFolders:undefined,fs:{stat:async u=>({type:fs.statSync(u.fsPath).isDirectory()?2:1}),readDirectory:async u=>fs.readdirSync(u.fsPath,{withFileTypes:true}).map(d=>[d.name,d.isDirectory()?2:1])},
    getConfiguration:()=>({get:()=>({})}),getWorkspaceFolder:()=>undefined,updateWorkspaceFolders:()=>assert.fail('a folder-less window must not get a workspace folder')}};
  v.Uri.joinPath=(u,...p)=>uri(path.join(u.fsPath,...p));
  const files=require('../files-tab.cjs').create(v,{api:async()=>({roots:[]})});
  const r=await workspaceFor(v,files);
  assert.deepEqual(r,{root_id:`file://${dir}`,title:path.basename(dir),meta:{filesPath:file.fsPath,filesHost:'mac'}});
  assert.deepEqual((await files.request('/api/files/roots')).roots.map(x=>x.id),[`file://${dir}`]);
  assert.deepEqual((await files.request('/api/files/list?root_id='+encodeURIComponent(r.root_id))).entries.map(e=>e.name),['note.md']);
 }finally{fs.rmSync(dir,{recursive:true})}
});
