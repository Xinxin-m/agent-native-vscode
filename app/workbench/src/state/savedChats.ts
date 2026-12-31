// The last chat list, saved in this browser so the side bar can show it before the server answers.
// Twin of the extension's chat-list-cache.cjs. It is only ever displayed: the server's first answer replaces all of it.
// IndexedDB, not localStorage, because drafts live there and share its 5 MB.
const VERSION=1,MAX_CHATS=3000,MAX_AGE=14*86400000,EVERY=30000;
// What a side bar row and the chat it opens need. Running and failed marks go stale at once, so they are left out.
const FIELDS=['key','id','source','title','ts_last','cwd','node','host_id','execution_host','account_id','model_main','sidebar_model_label','models','project_id','root_key','conversation_key','sidebar_visible','archived','flagged','unseen','seen_at'];
const newest=(a:any,b:any)=>String(b.ts_last||'').localeCompare(String(a.ts_last||''));
export function slim(state:any,tasks:any,now=Date.now()){
 const chats=state.chats.filter((chat:any)=>chat.sidebar_visible===true).sort((a:any,b:any)=>Number(!!b.flagged)-Number(!!a.flagged)||newest(a,b)).slice(0,MAX_CHATS)
  .map((chat:any)=>Object.fromEntries(FIELDS.filter(field=>chat[field]!=null).map(field=>[field,chat[field]])));
 const kept=new Set(chats.map((chat:any)=>chat.key)),prune=(map:any)=>map&&Object.fromEntries(Object.entries(map).filter(([key])=>kept.has(key)));
 const {projects,assignments,stored_assignments,dissolved}=state.projects||{};
 return {version:VERSION,saved_at:now,chats,projects:{projects:projects||[],assignments:prune(assignments)||{},stored_assignments:prune(stored_assignments),dissolved},config:{sidebar_list:state.config?.sidebar_list},tasks};
}
export const valid=(saved:any,now=Date.now())=>saved?.version===VERSION&&saved.saved_at<=now&&now-saved.saved_at<MAX_AGE
 &&Array.isArray(saved.chats)&&saved.chats.length>0&&saved.chats.every((chat:any)=>typeof chat?.key==='string'&&typeof chat.title==='string')
 &&Array.isArray(saved.projects?.projects)&&typeof saved.projects.assignments==='object';

const settled=<T,>(request:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
async function store(mode:IDBTransactionMode){
 const open=indexedDB.open('library-chat-list',1);open.onupgradeneeded=()=>open.result.createObjectStore('list');
 return (await settled(open)).transaction('list',mode).objectStore('list');
}
let tasks:any,pending:any,timer:ReturnType<typeof setTimeout>|undefined,last=0;
export async function loadSavedChats(){
 try{const saved:any=await settled((await store('readonly')).get('last'));if(!valid(saved))return;tasks??=saved.tasks;return saved}
 catch{} // No saved list, or one that cannot be read: the side bar waits for the server as before.
}
async function write(){
 timer=undefined;last=Date.now();const state=pending;pending=undefined;
 try{await settled((await store('readwrite')).put(slim(state,tasks),'last'))}catch(error){console.error('The chat list could not be saved:',error)}
}
/** Saves soon after the first list of a page, then at most once every 30 seconds. */
export function saveChats(state:any){
 if(!Array.isArray(state?.chats))return;
 pending=state;timer??=setTimeout(write,Math.max(2000,last+EVERY-Date.now()));
}
export function saveTasks(value:any){if(Array.isArray(value?.managed_projects))tasks={managed_projects:value.managed_projects,project_aliases:value.project_aliases}}
