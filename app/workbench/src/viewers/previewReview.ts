export type PreviewParagraph={right:number;top:number;quote:string};

export function previewParagraphLocation(frame:HTMLIFrameElement,target:unknown):PreviewParagraph|null{
 const p=target as Partial<PreviewParagraph>|null;
 if(typeof p?.quote!=='string'||typeof p.right!=='number'||typeof p.top!=='number'||!Number.isFinite(p.right)||!Number.isFinite(p.top)||p.top<0||p.top>=frame.clientHeight)return null;
 const bounds=frame.getBoundingClientRect();
 return {quote:p.quote.slice(0,2000),right:bounds.left+Math.max(0,Math.min(p.right,frame.clientWidth)),top:bounds.top+p.top};
}

export function connectPreviewReview(frame:HTMLIFrameElement, expectedUrl:string, receive:(selection:string,paragraph:PreviewParagraph|null,comment?:boolean)=>void, onUnavailable?:()=>void){
 const expected=new URL(expectedUrl);
 let connected=false,timeout:ReturnType<typeof setTimeout>|undefined;
 function message(event:MessageEvent){
  const data=event.data;
  if(event.source!==frame.contentWindow||event.origin!==expected.origin||data?.type!=='library-preview-review'||data.pathname!==expected.pathname||typeof data.selection!=='string')return;
  connected=true;
  clearTimeout(timeout);
  receive(data.selection.slice(0,2000),previewParagraphLocation(frame,data.paragraph),data.command==='comment');
 }
 function connect(){
  receive('',null);
  frame.contentWindow?.postMessage({type:'library-preview-review-start'},expected.origin);
 }
 function loaded(){
  connect();
  clearTimeout(timeout);
  if(!connected&&onUnavailable)timeout=setTimeout(onUnavailable,500);
 }
 window.addEventListener('message',message);
 frame.addEventListener('load',loaded);
 connect();
 return()=>{clearTimeout(timeout);window.removeEventListener('message',message);frame.removeEventListener('load',loaded);};
}

export function selectedPreviewQuote(root:HTMLElement|null){
 const selection=root?.ownerDocument.getSelection();
 return root&&selection&&root.contains(selection.anchorNode)&&root.contains(selection.focusNode)?selection.toString().trim():'';
}
