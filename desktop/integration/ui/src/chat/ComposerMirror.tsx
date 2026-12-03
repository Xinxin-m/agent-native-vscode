import {useLayoutEffect,useRef} from 'react';
import './composerMarkdown.js';
const md=(globalThis as any).LibraryComposerMarkdown;

// Paints the draft's Markdown over the textarea; the textarea still holds the exact source.
export function ComposerMirror({text,input}:{text:string;input:{current:HTMLTextAreaElement|null}}) {
 const box=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  const ta=input.current,mirror=box.current;if(!ta||!mirror)return;
  try{mirror.innerHTML=md.highlight(text);md.sync(mirror,ta);ta.classList.add('md-live')}catch(e){ta.classList.remove('md-live');console.error(e)}
  const sync=()=>md.sync(mirror,ta),observer=new ResizeObserver(sync);
  observer.observe(ta);ta.addEventListener('scroll',sync);document.fonts?.ready.then(sync);
  return()=>{observer.disconnect();ta.removeEventListener('scroll',sync)};
 },[text,input]);
 return <div ref={box} className="md-mirror" aria-hidden="true"/>;
}
