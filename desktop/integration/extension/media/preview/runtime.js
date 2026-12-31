'use strict';
(() => {
 const katex = window.katex;
 const renderMath = window.renderMathInElement;
 const delimiters = [
  {left: '$$', right: '$$', display: true},
  {left: '\\[', right: '\\]', display: true},
  {left: '\\(', right: '\\)', display: false},
  {left: '$', right: '$', display: false},
 ];
 function typeset() {
  if (!katex || !renderMath || !document.body) return;
  // Native MathML needs no stylesheet or font downloads. KaTeX's HTML
  // layout requires standards mode, but its MathML works in older fragments.
  const render = katex.render;
  if (document.compatMode === 'BackCompat') {
   katex.render = (tex, node, options) => { node.innerHTML = katex.renderToString(tex, options); };
  }
  try {
   renderMath(document.body, {
    delimiters,
    output: 'mathml',
    ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option', 'math', 'mjx-container'],
    ignoredClasses: ['katex', 'MathJax', 'tex2jax_ignore', 'mathjax_ignore'],
    errorCallback: () => {}, // Keep unsupported or malformed TeX readable as source.
   });
  } finally {
   katex.render = render;
  }
 }
 addEventListener('load', () => {
  const ready = window.MathJax?.startup?.promise;
  if (ready) void Promise.resolve(ready).then(typeset, typeset);
  else typeset();
 }, {once: true});

 // The host treats this as display-only data from the report frame.
 let reviewOrigin, paragraph;
 function reportReview(command) {
  if (!reviewOrigin) return;
  const selected = document.getSelection();
  const selection = selected?.toString().trim().slice(0, 2000) || '';
  let target = null;
  if (selection && selected.rangeCount) {
   const {right, top, bottom} = selected.getRangeAt(0).getBoundingClientRect();
   if (bottom > 0 && top < innerHeight) target = {right, top: Math.max(0, top), quote: selection};
  } else if (paragraph?.isConnected) {
   const {right, top, bottom} = paragraph.getBoundingClientRect();
   if (bottom > 0 && top < innerHeight) {
    const text = paragraph.innerText?.trim() || paragraph.textContent?.trim() || '';
    if (text) target = {right, top: Math.max(0, top), quote: text.slice(0, 2000)};
   }
  }
  parent.postMessage({type: 'library-preview-review', pathname: location.pathname, paragraph: target, selection, command}, reviewOrigin);
 }
 addEventListener('message', event => {
  if (parent === window || event.source !== parent || event.origin === 'null' || event.data?.type !== 'library-preview-review-start') return;
  if (!reviewOrigin) {
   const style = document.createElement('style');
   style.textContent = 'body,p,h1,h2,h3,h4,h5,h6,li,dt,dd,td,th,pre,blockquote,figcaption{-webkit-user-select:text!important;user-select:text!important}::highlight(library-review-highlight){background:#ffe17b;color:#211c10}';
   document.head.append(style);
  }
  reviewOrigin = event.origin;
  reportReview();
 });
 function trackParagraph(event) {
  const next = event.target.closest?.('p') || null;
  if (next === paragraph && event.type === 'pointermove') return;
  paragraph = next;
  reportReview();
 }
 document.addEventListener('pointermove', trackParagraph, true);
 document.addEventListener('pointerup', trackParagraph, true);
 document.addEventListener('selectionchange', () => reportReview());
 addEventListener('blur', () => document.getSelection()?.removeAllRanges());
 document.addEventListener('pointerout', event => {
  if (!event.relatedTarget && paragraph) { paragraph = null; reportReview(); }
 });
 addEventListener('scroll', () => { paragraph = null; reportReview(); }, true);
 // App shortcuts pressed in the report: name them to the host, which runs them (extension/shortcuts.cjs).
 document.addEventListener('keydown', event => {
  const name = (event.shiftKey ? 'shift+' : '') + event.key.toLowerCase();
  if (!reviewOrigin || !event.isTrusted || event.repeat || event.altKey || !(event.metaKey || event.ctrlKey && !/Mac/.test(navigator.platform)) || !['b','l','t','n','j','w','p','shift+p'].includes(name)) return;
  event.preventDefault();
  parent.postMessage({type: 'library-preview-shortcut', name}, reviewOrigin);
 }, true);
 document.addEventListener('keydown', event => {
  if (!reviewOrigin || event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey || event.metaKey || event.target.closest?.('input,textarea,select')) return;
  const selected = document.getSelection();
  if (!selected?.rangeCount || selected.isCollapsed) return;
  const key = event.key.toLowerCase();
  if (event.ctrlKey) {
   if (key === 'c' && document.execCommand('copy')) event.preventDefault();
   return;
  }
  if (!selected.toString().trim()) return;
  if (key === 'c') {
   event.preventDefault();
   reportReview('comment');
   selected.removeAllRanges();
  } else if (key === 'h' && globalThis.Highlight && CSS.highlights) {
   event.preventDefault();
   const name = 'library-review-highlight';
   let highlights = CSS.highlights.get(name);
   if (!highlights) {
    highlights = new Highlight();
    CSS.highlights.set(name, highlights);
   }
   highlights.add(selected.getRangeAt(0).cloneRange());
   selected.removeAllRanges();
  }
 });

 // The outer VS Code webview blocks new browser windows. Show local
 // document pop-ups in a modal inside the same isolated preview instead.
 function openPopup(value = '') {
  if (!navigator.userActivation.isActive || !document.body) return null;
  let url;
  try { url = new URL(value || 'about:blank', document.baseURI); }
  catch { return null; }
  if (url.href !== 'about:blank' && url.origin !== location.origin) return null;

  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', 'Document preview pop-up');
  dialog.style.cssText = 'width:85vw;height:80vh;max-width:calc(100% - 2rem);max-height:calc(100% - 2rem);padding:.5rem;border:1px solid GrayText;border-radius:6px;color:CanvasText;background:Canvas;';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close';
  close.setAttribute('aria-label', 'Close preview pop-up');
  close.addEventListener('click', () => dialog.close());
  const frame = document.createElement('iframe');
  frame.title = 'Pop-up content';
  frame.style.cssText = 'display:block;width:100%;height:calc(100% - 2rem);border:0;';
  frame.referrerPolicy = 'no-referrer';
  if (url.href !== 'about:blank') frame.src = url.href;
  dialog.append(close, frame);
  dialog.addEventListener('close', () => dialog.remove(), {once: true});
  document.body.append(dialog);
  dialog.showModal();
  return frame.contentWindow;
 }
 window.open = openPopup;
 addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest?.('a[href][target="_blank" i]:not([download])');
  if (link && openPopup(link.href)) event.preventDefault();
 });
})();
