/** Parent project views include descendant conversations without duplicating assignments. */
export function projectMembers(projects:any[],id:string){
 const ids=new Set([id]);let changed=true;
 while(changed){changed=false;for(const p of projects)if(ids.has(p.parent_id)&&!ids.has(p.id)){ids.add(p.id);changed=true;}}
 return ids;
}
export function quietProjectIds(projects:any[],chats:any[],assignments:Record<string,string>,runs:any[],liveSessions:any[],now=Date.now()){
 const active=new Set(runs.filter(run=>['starting','running','waiting','interrupting','waiting_input','waiting_approval','awaiting_input','awaiting_approval'].includes(run.status)).flatMap(run=>[run.key,run.conversation_key]).filter(Boolean));
 for(const session of liveSessions){
  if(session.alive&&!session.process_only&&['running','working','busy'].includes(session.status)&&Number(session.observed_at)>0&&now/1000-Number(session.observed_at)<150&&Number(session.observed_at)<=now/1000+5)active.add(session.chat_key);
 }
 const time=(value:any)=>typeof value==='number'?value*(value<1e12?1000:1):Date.parse(value||'');
 const quiet=new Set<string>();
 for(const project of projects){
  const members=projectMembers(projects,project.id);
  const relevant=chats.filter(chat=>!chat.archived&&members.has(assignments[chat.key]));
  if(relevant.length){
   if(relevant.every(chat=>!active.has(chat.key)&&Number.isFinite(time(chat.ts_last))&&now-time(chat.ts_last)>3*86400000))quiet.add(project.id);
  }else{
   const created=time(project.created_at);
   if(Number.isFinite(created)&&now-created>3*86400000)quiet.add(project.id);
  }
 }
 return quiet;
}
export function projectTree(projects:any[],all:any[],assignments:Record<string,string>,eligibility:any[]=all){
 const rows=projects.map(p=>{const ids=projectMembers(projects,p.id);const chats=all.filter(c=>!c.archived&&ids.has(assignments[c.key]));return {...p,chats,last:chats[0]?.ts_last||'',active:!p.archived&&(!!p.pinned||eligibility.filter(c=>!c.archived&&ids.has(assignments[c.key])).length>=5&&chats.length>0&&Date.now()-Date.parse(chats[0]?.ts_last||'')<7*86400000)};}).sort((a,b)=>(a.position??Infinity)-(b.position??Infinity)||String(b.updated_at||b.last).localeCompare(String(a.updated_at||a.last)));
 const output:any[]=[];const seen=new Set();
 function append(p:any,depth:number){if(seen.has(p.id))return;seen.add(p.id);output.push({...p,depth});for(const child of rows.filter(c=>c.parent_id===p.id))append(child,depth+1);}
 for(const p of rows.filter(p=>!rows.some(parent=>parent.id===p.parent_id)))append(p,0);
 for(const p of rows)append(p,0);
 return output;
}

/** Attach only visible children. Keep totals inclusive, and render each chat once. */
export function projectFolders(rows:any[],assignments:Record<string,string>){
 const roots:any[]=[],parents=new Map<string,any>();
 for(const row of rows){
  const parent=parents.get(row.parent_id);
  const folder={...row,depth:parent?parent.depth+1:0,children:[],direct:row.chats.filter((c:any)=>assignments[c.key]===row.id)};
  (parent?parent.children:roots).push(folder);
  parents.set(row.id,folder);
 }
 return roots;
}
