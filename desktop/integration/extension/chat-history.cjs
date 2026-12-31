"use strict";
// Conversations this window already read, so a chat whose tab was closed paints at once when it is opened again.
// The view still asks the server right after; only a chat's first opening waits for the answer.
const CHAT='/api/chat?',MAX_ENTRY=4_000_000,MAX_TOTAL=24_000_000,MAX_CHATS=40,EARLY=10_000;
const keyOf=path=>path.startsWith(CHAT)?new URLSearchParams(path.slice(CHAT.length)).get('key'):null;
function createChatHistory(read,{now=Date.now}={}){
 const held=new Map(),early=new Map();let total=0;
 function forget(key){total-=held.get(key)?.size||0;held.delete(key)}
 async function load(path){
  const value=await read(path),key=keyOf(path);forget(key);
  const size=Array.isArray(value?.turns)?JSON.stringify(value).length:Infinity;
  if(size<=MAX_ENTRY){held.set(key,{value,size});total+=size;while(total>MAX_TOTAL||held.size>MAX_CHATS)forget(held.keys().next().value)}
  return value;
 }
 /** Starts reading while the view is still loading its code; returns what is held from an earlier opening. */
 function opening(key){
  const reply=load(CHAT+new URLSearchParams({key}));reply.catch(()=>{});early.set(key,{reply,at:now()});
  return held.get(key)?.value;
 }
 function request(path){
  const key=keyOf(path),started=early.get(key);early.delete(key);
  return started&&now()-started.at<EARLY?started.reply:load(path);
 }
 return {opening,request,forget,owns:path=>Boolean(keyOf(path))};
}
module.exports={createChatHistory};
