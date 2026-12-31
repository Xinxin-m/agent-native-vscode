import {api,query} from '../api/client';

// Conversations this pane already read, so a reopened chat paints at once while the server is asked again.
const MAX_ENTRY=4_000_000,MAX_TOTAL=8_000_000,MAX_CHATS=40;
const history=new Map<string,{value:any;size:number}>();
let total=0;
function forget(key:string){const held=history.get(key);if(held){history.delete(key);total-=held.size;}}
export function cachedHistory(key:string){
 const held=history.get(key);
 if(held){history.delete(key);history.set(key,held);} // most recently used last
 return held?.value;
}
export function rememberHistory(key:string,value:any){
 forget(key);
 if(!Array.isArray(value?.turns))return;
 const size=JSON.stringify(value).length;
 if(size>MAX_ENTRY)return;
 history.set(key,{value,size});total+=size;
 while(total>MAX_TOTAL||history.size>MAX_CHATS)forget(history.keys().next().value!);
}

const asked=new Map<string,string>(); // key -> the ts_last its transcript was last read ahead for
/** Reads chats she may click next, two at a time. A chat is read again only after its transcript moves on. */
export async function prefetchHistory(nodes:{key:string;ts_last?:string}[],stopped:()=>boolean=()=>false){
 const queue=nodes.filter(node=>!asked.has(node.key)||asked.get(node.key)!==(node.ts_last||''));
 async function next(){
  for(let node=queue.shift();node&&!stopped();node=queue.shift()){
   const {key,ts_last=''}=node;asked.set(key,ts_last);
   try{rememberHistory(key,await api(query('/api/chat',{key}),undefined,AbortSignal.timeout(20_000)))}
   catch{if(asked.get(key)===ts_last)asked.delete(key)}
  }
 }
 await Promise.all([next(),next()]);
}
