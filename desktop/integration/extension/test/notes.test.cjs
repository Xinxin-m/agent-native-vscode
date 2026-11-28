'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createNote}=require('../notes.cjs');
const {savePastedImage,pastedImageUri}=require('../pasted-image.cjs');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+tmS8AAAAASUVORK5CYII=';
test('new notes in a pane use distinct Markdown files without overwriting an existing note',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'library-note-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const opened=[],uri=file=>({scheme:'file',fsPath:file}),workspace={uri:uri(folder)};
 const vscode={Uri:{file:uri},window:{tabGroups:{activeTabGroup:{viewColumn:2,activeTab:{input:{uri:uri(path.join(folder,'example.md'))}}}}},workspace:{getWorkspaceFolder:()=>workspace},commands:{executeCommand:async(...args)=>opened.push(args)}};
 const notes=path.join(folder,'notes');await fs.mkdir(notes);await fs.writeFile(path.join(notes,'New note.md'),'existing');
 await Promise.all([createNote(vscode,{}),createNote(vscode,{})]);
 assert.deepEqual((await fs.readdir(notes)).sort(),['New note 2.md','New note 3.md','New note.md']);
 assert.equal(await fs.readFile(path.join(notes,'New note.md'),'utf8'),'existing');
 for(const [command,file,editor,options] of opened){assert.equal(command,'vscode.openWith');assert.equal(editor,'library.markdown');assert.equal(options.viewColumn,2);assert.equal(path.dirname(file.fsPath),notes);}
});
test('pasted PNG persists as a relative sibling, with bounded reads and a portable exact-reference fallback',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'library-image-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const file=path.join(folder,'sample.md'),name=await savePastedImage(file,'image/png',png),url='data:image/png;base64,'+png;
 assert.match(name,/^pasted-image-[\da-f-]+\.png$/);assert.equal(await pastedImageUri(file,name),url);
 assert.equal(await pastedImageUri(file,name,5),null);assert.equal(await pastedImageUri(file,'../'+name),null);
 assert.equal(await savePastedImage(null,'image/png',png),url);
 await assert.rejects(savePastedImage(file,'image/png','ZmFrZQ=='));
 await fs.unlink(path.join(folder,name));await fs.symlink(file,path.join(folder,name));assert.equal(await pastedImageUri(file,name),null);
});
