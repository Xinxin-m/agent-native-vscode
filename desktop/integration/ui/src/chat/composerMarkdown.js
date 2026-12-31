/* Composer Markdown: live styling and list continuation for a plain textarea.
   The textarea keeps the exact Markdown source; a mirror layer above it only paints it.
   Styling never changes glyph advance (no size, weight or face changes), so the caret stays aligned.
   One file, copied to every client (workbench, fork, old Library, VS Code panel). */
(function(root){
'use strict';
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const LIST=/^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?/;
const FENCE=/^[ \t]*(```|~~~)/;
const INLINE=/(`[^`\n]+`)|\*\*(?=\S)(.+?)(?<=\S)\*\*|(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)|\*(?=[^\s*])(.+?)(?<=[^\s*])\*|(?<!\w)_(?=[^\s_])(.+?)(?<=[^\s_])_(?!\w)/g;
const mark=s=>'<span class="md-mark">'+esc(s)+'</span>';
const wrap=(cls,s)=>'<span class="'+cls+'">'+s+'</span>';

function inline(s){
  if(s.length>2000)return esc(s);
  let out='',at=0;
  for(const m of s.matchAll(INLINE)){
    out+=esc(s.slice(at,m.index));at=m.index+m[0].length;
    if(m[1])out+=wrap('md-c',esc(m[1]));
    else if(m[2]!==undefined||m[3]!==undefined){const d=m[0].slice(0,2),body=m[2]??m[3];out+=mark(d)+wrap('md-b',inline(body))+mark(d)}
    else{const d=m[0][0],body=m[4]??m[5];out+=mark(d)+wrap('md-i',inline(body))+mark(d)}
  }
  return out+esc(s.slice(at));
}

function line(text,inFence){
  if(FENCE.test(text)||inFence)return wrap('md-fence',esc(text));
  let m=/^(#{1,6})([ \t]+)(.*)$/.exec(text);
  if(m)return wrap('md-h',mark(m[1])+esc(m[2])+inline(m[3]));
  m=/^([ \t]*>+)([ \t]?)(.*)$/.exec(text);
  if(m)return wrap('md-q',mark(m[1])+esc(m[2])+inline(m[3]));
  m=LIST.exec(text);
  if(m)return esc(m[1])+mark(m[2])+esc(m[3]+(m[4]||''))+inline(text.slice(m[0].length));
  return inline(text);
}

function highlight(text){
  let fenced=false;
  const html=text.split('\n').map(l=>{const f=FENCE.test(l),h=line(l,fenced);if(f)fenced=!fenced;return h}).join('\n');
  return text.endsWith('\n')?html+' ':html;
}

const lineStart=(v,i)=>v.lastIndexOf('\n',i-1)+1;
const lineEnd=(v,i)=>{const e=v.indexOf('\n',i);return e<0?v.length:e};
const insideFence=(v,ls)=>(v.slice(0,ls).split('\n').filter(l=>FENCE.test(l)).length%2)===1;

// Edit to apply for Return at the caret, or null to leave Return alone.
function continueList(v,start,end){
  if(start!==end)return null;
  const ls=lineStart(v,start),le=lineEnd(v,start),text=v.slice(ls,le),m=LIST.exec(text);
  if(!m||start<ls+m[0].length||insideFence(v,ls))return null;
  if(text.slice(m[0].length).trim()==='')return start===le?{from:ls,to:le,insert:''}:null;
  const n=/^\d+/.exec(m[2]),marker=n?(Number(n[0])+1)+m[2].slice(n[0].length):m[2];
  const insert='\n'+m[1]+marker+m[3]+(m[4]?'[ ] ':'');
  const after=n&&renumber(v,le,m[1],Number(n[0])+2);
  if(!after)return {from:start,to:start,insert};
  return {from:start,to:after.end,insert:insert+v.slice(start,le)+after.text,selStart:start+insert.length,selEnd:start+insert.length};
}

// Later items of the same numbered list at the same indent, counted on from `next`; null when none change.
function renumber(v,from,indent,next){
  const lines=v.slice(from).split('\n'),out=[];let end=from,changed=false;
  for(let i=1;i<lines.length;i++){
    const m=LIST.exec(lines[i]);
    const text=lines[i],deeper=(/^[ \t]*/.exec(text)[0].length>indent.length);
    if(!m||!/^\d/.test(m[2])){if(!deeper||text.trim()==='')break;out.push(text);end+=1+text.length;continue}
    if(m[1]!==indent){if(m[1].length<indent.length)break;out.push(lines[i]);end+=1+lines[i].length;continue}
    const d=/^\d+/.exec(m[2])[0],fixed=m[1]+next+m[2].slice(d.length)+lines[i].slice(m[1].length+m[2].length);
    if(fixed!==lines[i])changed=true;out.push(fixed);end+=1+lines[i].length;next++;
  }
  return changed?{end,text:out.map(l=>'\n'+l).join('')}:null;
}

// Edit that indents or outdents the list items touched by the selection, or null.
function shiftList(v,start,end,outdent){
  const first=lineStart(v,start),last=lineEnd(v,Math.max(start,end>start&&v[end-1]==='\n'?end-1:end));
  if(insideFence(v,first))return null;
  let changed=false,firstDelta=0,total=0;
  const lines=v.slice(first,last).split('\n').map((text,i)=>{
    const m=LIST.exec(text);if(!m)return text;
    const width=/\d/.test(m[2][0])?3:2;let next;
    if(outdent){const lead=/^( {1,}|\t)/.exec(text);if(!lead)return text;next=text.slice(lead[0][0]==='\t'?1:Math.min(width,lead[0].length))}
    else next=' '.repeat(width)+text;
    changed=true;total+=next.length-text.length;if(i===0)firstDelta=next.length-text.length;return next;
  });
  if(!changed)return null;
  return {from:first,to:last,insert:lines.join('\n'),selStart:Math.max(first,start+firstDelta),selEnd:Math.max(first,end+total)};
}

function apply(ta,edit){
  const {from,to,insert}=edit;
  ta.focus();ta.setSelectionRange(from,to);
  const done=insert===''?document.execCommand('delete'):document.execCommand('insertText',false,insert);
  if(!done){ta.setRangeText(insert,from,to,'end');ta.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:insert}))}
  if(edit.selStart!==undefined)ta.setSelectionRange(edit.selStart,edit.selEnd);
}

// Returns true when it handled the key. Plain Return continues a list; Tab and Shift+Tab move a list item.
// Return with Cmd, Ctrl, Alt or Shift, and any key during IME composition, keep their old behaviour.
// The edit runs right after the key event, so frameworks see an ordinary input event.
function handleKey(e,ta,recentIme){
  if(e.isComposing||e.keyCode===229||e.which===229||recentIme||e.metaKey||e.ctrlKey||e.altKey)return false;
  const v=ta.value,s=ta.selectionStart,en=ta.selectionEnd;
  let edit=null;
  if(e.key==='Enter'&&!e.shiftKey)edit=continueList(v,s,en);
  else if(e.key==='Tab')edit=shiftList(v,s,en,e.shiftKey);
  if(!edit)return false;
  e.preventDefault();queueMicrotask(()=>apply(ta,edit));return true;
}

const COPY=['fontFamily','fontSize','fontWeight','fontStyle','letterSpacing','wordSpacing','lineHeight','textTransform','textIndent','tabSize','textAlign','direction','paddingTop','paddingRight','paddingBottom','paddingLeft','fontStretch','fontKerning','fontVariantLigatures','fontFeatureSettings','wordBreak','overflowWrap'];
const px=value=>parseFloat(value)||0;

// clientWidth/clientHeight account for scrollbars but round to whole CSS pixels.
// Restore the fractional part of the padding box so the two layers wrap at the same width.
function fractionalClientSize(clientSize,cssSize,inset){
  if(!cssSize.endsWith('px')||clientSize===0)return clientSize;
  const paddingBox=px(cssSize)+inset;
  return clientSize + (paddingBox-Math.round(paddingBox));
}

// Place the mirror over the textarea's text box and match its type metrics and scroll.
function sync(mirror,ta){
  const c=getComputedStyle(ta);
  for(const k of COPY)mirror.style[k]=c[k];
  mirror.style.color=c.color;
  mirror.style.left=ta.offsetLeft+ta.clientLeft+'px';mirror.style.top=ta.offsetTop+ta.clientTop+'px';
  const borderBox=c.boxSizing==='border-box';
  const inlineInset=borderBox?-px(c.borderLeftWidth)-px(c.borderRightWidth):px(c.paddingLeft)+px(c.paddingRight);
  const blockInset=borderBox?-px(c.borderTopWidth)-px(c.borderBottomWidth):px(c.paddingTop)+px(c.paddingBottom);
  mirror.style.width=fractionalClientSize(ta.clientWidth,c.width,inlineInset)+'px';
  mirror.style.height=fractionalClientSize(ta.clientHeight,c.height,blockInset)+'px';
  mirror.scrollTop=ta.scrollTop;mirror.scrollLeft=ta.scrollLeft;
}

// Plain-DOM clients: build the mirror and keep it in step with the textarea, including programmatic value changes.
function attach(ta){
  if(ta.__mdMirror)return ta.__mdMirror;
  const mirror=document.createElement('div');mirror.className='md-mirror';mirror.setAttribute('aria-hidden','true');
  ta.after(mirror);
  if(getComputedStyle(ta.offsetParent||ta.parentElement).position==='static')(ta.offsetParent||ta.parentElement).style.position='relative';
  const paint=()=>{try{mirror.innerHTML=highlight(ta.value);sync(mirror,ta);ta.classList.add('md-live')}catch(e){ta.classList.remove('md-live');console.error(e)}};
  const proto=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value');
  Object.defineProperty(ta,'value',{configurable:true,get(){return proto.get.call(ta)},set(x){proto.set.call(ta,x);paint()}});
  ta.addEventListener('input',paint);
  ta.addEventListener('scroll',()=>sync(mirror,ta));
  ta.addEventListener('compositionend',()=>{ta.__mdImeEnd=performance.now()});
  new ResizeObserver(()=>sync(mirror,ta)).observe(ta);
  document.fonts?.ready.then(paint);
  ta.__mdMirror=mirror;paint();return mirror;
}
const imeJustEnded=ta=>performance.now()-(ta.__mdImeEnd??-Infinity)<=100;
// Plain-DOM keydown call; also skips the Return that confirms an IME candidate.
const key=(e,ta)=>handleKey(e,ta,imeJustEnded(ta));

const api={highlight,continueList,shiftList,handleKey,key,sync,attach};
root.LibraryComposerMarkdown=api;if(typeof module!=='undefined')module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
