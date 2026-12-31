export type PreviewParagraph={right:number;top:number;quote:string};

export function previewParagraphLocation(frame:HTMLIFrameElement,target:unknown):PreviewParagraph|null{
 const p=target as Partial<PreviewParagraph>|null;
 if(typeof p?.quote!=='string'||typeof p.right!=='number'||typeof p.top!=='number'||!Number.isFinite(p.right)||!Number.isFinite(p.top)||p.top<0||p.top>=frame.clientHeight)return null;
 const bounds=frame.getBoundingClientRect();
 return {quote:p.quote.slice(0,2000),right:bounds.left+Math.max(0,Math.min(p.right,frame.clientWidth)),top:bounds.top+p.top};
}

export function connectPreviewReview(frame:HTMLIFrameElement, expectedUrl:string, receive:(selection:string,paragraph:PreviewParagraph|null,comment?:boolean)=>void,shortcut?:(name:string)=>void){
 const expected=new URL(expectedUrl);
 function message(event:MessageEvent){
  const data=event.data;
  // An interactive report runs its own scripts: take a key from it only while the user is typing in it.
  if(data?.type==='library-preview-shortcut'&&event.source===frame.contentWindow&&event.origin===expected.origin){
   if(typeof data.name==='string'&&document.activeElement===frame&&navigator.userActivation?.isActive)shortcut?.(data.name);
   return;
  }
  if(event.source!==frame.contentWindow||event.origin!==expected.origin||data?.type!=='library-preview-review'||data.pathname!==expected.pathname||typeof data.selection!=='string')return;
  receive(data.selection.slice(0,2000),previewParagraphLocation(frame,data.paragraph),data.command==='comment');
 }
 function connect(){
  receive('',null);
  frame.contentWindow?.postMessage({type:'library-preview-review-start'},expected.origin);
 }
 window.addEventListener('message',message);
 frame.addEventListener('load',connect);
 connect();
 return()=>{window.removeEventListener('message',message);frame.removeEventListener('load',connect);};
}

export function selectedPreviewQuote(root:HTMLElement|null){
 const selection=root?.ownerDocument.getSelection();
 return root&&selection&&root.contains(selection.anchorNode)&&root.contains(selection.focusNode)?selection.toString().trim():'';
}
