'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const pageFiles=require('../page-files.cjs');
const uri=p=>({p,with:o=>uri(p+'?'+o.query),toString:()=>p}),vscode={Uri:{joinPath:(base,...parts)=>uri([base.p,...parts].join('/'))}},webview=()=>({asWebviewUri:u=>u});
test('every page of a build loads a file from one address, and the next build from another',()=>{
 const {id}=require('../build-info.json'),address=()=>pageFiles(vscode,webview(),uri('media'))('boot.js');
 assert.equal(address(),'media/boot.js?v='+id);assert.equal(address(),address());
});
test('no page builder makes a new address for each page',()=>{
 const folder=path.join(__dirname,'..');
 for(const name of fs.readdirSync(folder).filter(n=>n.endsWith('.cjs')))assert.doesNotMatch(fs.readFileSync(path.join(folder,name),'utf8'),/v='\s*\+\s*encodeURIComponent\(nonce\)/,name);
});
