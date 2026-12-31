// A page loaded out of sight before it is needed. What it is about arrives with the click,
// so only libraries run early: Library's own modules read saved drafts as they start.
import * as reactDom from 'react-dom/client';
import katex from 'katex';
import MarkdownIt from 'markdown-it';
declare const acquireVsCodeApi:any;
(window as any).__LIBRARY_LIBRARIES__=[reactDom,katex,MarkdownIt];
const host=acquireVsCodeApi(),held:any[]=[];
(window as any).acquireVsCodeApi=()=>host;
const loaded=['boot.js','main.js'].map(name=>new Promise(done=>{const link=document.createElement('link');link.rel='modulepreload';link.href=new URL('./'+name,import.meta.url).href;link.onload=link.onerror=done;document.head.append(link);}));
function receive(event:MessageEvent){
 if(event.data?.type!=='library-page-content'){held.push(event.data);return;}
 const start='window.__LIBRARY_BOOT__=',html=event.data.html as string,from=html.indexOf(start)+start.length;
 (window as any).__LIBRARY_BOOT__=JSON.parse(html.slice(from,html.indexOf(';</script>',from)));
 // Messages for the page that arrive before its code listens are passed on once it does.
 void import('./boot').then(()=>{window.removeEventListener('message',receive);for(const data of held)window.dispatchEvent(new MessageEvent('message',{data}));});
}
window.addEventListener('message',receive);
void Promise.all(loaded).then(()=>host.postMessage({type:'library-page-ready'}));
