const PREFIX='library.workbench.conversation.',ALIASES='library.workbench.conversation-aliases';
const parse=(raw:any)=>{try{return JSON.parse(raw)}catch{return null}};
// The record that belongs to chat `key`: a tab that switched model stores the linked chat's record under the source chat's name.
function ownRecord(key:string,values:Record<string,string>){
 for(const id of [(parse(values[ALIASES])||{})[key],'chat:'+key]){const record=id&&parse(values[PREFIX+id])?.record;if(record&&(!record.nativeKey||record.nativeKey===key))return {name:PREFIX+id,record};}
 return undefined;
}
// A reused or restored webview still holds its earlier state. It wins for this chat's own record, because it is the newest;
// a different unsent draft in the saved copy is kept as a saved draft. Records of other chats never stand in for this one.
export function restoredStorage(resource:any,saved:Record<string,string>={},held:Record<string,string>={},recreated=false,now=Date.now()):Record<string,string>{
 const values:Record<string,string>={...saved,...held};if(resource?.kind!=='chat'||!resource.key)return values;
 const key=resource.key,name=PREFIX+'chat:'+key,mine=ownRecord(key,held),theirs=ownRecord(key,saved);
 delete values[name];if(mine)delete values[mine.name];
 let record=mine?.record||theirs?.record;
 const keep=(draft:any,source:string)=>{if(!(draft?.text||draft?.attachments?.length)||draft.text===record?.text||record?.conflicts?.some((c:any)=>c.text===draft.text))return;record={text:'',attachments:[],revision:0,...record,conflicts:[...(record?.conflicts||[]),{text:draft.text||'',attachments:draft.attachments||[],at:now,source}]};};
 if(mine&&theirs&&mine.record.writer!==theirs.record.writer)keep(theirs.record,'Earlier unsent draft of this chat.');
 // A page recreated while its tab was being handed to a linked chat still holds that chat's text.
 const other=recreated&&!mine?parse(held[PREFIX+((parse(held[ALIASES])||{})[key]||'chat:'+key)])?.record:undefined;
 if(other?.nativeKey&&other.nativeKey!==key)for(const draft of [...(other.conflicts||[]),other])keep(draft,draft.source||'Unsent draft from a linked chat.');
 if(record)values[name]=JSON.stringify({version:1,record:{...record,id:'chat:'+key}});
 const aliases=Object.entries({...parse(saved[ALIASES]),...parse(held[ALIASES])}).filter(([chat,id])=>chat!==key&&PREFIX+id!==name&&PREFIX+id!==mine?.name);
 if(aliases.length)values[ALIASES]=JSON.stringify(Object.fromEntries(aliases));else delete values[ALIASES];
 return values;
}
// Moving a tab to another window recreates its webview from the original page. `moved` remembers that this page already
// belongs to a linked chat; a tab opened for another chat gets a new page ID, so it is not affected.
export function pageResource(boot:any,state:any){return state?.moved?.page===boot.id&&boot.resource?.key?{...boot.resource,key:state.moved.key}:boot.resource;}
export function resourceState(resource:any,storage:Record<string,string>){
 if(resource?.kind==='files'){try{const chosen=JSON.parse(storage['library.files.root']||'null');if(chosen)return {...resource,root_id:chosen.root_id,title:chosen.title};}catch{}return resource;}
 if(resource?.kind!=='chat')return resource;
 // After a model switch the tab keeps its record's first name; the alias of its chat still finds it.
 const alias=(parse(storage[ALIASES])||{})[resource.key];
 for(const [key,value] of Object.entries(storage)){
  if(!key.startsWith('library.workbench.conversation.'))continue;
  try{const record=JSON.parse(value)?.record;
   const matches=resource.draftId?record?.id==='draft:'+resource.draftId:record?.nativeKey===resource.key||record?.id===(alias||'chat:'+resource.key);
   if(matches&&['claude','codex'].includes(record?.provider))return {...resource,meta:{...resource.meta,source:record.provider,nativeKey:record.nativeKey}};
  }catch{}
 }
 return resource;
}
