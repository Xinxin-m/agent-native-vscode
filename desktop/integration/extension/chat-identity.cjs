'use strict';
// A model switch starts a new linked chat inside the same tab. These helpers keep each chat's saved state under its own
// name, so the source chat stays reachable and every unsent draft stays with the chat it was typed in.
// ui/src/native/resourceState.ts applies the same naming to the state a webview still holds.
const PREFIX='library.workbench.conversation.',ALIASES='library.workbench.conversation-aliases';
const parse=raw=>{try{return JSON.parse(raw)}catch{return null}};
const nativeChatKey=value=>typeof value==='string'&&/^(claude|codex)-[\w.:-]{1,200}$/.test(value);
const nameOf=key=>PREFIX+'chat:'+key;
function find(key,values){const name=PREFIX+((parse(values?.[ALIASES])||{})[key]||'chat:'+key);return {name,record:parse(values?.[name])?.record};}
// The linked chat that the saved state of `key` shows instead, if any.
function linkedKey(key,values){const {record}=find(key,values);return nativeChatKey(record?.nativeKey)&&record.nativeKey!==key?record.nativeKey:undefined;}
// Something the user typed or sent that is not in a transcript yet.
function hasUserContent(values){return Object.entries(values||{}).some(([name,raw])=>{if(!name.startsWith(PREFIX))return false;const r=parse(raw)?.record;return Boolean(r&&(r.text||r.attachments?.length||r.pending||r.remotePending||r.steering||r.conflicts?.length||Object.values(r.answerDrafts||{}).some(Boolean)));});}
function withoutAliases(values,name){const next={...values},map=Object.entries(parse(next[ALIASES])||{}).filter(([,id])=>PREFIX+id!==name);if(map.length)next[ALIASES]=JSON.stringify(Object.fromEntries(map));else delete next[ALIASES];return next;}
// Stores the record of `key` as 'chat:<key>'. A tab that switched model keeps using the source chat's name while it is open.
function named(key,values={}){
 const {name,record}=find(key,values);if(!record||name===nameOf(key)||record.nativeKey&&record.nativeKey!==key)return values;
 const next=withoutAliases(values,name);delete next[name];next[nameOf(key)]=JSON.stringify({version:1,record:{...record,id:'chat:'+key}});return next;
}
// Separates the saved state of `key` from a linked chat's. `linked` moves to that chat when it is free: not open in a tab
// and without unsent content. Otherwise its text is offered under the source chat's saved drafts, never in its composer.
function splitStorage(key,values={},isFree=()=>true,now=Date.now()){
 const linked=linkedKey(key,values);if(!linked)return {values:named(key,values)};
 const {name,record}=find(key,values),own=withoutAliases(values,name);delete own[name];
 if(isFree(linked))return {values:own,linked:{key:linked,values:named(linked,{...values,[ALIASES]:JSON.stringify({[linked]:name.slice(PREFIX.length)})})}};
 const conflicts=[...(record.conflicts||[]),...(record.text||record.attachments?.length?[{text:record.text||'',attachments:record.attachments||[],at:now,source:'Unsent draft from a linked chat.'}]:[])];
 if(conflicts.length)own[nameOf(key)]=JSON.stringify({version:1,record:{id:'chat:'+key,text:'',attachments:[],revision:record.revision||0,conflicts}});
 return {values:own};
}
module.exports={splitStorage,named,linkedKey,hasUserContent,nativeChatKey};
