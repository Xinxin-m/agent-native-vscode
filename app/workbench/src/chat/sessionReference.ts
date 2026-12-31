import './sessionReferenceMenu.js';
import {api} from '../api/client';
import {nativeChatHref} from '../open/links';
export function sessionReferenceMenu(event:any,key:string|undefined,notify:(text:string)=>void){if(key)(window as any).LibrarySessionReference.open(event,key,{request:api,notify,chatHref:nativeChatHref})}

export function copySessionReference(field:'session_id'|'transcript_path'|'chat_link',key:string,notify:(text:string)=>void){
 return (window as any).LibrarySessionReference.copyReference(field,key,{request:api,notify,chatHref:nativeChatHref});
}
