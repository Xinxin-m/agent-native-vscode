import {parse,parseFragment,serialize} from 'parse5';
import katex from 'katex';

type Editable={id:string;text:string;start:number;end:number;markup?:string};
type Paragraph={start:number;end:number};
export type HtmlModel={source:string;nodes:Editable[];paragraphs:Paragraph[]};
export type HtmlChange={id:string;original:string;text:string;markup?:string};
const excluded=new Set(['head','script','style','template','noscript','textarea','svg','math','iframe','object','embed','applet','frame','frameset','portal']);
const inlineTags:Record<string,string>={b:'strong',strong:'strong',i:'em',em:'em',u:'u',s:'s',strike:'s',del:'s'};
const inlineMark=(node:any)=>Object.hasOwn(inlineTags,node.tagName)&&!node.attrs?.length;
const textOnlyMark=(node:any):boolean=>inlineMark(node)&&(node.childNodes||[]).every((child:any)=>child.nodeName==='#text'||child.tagName==='br'||textOnlyMark(child));
const visibleText=(node:any):string=>node.nodeName==='#text'?node.value:(node.childNodes||[]).map(visibleText).join('');
export function inspectHtml(source:string):HtmlModel{
 const root:any=parse(source,{sourceCodeLocationInfo:true}),nodes:Editable[]=[],paragraphs:Paragraph[]=[];
 function walk(node:any,blocked=false){
  blocked=blocked||excluded.has(node.tagName);
  const location=node.sourceCodeLocation;
  if(!blocked&&node.tagName==='p'&&location)paragraphs.push({start:location.startOffset,end:location.endOffset});
  if(!blocked&&location&&(node.nodeName==='#text'||location.endTag&&textOnlyMark(node))){
   const text=visibleText(node);
   if(text.trim()){
    const {startOffset:start,endOffset:end}=location;
    nodes.push({id:'text-'+nodes.length,text,start,end,...(node.tagName?{markup:source.slice(start,end)}:{})});
    return;
   }
  }
  for(const child of node.childNodes||[])walk(child,blocked);
 }
 walk(root);
 return {source,nodes,paragraphs};
}
export function deleteHtmlParagraph(source:string,paragraphIndex:number):string|null{
 const paragraph=inspectHtml(source).paragraphs[paragraphIndex];
 return paragraph?source.slice(0,paragraph.start)+source.slice(paragraph.end):null;
}
const escapeText=(text:string)=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
function editableMarkup(markup:string){
 const render=(node:any):string=>{
  if(node.nodeName==='#text')return escapeText(node.value);
  if(node.tagName==='br')return '<br>';
  const content=(node.childNodes||[]).map(render).join('');
  if(excluded.has(node.tagName))return '';
  const mark=Object.hasOwn(inlineTags,node.tagName)?inlineTags[node.tagName]:undefined;
  if(mark)return '<'+mark+'>'+content+'</'+mark+'>';
  if(node.tagName==='div'||node.tagName==='p')return '<br>'+content;
  return content;
 };
 return parseFragment(markup).childNodes.map(render).join('');
}
export function editHtml(source:string,model:HtmlModel,changes:HtmlChange[]){
 if(source!==model.source)throw Error('Document changed since this preview. Your edits are retained.');
 const seen=new Set<string>(),byId=new Map(model.nodes.map(n=>[n.id,n]));
 const edits=changes.map(c=>{
  const node=byId.get(c.id);
  if(!node||seen.has(c.id)||c.original!==node.text||typeof c.text!=='string'||c.text.length>2000000||
     c.markup!==undefined&&(typeof c.markup!=='string'||c.markup.length>4000000))throw Error('Invalid or stale rendered HTML edit.');
  seen.add(c.id);
  return {...node,replacement:c.markup===undefined?escapeText(c.text):editableMarkup(c.markup)};
 }).filter(e=>e.replacement!==(e.markup===undefined?escapeText(e.text):editableMarkup(e.markup))).sort((a,b)=>b.start-a.start);
 for(const e of edits)source=source.slice(0,e.start)+e.replacement+source.slice(e.end);return source;
}
// Render math only in the preview. Keep the original TeX in the source model.
const mathIgnored=new Set(['head','style','script','noscript','textarea','pre','code','option','math','mjx-container','svg']);
function renderTextMath(text:string){
 const delimiters=/(?<!\\)(?:\\\(([^\n]+?)\\\)|\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|(?<!\$)\$(?![$\s])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?![\d$]))/g;
 let html='',offset=0;
 for(const match of text.matchAll(delimiters)){
  const [source,parens,brackets,display,dollars]=match;
  try{
   const math=katex.renderToString((parens??brackets??display??dollars).trim(),{
    displayMode:brackets!==undefined||display!==undefined,output:'mathml',trust:false,strict:'ignore',
   });
   html+=escapeText(text.slice(offset,match.index))+math;
   offset=match.index+source.length;
  }catch{ /* Keep invalid or unsupported TeX visible. */ }
 }
 return offset?parseFragment(html+escapeText(text.slice(offset))).childNodes:null;
}
// The loader may return only a trusted data URL generated from a scoped local file.
export async function previewHtml(source:string,model:HtmlModel,nonce:string,loader:((url:string,kind:'image'|'style')=>Promise<string|null>) & {css?:(value:string)=>Promise<string>},readOnly=false,scriptNonce=nonce){
 if(source!==model.source||![nonce,scriptNonce].every(value=>/^[A-Za-z0-9+/=]+$/.test(value)))throw Error('Invalid preview revision.');
 const root:any=parse(source,{sourceCodeLocationInfo:true}),byStart=new Map(model.nodes.map(n=>[n.start,n]));
 const paragraphIds=new Map(model.paragraphs.map((paragraph,index)=>[paragraph.start,index]));
 const drop=new Set(['script','iframe','object','embed','applet','frame','frameset','portal','base']);
 const walk=async(node:any,skipMath=false)=>{
  if(!node.childNodes)return;
  const classes=node.attrs?.find((attribute:any)=>attribute.name==='class')?.value||'';
  skipMath=skipMath||mathIgnored.has(node.tagName)||/(?:^|\s)(?:katex|MathJax|tex2jax_ignore|mathjax_ignore)(?:\s|$)/.test(classes);
  const next:any[]=[];
  for(const child of node.childNodes){
  if(drop.has(child.tagName)||child.tagName==='meta'&&child.attrs?.some((a:any)=>a.name==='http-equiv'))continue;
  const candidate=child.sourceCodeLocation&&byStart.get(child.sourceCodeLocation.startOffset);
  const item=candidate&&(candidate.markup===undefined?child.nodeName==='#text':textOnlyMark(child))?candidate:undefined;
  if(readOnly&&!skipMath&&child.nodeName==='#text'){
   const math=renderTextMath(child.value);
   if(math){for(const part of math)part.parentNode=node;next.push(...math);continue;}
  }
  if(item&&(!readOnly||child.nodeName==='#text')){const span:any=parseFragment('<span></span>').childNodes[0];span.attrs=[{name:'data-library-text',value:item.id},{name:'contenteditable',value:readOnly?'false':'true'},{name:'spellcheck',value:'true'}];span.parentNode=node;if(item.markup){
   span.childNodes=parseFragment(editableMarkup(item.markup)).childNodes;
   for(const entry of span.childNodes)entry.parentNode=span;
  }else{child.parentNode=span;span.childNodes=[child]}
  next.push(span);continue}
  if(child.tagName){child.attrs=child.attrs.filter((a:any)=>!/^on/i.test(a.name)&&!['srcdoc','nonce','integrity','crossorigin','formaction','action','target','srcset','data-library-text','data-library-paragraph','contenteditable'].includes(a.name));
   const paragraphId=paragraphIds.get(child.sourceCodeLocation?.startOffset);
   if(child.tagName==='p'&&paragraphId!==undefined)child.attrs.push({name:'data-library-paragraph',value:String(paragraphId)});
   for(const a of child.attrs){if(['href','src','xlink:href'].includes(a.name)&&/^\s*(?:javascript|vbscript|data):/i.test(a.value)&&!(a.name==='src'&&['img','source'].includes(child.tagName)&&/^data:image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon);base64,[a-z0-9+/=]+$/i.test(a.value)))a.value='';}
   if(child.tagName==='img'||child.tagName==='source'){const a=child.attrs.find((x:any)=>x.name==='src');if(a)a.value=await loader(a.value,'image')||'';}
   const style=child.attrs.find((x:any)=>x.name==='style');if(style)style.value=loader.css?await loader.css(style.value):style.value.replace(/url\([^)]*\)/gi,'url("")');
   if(child.tagName==='style')for(const entry of child.childNodes||[])if(entry.nodeName==='#text')entry.value=loader.css?await loader.css(entry.value):entry.value.replace(/url\([^)]*\)/gi,'url("")').replace(/@import[^;]*;/gi,'');
   if(child.tagName==='link'){const rel=child.attrs.find((x:any)=>x.name==='rel')?.value.toLowerCase(),href=child.attrs.find((x:any)=>x.name==='href');if(href)href.value=rel==='stylesheet'?await loader(href.value,'style')||'':'';}
  }
  await walk(child,skipMath);next.push(child);
 }node.childNodes=next};await walk(root);
 const head=root.childNodes.find((n:any)=>n.tagName==='html')?.childNodes.find((n:any)=>n.tagName==='head');
 const policy=`default-src 'none'; script-src 'nonce-${scriptNonce}'; style-src 'unsafe-inline' data:; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
 const meta:any=parseFragment('<meta http-equiv="Content-Security-Policy">').childNodes[0];meta.attrs.push({name:'content',value:policy});meta.parentNode=head;head.childNodes.unshift(meta);
 const paragraphBridge=`
 const reviewStyle=document.createElement('style');
 reviewStyle.textContent='body,[data-library-text],p,h1,h2,h3,h4,h5,h6,li,dt,dd,td,th,pre,blockquote,figcaption{-webkit-user-select:text!important;user-select:text!important}::highlight(library-review-highlight){background:#ffe17b;color:#211c10}';
 document.head.append(reviewStyle);
 let paragraphUnderPointer=null;
 function reportParagraph(paragraph){
  paragraphUnderPointer=paragraph;
  if(!paragraph){report('library-html-paragraph',{paragraph:null});return}
  const {right,top,bottom}=paragraph.getBoundingClientRect();
  if(bottom<=0||top>=innerHeight){report('library-html-paragraph',{paragraph:null});return}
  const selected=document.getSelection();
  const selection=paragraph.contains(selected?.anchorNode)&&paragraph.contains(selected?.focusNode)?selected.toString().trim():'';
  report('library-html-paragraph',{paragraph:{id:Number(paragraph.dataset.libraryParagraph),right,top:Math.max(0,top),quote:(selection||paragraph.innerText.trim()).slice(0,2000)}});
 }
 document.addEventListener('pointermove',e=>{
  const paragraph=e.target.closest?.('p[data-library-paragraph]')||null;
  if(paragraph!==paragraphUnderPointer)reportParagraph(paragraph);
 });
 document.addEventListener('pointerout',e=>{if(!e.relatedTarget&&paragraphUnderPointer)reportParagraph(null)});
 window.addEventListener('scroll',()=>{if(paragraphUnderPointer)reportParagraph(null)},true);
 document.addEventListener('input',()=>{if(paragraphUnderPointer)reportParagraph(paragraphUnderPointer)});
 function reportSelection(){
  const selection=document.getSelection(),quote=selection?.toString().trim().slice(0,2000)||'';
  let target=null;
  if(quote&&selection.rangeCount){
   const {right,top,bottom}=selection.getRangeAt(0).getBoundingClientRect();
   if(bottom>0&&top<innerHeight)target={right,top:Math.max(0,top),quote};
  }
  report('library-html-selection',{quote,target});
  if(!quote&&paragraphUnderPointer)reportParagraph(paragraphUnderPointer);
 }
 document.addEventListener('selectionchange',reportSelection);
 window.addEventListener('blur',()=>document.getSelection()?.removeAllRanges());
 document.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.repeat||event.isComposing||event.altKey||event.shiftKey||event.metaKey||event.target.closest?.('input,textarea,select'))return;
  const selected=document.getSelection();
  if(!selected?.rangeCount||selected.isCollapsed)return;
  const key=event.key.toLowerCase();
  if(event.ctrlKey){
   if(key==='c'&&document.execCommand('copy'))event.preventDefault();
   return;
  }
  const quote=selected.toString().trim().slice(0,2000);
  if(!quote)return;
  if(key==='c'){
   event.preventDefault();
   report('library-html-comment',{quote});
   selected.removeAllRanges();
  }else if(key==='h'&&globalThis.Highlight&&CSS.highlights){
   event.preventDefault();
   const name='library-review-highlight';
   let highlights=CSS.highlights.get(name);
   if(!highlights){
    highlights=new Highlight();
    CSS.highlights.set(name,highlights);
   }
   highlights.add(selected.getRangeAt(0).cloneRange());
   selected.removeAllRanges();
  }
 });
 
 `;
 const bridge=`(()=>{const token=${JSON.stringify(nonce)}, changes=new Map();let findVisible=false,findQuery='',findNext=-1,findIndex=0;const report=(type,extra={})=>parent.postMessage({type,token,...extra},'*');const find=(data)=>{const previousNext=findNext;const query=typeof data.query==='string'?data.query.slice(0,2000):'',next=Number.isSafeInteger(data.nextToken)?data.nextToken:0,changed=query!==findQuery;findVisible=!!data.visible;if(changed)findIndex=0;else if(findNext!==-1&&findNext!==next)findIndex++;findQuery=query;findNext=next;const ranges=[];if(findVisible&&query.trim()){const walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);while(walk.nextNode()&&ranges.length<5000){const n=walk.currentNode;if(n.parentElement?.closest('script,style,template,noscript'))continue;const text=n.data.toLocaleLowerCase(),q=query.toLocaleLowerCase();let at=text.indexOf(q);while(at>=0&&ranges.length<5000){const r=document.createRange();r.setStart(n,at);r.setEnd(n,at+q.length);ranges.push(r);at=text.indexOf(q,at+q.length)}}}if(globalThis.CSS?.highlights){CSS.highlights.delete('library-find');if(ranges.length&&globalThis.Highlight)CSS.highlights.set('library-find',new Highlight(...ranges))}findIndex=ranges.length?findIndex%ranges.length:0;if(ranges.length&&(changed||next!==previousNext)){const selection=window.getSelection();selection.removeAllRanges();selection.addRange(ranges[findIndex]);ranges[findIndex].startContainer.parentElement?.scrollIntoView({block:'nearest'})}report('library-html-find-count',{count:ranges.length,index:ranges.length?findIndex+1:0})};window.addEventListener('message',e=>{if(e.source===parent&&e.data?.type==='library-html-find'&&e.data.token===token)find(e.data)});document.addEventListener('paste',e=>{if(!e.target.closest('[data-library-text][contenteditable=true]'))return;e.preventDefault();document.execCommand('insertText',false,e.clipboardData?.getData('text/plain')||'')});document.addEventListener('keydown',e=>{const key=e.key.toLowerCase(),editing=e.target.closest?.('[data-library-text][contenteditable=true]');if(editing&&(e.metaKey||e.ctrlKey)&&!e.altKey){const command=key==='z'?(e.shiftKey?'redo':'undo'):key==='y'?'redo':key==='b'?(document.getSelection()?.isCollapsed===false?'bold':''):key==='i'?'italic':key==='u'?'underline':e.shiftKey&&(key==='x'||key==='s')?'strikeThrough':'';if(command){e.preventDefault();document.execCommand(command);return}}const shortcut=(e.shiftKey?'shift+':'')+key;if(e.isTrusted&&!e.repeat&&!e.altKey&&(e.metaKey||e.ctrlKey&&!/Mac/.test(navigator.platform))&&${JSON.stringify(htmlShortcuts)}.includes(shortcut)){e.preventDefault();report('library-html-shortcut',{name:shortcut});return}if((e.metaKey||e.ctrlKey)&&!e.altKey&&e.key.toLowerCase()==='f'){e.preventDefault();report('library-html-find-toggle')}else if(e.key==='Escape'&&findVisible){e.preventDefault();report('library-html-find-close')}},true);let disabled=false;window.addEventListener('message',e=>{if(e.source!==parent||e.data?.token!==token)return;const {type,readOnly}=e.data;if(type==='library-html-disable')disabled=true;if(type==='library-html-mode'||type==='library-html-disable')document.querySelectorAll('[data-library-text]').forEach(el=>el.contentEditable=String(!disabled&&!readOnly))});document.addEventListener('input',e=>{const el=e.target.closest('[data-library-text]');if(!el)return;changes.set(el.dataset.libraryText,{text:el.textContent,markup:el.innerHTML});if(findVisible)find({visible:true,query:findQuery,nextToken:findNext});parent.postMessage({type:'library-html-edit',token,changes:Array.from(changes,([id,edit])=>({id,...edit}))},'*')});document.addEventListener('click',e=>{const a=e.target.closest('a');if(!a)return;e.preventDefault();if(e.target.closest('[contenteditable=true]')&&!e.metaKey&&!e.ctrlKey)return;parent.postMessage({type:'library-html-link',token,href:a.getAttribute('href')||'',external:e.metaKey||e.ctrlKey},'*')},true);document.addEventListener('submit',e=>e.preventDefault(),true);${paragraphBridge}})();`;
 const script:any=parseFragment('<script></script>').childNodes[0];script.attrs=[{name:'nonce',value:scriptNonce}];script.childNodes=[{nodeName:'#text',value:bridge,parentNode:script}];script.parentNode=head;head.childNodes.push(script);return serialize(root);
}

// Keys a report hands to the app instead of keeping; the host runs them from extension/shortcuts.cjs.
export const htmlShortcuts=['b','l','t','n','j','w','p','shift+p'];

export function acceptHtmlMessage(event:{source:unknown;data:any},frame:unknown,token:string){return !!frame&&event.source===frame&&!!event.data&&event.data.token===token}

export function htmlSnapshotForFile<T extends {key:string}>(snapshot:T|null,key:string):T|null{return snapshot?.key===key?snapshot:null}
