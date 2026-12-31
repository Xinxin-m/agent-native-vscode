import {formatUnfencedCode} from './unfencedCode';
import {imageSource} from '../ui/ResourceImage';
import {useEffect,useMemo,useRef,useState} from 'react';
import MarkdownIt from 'markdown-it';
import katex from 'katex';
import DOMPurify from 'dompurify';
import {useWorkbench} from '../state/context';
import {parseFileLink,chatHrefForRender,parseRenderedLink,isInlineLink,linkClipboardText} from '../open/links';
import {searchParts} from '../navigation/chats';
import {copyChatPath} from './sessionReference';
import {api,query} from '../api/client';
import type {Destination,Resource} from '../state/types';
import 'katex/dist/katex.min.css';
const md=new MarkdownIt({html:false,linkify:true,breaks:false,typographer:false});
// Bare absolute paths in prose get the same copy/open controls as authored links.
md.core.ruler.after('linkify','local_paths',state=>{for(const block of state.tokens){if(block.type!=='inline'||!block.children)continue;const children:any[]=[];let linked=false;for(const token of block.children){if(token.type==='link_open')linked=true;if(token.type!=='text'||linked){children.push(token);if(token.type==='link_close')linked=false;continue;}const pattern=/(?:\/|~\/)[^\s<>"'`]+/g;let from=0;for(const match of token.content.matchAll(pattern)){const path=match[0].replace(/[.,;:!?)}\]]+$/,'');if(!path.includes('/',1))continue;const start=match.index!;if(start&&/[\w:]/.test(token.content[start-1]))continue;if(start>from){const text=new state.Token('text','',0);text.content=token.content.slice(from,start);children.push(text);}const open=new state.Token('link_open','a',1);open.attrSet('href',path);const text=new state.Token('text','',0);text.content=path;children.push(open,text,new state.Token('link_close','a',-1));from=start+path.length;}if(from<token.content.length){const text=new state.Token('text','',0);text.content=token.content.slice(from);children.push(text);}}block.children=children;}});
const validateLink=md.validateLink;md.validateLink=href=>/^file:\/\//i.test(href)||validateLink(href);
md.renderer.rules.link_open=(tokens,i,options,env,renderer)=>{const href=tokens[i].attrGet('href');if(href)tokens[i].attrSet('href',chatHrefForRender(href).replace(/^file:\/\//i,''));return renderer.renderToken(tokens,i,options);};
md.renderer.rules.table_open=(tokens,i,options,env,renderer)=>
  '<div class="chat-table-scroll" role="region" aria-label="Table" tabindex="0">'+renderer.renderToken(tokens,i,options);
md.renderer.rules.table_close=(tokens,i,options,env,renderer)=>
  renderer.renderToken(tokens,i,options)+'</div>';
md.renderer.rules.heading_open=(tokens,i,options,env,renderer)=>{const slug=(tokens[i+1]?.content||'section').toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu,'').trim().replace(/\s+/g,'-')||'section';env.headings??={};const count=env.headings[slug]||0;env.headings[slug]=count+1;tokens[i].attrSet('id',slug+(count?'-'+count:''));return renderer.renderToken(tokens,i,options);};
const math=(text:string,displayMode=false)=>{try{return katex.renderToString(text,{displayMode,throwOnError:false,trust:false,strict:'ignore'})}catch{return md.utils.escapeHtml(text)}};
// In prose, ($) is a unit label and a quoted dollar amount is currency.
const isCurrencyUnit = (source: string, pos: number) =>
  source[pos - 1] === '(' && source[pos + 1] === ')';
const quotedCurrency = /^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?["'”’]/;
md.inline.ruler.before('escape', 'math_inline', (state, silent) => {
  const {pos: start, src} = state;
  const paren = src.startsWith('\\(', start);
  const dollar = src[start] === '$' && src[start + 1] !== '$';
  if (!paren && !dollar) return false;
  const begin = start + (paren ? 2 : 1);
  if (dollar && (isCurrencyUnit(src, start) || (/["'“‘]/.test(src.charAt(start - 1)) && quotedCurrency.test(src.slice(begin))))) {
    return false;
  }
  const end = src.indexOf(paren ? '\\)' : '$', begin);
  if (end <= begin || end >= state.posMax || src.slice(begin, end).includes('\n')) return false;
  if (dollar) {
    const beforeClose = src[end - 1];
    const afterClose = src.charAt(end + 1);
    // After an opening bracket, a dollar touching the following expression can open it.
    const opensBracketedMath = (beforeClose === '(' || beforeClose === '[') && /[\p{L}\p{N}\\]/u.test(afterClose);
    if (isCurrencyUnit(src, end) || opensBracketedMath || /\s/.test(src[begin]) || /\s/.test(beforeClose) || /\d/.test(afterClose)) {
      return false;
    }
  }
  if (!silent) state.push('math_inline', 'math', 0).content = src.slice(begin, end);
  state.pos = end + (paren ? 2 : 1);
  return true;
});
md.renderer.rules.math_inline=(tokens,i)=>math(tokens[i].content);
md.block.ruler.before('fence','math_block',(state:any,startLine:number,endLine:number,silent:boolean)=>{
 const start=state.bMarks[startLine]+state.tShift[startLine],first=state.src.slice(start,state.eMarks[startLine]).trim();const opening=first.startsWith('$$')?'$$':first.startsWith('\\[')?'\\[':null;if(!opening)return false;if(silent)return true;
 const close=opening==='$$'?'$$':'\\]';let content=first.slice(2),next=startLine+1;
 if(content.endsWith(close)){content=content.slice(0,-2)}else{for(;next<endLine;next++){const line=state.src.slice(state.bMarks[next]+state.tShift[next],state.eMarks[next]);if(line.trim().endsWith(close)){content+='\n'+line.slice(0,line.lastIndexOf(close));next++;break}content+='\n'+line}}
 const token=state.push('math_block','math',0);token.content=content;token.block=true;state.line=next;return true;
},{alt:['paragraph','reference','blockquote','list']});
md.renderer.rules.math_block=(tokens,i)=>math(tokens[i].content,true);
const normalFence=md.renderer.rules.fence!;
md.renderer.rules.fence=(tokens,i,opts,env,renderer)=>`<div class="chat-code"><div class="chat-code-head"><span>${md.utils.escapeHtml(tokens[i].info.split(/\s/)[0]||'code')}</span><button type="button" data-copy-code="true">Copy</button></div>${normalFence(tokens,i,opts,env,renderer)}</div>`;
md.renderer.rules.image=(tokens,i)=>{const token=tokens[i],src=token.attrGet('src')||'',alt=md.utils.escapeHtml(token.content||'Image');if(/^https?:\/\//i.test(src))return `<img src="${md.utils.escapeHtml(src)}" alt="${alt}" loading="lazy" referrerpolicy="no-referrer">`;return `<img data-local-image="${md.utils.escapeHtml(src)}" alt="${alt}" loading="lazy">`};
md.renderer.rules.code_inline=(tokens,i)=>{const text=tokens[i].content,escaped=md.utils.escapeHtml(text);return isInlineLink(text)?`<a href="${md.utils.escapeHtml(text.replace(/^file:\/\//i,''))}" data-file-link="true"><code>${escaped}</code></a>`:`<code>${escaped}</code>`};
export function renderMarkdownHtml(text: string) {
  return md.render(formatUnfencedCode(text || ''), {});
}
export function Markdown({text,host_id='mac',cwd='',chat_key,searchQuery=''}:{text:string;host_id?:string;cwd?:string;chat_key?:string;searchQuery?:string}){
 const openTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);useEffect(()=>()=>clearTimeout(openTimer.current),[]);
 const wb=useWorkbench(),container=useRef<HTMLDivElement>(null),menuRef=useRef<HTMLDivElement>(null);const [menu,setMenu]=useState<{resource:Resource;x:number;y:number}|null>(null);
 const endpoint=(window as any).__LIBRARY_BOOT__?.endpoint;
 const renderedLink=(href:string)=>parseRenderedLink(href,cwd,host_id,{endpoint,chatKey:chat_key});
 const markup=useMemo(()=>DOMPurify.sanitize(renderMarkdownHtml(text),{USE_PROFILES:{html:true,mathMl:true,svg:true},ADD_ATTR:['target'],FORBID_TAGS:['script','iframe','object','embed','form','input','style']}),[text]);
 useEffect(()=>{const root=container.current;if(!root)return;root.querySelectorAll('mark[data-chat-search-highlight]').forEach(mark=>mark.replaceWith(document.createTextNode(mark.textContent||'')));root.normalize();if(!searchQuery.trim())return;const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),nodes:Text[]=[];let node:Node|null;while((node=walker.nextNode()))if(!(node.parentElement?.closest('.katex,button')))nodes.push(node as Text);for(const textNode of nodes){const parts=searchParts(textNode.textContent,searchQuery);if(!parts.some(part=>part.match))continue;const fragment=document.createDocumentFragment();for(const part of parts){if(!part.match){fragment.append(document.createTextNode(part.text));continue;}const mark=document.createElement('mark');mark.className='search-highlight';mark.dataset.chatSearchHighlight='true';mark.textContent=part.text;fragment.append(mark);}textNode.replaceWith(fragment);}},[markup,searchQuery]);

 // Local images load side by side, each only once it comes near the visible part of the chat.
 useEffect(()=>{
  const images=[...container.current?.querySelectorAll<HTMLImageElement>('img[data-local-image]')||[]];if(!images.length)return;
  let cancelled=false,roots:Promise<any>|undefined;
  const load=async(img:HTMLImageElement)=>{
   const file=parseFileLink(img.dataset.localImage||'',cwd,host_id);if(!file?.path)return;
   roots??=api(query('/api/files/roots',{host_id}));
   const data=await roots,root=(data.roots||[]).filter((r:any)=>(r.host_id||'mac')===host_id&&(file.path===r.path||file.path.startsWith(r.path.replace(/\/$/,'')+'/'))).sort((a:any,b:any)=>b.path.length-a.path.length)[0];
   if(cancelled||!root&&!chat_key)return;
   try{
    const id=root?undefined:(await api('/api/files/reference',{chat_key,path:file.path})).resource?.file_id;
    if(cancelled||!root&&!id)return;
    const src=await imageSource(query('/api/files/content',root?{root_id:root.id||root.root_id,path:file.path.slice(root.path.length).replace(/^\//,'')||'.'}:{file_id:id}));
    if(!cancelled)img.src=src;
   }catch{img.alt+=root?' (preview unavailable)':' (open file to inspect)'}
  };
  const near=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){near.unobserve(entry.target);void load(entry.target as HTMLImageElement).catch(()=>{})}},{root:container.current!.closest('.chat-scroll'),rootMargin:'1000px 0px'});
  images.forEach(img=>near.observe(img));
  return()=>{cancelled=true;near.disconnect()};
 },[markup,host_id,cwd,chat_key]);
 useEffect(()=>{if(!menu)return;const close=()=>setMenu(null),outside=(e:PointerEvent)=>{if(!menuRef.current?.contains(e.target as Node))close();},key=(e:KeyboardEvent)=>{if(e.key==='Escape')close();};document.addEventListener('pointerdown',outside,true);window.addEventListener('keydown',key);window.addEventListener('workbench-dismiss-popovers',close);return()=>{document.removeEventListener('pointerdown',outside,true);window.removeEventListener('keydown',key);window.removeEventListener('workbench-dismiss-popovers',close);}},[menu]);
 return <><div className="workbench-markdown" ref={container} dangerouslySetInnerHTML={{__html:markup}} onDragStart={e=>{
  const link=(e.target as Element).closest('a[href],img[data-local-image]');
  const href=link?.getAttribute('href')||link?.getAttribute('data-local-image');
  const resource=href&&renderedLink(href);
  if(!resource||resource.kind!=='file')return;
  clearTimeout(openTimer.current);
  e.dataTransfer.clearData();
  e.dataTransfer.setData('application/library-resource',JSON.stringify(resource));
  e.dataTransfer.setData('application/library-chat-file-link','1');
  e.dataTransfer.effectAllowed='copy';
 }} onClick={async e=>{
  const el=e.target as HTMLElement,copy=el.closest('[data-copy-code]');if(copy){const code=copy.closest('.chat-code')?.querySelector('code')?.textContent||'';try{await navigator.clipboard.writeText(code);wb?.notify('Code copied')}catch{wb?.notify('Clipboard is unavailable')}return}
  const image=el.closest('img[data-local-image]');if(image){const file=parseFileLink(image.getAttribute('data-local-image')||'',cwd,host_id);if(file){e.preventDefault();wb?.open({...file,meta:{chat_key}},undefined,undefined,'click')}return;}
  const a=el.closest('a');if(!a)return;const href=a.getAttribute('href')||'';if(href.startsWith('#')){e.preventDefault();let anchor=href.slice(1);try{anchor=decodeURIComponent(anchor);}catch{}if(anchor)container.current?.querySelector('#'+CSS.escape(anchor))?.scrollIntoView({block:'start'});else container.current?.scrollIntoView({block:'start'});return;}const resource=renderedLink(href);if(resource){e.preventDefault();e.stopPropagation();clearTimeout(openTimer.current);if(resource.kind==='chat'){wb?.open(resource,undefined,undefined,e.metaKey||e.ctrlKey?'modified-click':'click');return;}if(e.metaKey||e.ctrlKey)wb?.open(resource,'browser-tab',undefined,'modified-click');else if(e.detail<2)openTimer.current=setTimeout(()=>wb?.open(resource,undefined,undefined,'click'),Number((wb as any)?.doubleClickMs)||550)}
 }} onDoubleClick={e=>{const a=(e.target as HTMLElement).closest('a');if(!a)return;const resource=renderedLink(a.getAttribute('href')||'');if(resource){e.preventDefault();e.stopPropagation();clearTimeout(openTimer.current);if(resource.kind!=='chat')wb?.open(resource,'default-browser-window',undefined,'double-click')}}} onContextMenu={e=>{const a=(e.target as HTMLElement).closest('a[href]');if(!a)return;const resource=renderedLink(a.getAttribute('href')||'');if(resource){e.preventDefault();e.stopPropagation();setMenu({resource,x:e.clientX,y:e.clientY})}}}/>{menu&&<div ref={menuRef} className="chat-link-menu" role="menu" style={{left:Math.min(menu.x,window.innerWidth-200),top:Math.min(menu.y,window.innerHeight-250)}}>{menu.resource.kind==='chat'&&menu.resource.key&&<button role="menuitem" onClick={()=>{
  const key=menu.resource.key;if(key)void copyChatPath(key,message=>wb?.notify(message));
  setMenu(null);
 }}>Copy chat path</button>}<button role="menuitem" disabled={!linkClipboardText(menu.resource)} onClick={async()=>{
  const value=linkClipboardText(menu.resource);if(!value)return;
  try{await navigator.clipboard.writeText(value);wb?.notify(menu.resource.kind==='file'?'Path copied':'Link copied')}
  catch{wb?.notify('Clipboard is unavailable')}
  setMenu(null);
 }}>{menu.resource.kind==='chat'?'Copy chat link':menu.resource.kind==='file'?'Copy path':'Copy link'}</button>{([['tab','Open in current pane'],['right','Open in pane to the right'],['below','Open in pane below'],['default-browser-window','Open in default browser window']] as [Destination,string][]).filter(([destination])=>menu.resource.kind!=='chat'||destination!=='default-browser-window').map(([destination,label])=><button role="menuitem" key={destination} onClick={()=>{wb?.open(menu.resource,destination,undefined,'right-click');setMenu(null)}}>{label}</button>)}</div>}</>;
}
export default Markdown;
