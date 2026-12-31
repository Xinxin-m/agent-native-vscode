"use strict";
// The last chat list, saved in the extension's private storage so the side bar can show it before the server answers.
// It is only ever displayed: the server's first answer replaces all of it, and nothing merges into it.
const fs=require('node:fs'),path=require('node:path');
const VERSION=1,MAX_CHATS=3000,MAX_AGE=14*86400000,MAX_BYTES=8*1024*1024;
// What a side bar row and the chat it opens need. Running and failed marks go stale at once, so they are left out.
const FIELDS=['key','id','source','title','ts_last','cwd','node','host_id','execution_host','account_id','model_main','sidebar_model_label','models','project_id','root_key','conversation_key','sidebar_visible','archived','flagged','unseen','seen_at'];
const newest=(a,b)=>String(b.ts_last||'').localeCompare(String(a.ts_last||''));
function slim(state){
 const chats=state.chats.filter(chat=>chat.sidebar_visible===true).sort((a,b)=>Number(!!b.flagged)-Number(!!a.flagged)||newest(a,b)).slice(0,MAX_CHATS)
  .map(chat=>Object.fromEntries(FIELDS.filter(field=>chat[field]!=null).map(field=>[field,chat[field]])));
 const kept=new Set(chats.map(chat=>chat.key)),prune=map=>map&&Object.fromEntries(Object.entries(map).filter(([key])=>kept.has(key)));
 const {projects,assignments,stored_assignments,dissolved}=state.projects||{};
 return {chats,projects:{projects:projects||[],assignments:prune(assignments)||{},stored_assignments:prune(stored_assignments),dissolved},config:{sidebar_list:state.config?.sidebar_list}};
}
const valid=(saved,base,now)=>saved?.version===VERSION&&saved.base===base&&saved.saved_at<=now&&now-saved.saved_at<MAX_AGE
 &&Array.isArray(saved.chats)&&saved.chats.length>0&&saved.chats.every(chat=>typeof chat?.key==='string'&&typeof chat.title==='string')
 &&Array.isArray(saved.projects?.projects)&&typeof saved.projects.assignments==='object';
function createChatListCache(folder,{now=Date.now,every=30000}={}){
 const file=path.join(folder,'chat-list.json');let pending,tasks,timer,last=0;
 function load(base){
  try{
   if(fs.statSync(file).size>MAX_BYTES)return;
   const saved=JSON.parse(fs.readFileSync(file,'utf8'));
   if(!valid(saved,base,now()))return;
   tasks??=saved.tasks;return saved;
  }catch{} // No saved list, or one that cannot be read: the side bar waits for the server as before.
 }
 function flush(){
  clearTimeout(timer);timer=undefined;if(!pending)return;
  const {base,state}=pending;pending=undefined;last=now();
  const temporary=`${file}.${process.pid}.tmp`;
  try{
   fs.mkdirSync(folder,{recursive:true});
   fs.writeFileSync(temporary,JSON.stringify({version:VERSION,base,saved_at:last,...slim(state),tasks}),{mode:0o600});
   fs.renameSync(temporary,file);
  }catch(error){console.error('The chat list could not be saved:',error.message);try{fs.rmSync(temporary,{force:true})}catch{}}
 }
 /** Saves soon after the first list of a window, then at most once per `every`. */
 function update(base,state){
  if(!Array.isArray(state?.chats))return;
  pending={base,state};
  if(!timer){timer=setTimeout(flush,Math.max(2000,last+every-now()));timer.unref?.()}
 }
 function updateTasks(value){if(Array.isArray(value?.managed_projects))tasks={managed_projects:value.managed_projects,project_aliases:value.project_aliases}}
 return {load,update,updateTasks,flush};
}
module.exports={createChatListCache};
