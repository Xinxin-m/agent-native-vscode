// Chats shown inside another chat's pane (the agent tree). A native pane asks the server only about its own
// chat, so it must also ask about these, or they never learn that their transcript changed.
const shown=new Map<string,number>();
export const watchedChats=()=>[...shown.keys()];
export function watchChat(key:string){
 shown.set(key,(shown.get(key)||0)+1);
 return()=>{const left=(shown.get(key)||0)-1;if(left>0)shown.set(key,left);else shown.delete(key)};
}
