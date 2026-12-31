import './sessionReferenceMenu.js';
import {api} from '../api/client';
import {nativeChatHref} from '../open/links';
function referenceOptions(notify:(text:string)=>void){
 return {request:api,notify,chatHref:nativeChatHref,copy:(text:string)=>(window as any).libraryRpc('copy',{text})};
}
export function sessionReferenceMenu(event:any,key:string|undefined,notify:(text:string)=>void){
 if(key)(window as any).LibrarySessionReference.open(event,key,referenceOptions(notify));
}
export function copyChatPath(key:string,notify:(text:string)=>void){
 return (window as any).LibrarySessionReference.copyReference('transcript_path',key,referenceOptions(notify));
}
