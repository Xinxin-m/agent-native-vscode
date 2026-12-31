// Every label a control may be recorded under: text written in this client's own source, never text from data.
import {readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Plugin} from 'vite';

export function sourceLabels(folder:string,extra:string[]=[]){
 const words=new Set<string>(),heads=new Set<string>();
 const own=readdirSync(folder,{recursive:true,encoding:'utf8'}).filter(name=>/\.(tsx?|js)$/.test(name)&&!/\.(test|qa)\.|fixture/.test(name)).map(name=>join(folder,name));
 for(const file of [...own,...extra]){
  const source=readFileSync(file,'utf8');
  for(const [,,value] of source.matchAll(/(["'`])((?:(?!\1|\$\{|\\).){1,60})\1/g)){
   words.add(value.trim());
   for(const token of value.split(/\s+/))if(/^[a-z][a-z0-9-]*$/.test(token))words.add(token);
  }
  for(const [,value] of source.matchAll(/>\s*([^<>{}\n]{1,60}?)\s*[<{]/g))words.add(value);
  for(const [,value] of source.matchAll(/`([A-Z][^`$\\]{3,40} )\$\{/g))heads.add(value);
 }
 return {words:[...words].sort(),heads:[...heads].sort()};
}

export function uiLabels():Plugin{
 // The document hosts and the project map write their own buttons outside src.
 const extension=fileURLToPath(new URL('../../../extension/',import.meta.url)),extra=['documents.cjs','document-review.cjs',...['app.js','bridge.js','content.js','display.js','index.html'].map(name=>'media/project-map/'+name)].map(name=>join(extension,name));
 const id='virtual:ui-labels',folder=fileURLToPath(new URL('..',import.meta.url));
 return {name:'library-ui-labels',resolveId:source=>source===id?'\0'+id:undefined,load:source=>source==='\0'+id?'export default '+JSON.stringify(sourceLabels(folder,extra)):undefined};
}
