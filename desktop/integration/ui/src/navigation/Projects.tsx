import {ProjectWork} from '../chat/ProjectWork';
import {LayoutGrid,X} from 'lucide-react';
import React,{useMemo,useState} from "react";
import {api} from "../api/client";
import {directoryProjects} from "./directoryScope";
import {WorkspaceSelector,useWorkspaceScope} from "./WorkspaceSelector";
import {relativeDate} from "./Sidebar";
import "./directories.css";
import {Plus} from "lucide-react";
import {RenameDialog} from "./RenameDialog";
import {CreateProject} from "./CreateProject";
import {uniqueChats,isRootChat} from "./chats";
import {ProjectSuggestions} from "./ProjectSuggestions";
export function Projects({data,runs=[],open,refresh,notify=()=>{}}:any){
 const [workProject,setWorkProject]=useState('');
 const [creating,setCreating]=useState(false),[renaming,setRenaming]=useState<any>(null);
 const [q,setQ]=useState(""),[scope,setScope]=useState("all"),[sort,setSort]=useState("order");
 const {roots,choice}=useWorkspaceScope();
 const scoped=useMemo(()=>directoryProjects(data?.projects?.projects||[],data?.chats||[],data?.projects?.assignments||{},{roots,choice}),[data,roots,choice]);
 const needle=q.trim().toLowerCase();
 const rows=scoped.filter(p=>(scope==="all"||(scope==="archived"?p.archived:!p.archived))&&p.name.toLowerCase().includes(needle));
 const current=rows.find(p=>p.id===workProject);
 if(sort==="date")rows.sort((a,b)=>String(b.last).localeCompare(String(a.last))||a.name.localeCompare(b.name));
 if(sort==="name")rows.sort((a,b)=>a.name.localeCompare(b.name));
 return <main className="project-directory"><div className="directory-inner"><div className="directory-title-row"><h1>Projects</h1><button className="directory-create" aria-label="Create new project" title="Create new project" onClick={()=>setCreating(true)}><Plus size={18}/></button></div><div className="directory-controls"><input aria-label="Search projects" placeholder="Search projects" value={q} onChange={e=>setQ(e.target.value)}/><WorkspaceSelector label="Projects workspace" className="directory-workspace"/></div><ProjectSuggestions refresh={refresh} notify={notify}/><div className="directory-filter-row"><div className="directory-tabs">{["all","active","archived"].map(s=><button onClick={()=>setScope(s)} aria-pressed={scope===s} key={s}>{s[0].toUpperCase()+s.slice(1)}</button>)}</div><select aria-label="Sort projects" value={sort} onChange={e=>setSort(e.target.value)}><option value="order">Project order</option><option value="date">Recent activity</option><option value="name">Name</option></select></div>{current&&<section className="directory-project-work" aria-label={current.name+' work'}><header><strong>{current.name}</strong><button type="button" aria-label="Close project canvas" title="Close project canvas" onClick={()=>setWorkProject('')}><X size={15}/></button></header><ProjectWork chats={(data?.chats||[]).filter((chat:any)=>data?.projects?.assignments?.[chat.key]===current.id)} runs={runs} open={chat=>open({kind:'chat',key:chat.key,title:chat.title,meta:chat})}/></section>}<div className="directory-results">{rows.map((p:any)=><details className="directory-project" key={p.id}><summary><span className="directory-title">{p.name}</span><span className="directory-meta">{p.chats.length} {p.chats.length===1?"chat":"chats"} · {p.last?relativeDate(p.last):"No activity"}</span></summary><div className="directory-actions">{p.archived===true&&<button onClick={async()=>{try{await api("/api/project_catalog",{action:"restore",id:p.id});try{await refresh();notify("Project restored.");}catch{notify("Project restored, but refresh failed.");}}catch(e){notify(e instanceof Error?e.message:String(e));}}}>Restore project</button>}<button onClick={()=>setRenaming(p)}>Rename project</button><button onClick={async()=>{try{await api("/api/project_catalog",{action:p.pinned?"unpin":"pin",id:p.id});await refresh();}catch(e){notify(e instanceof Error?e.message:String(e));}}}>{p.pinned?"Unpin project":"Pin project"}</button><button type="button" title="Show project canvas" onClick={()=>setWorkProject(p.id)}><LayoutGrid size={14}/> Project canvas</button><button onClick={()=>open({kind:"project-map",project_id:p.id,projectId:p.id,title:p.name})}>Open project map</button></div><div className="directory-children">{p.chats.map((c:any)=><button className="directory-chat" key={c.key} onClick={()=>open({kind:"chat",key:c.key,title:c.title,meta:c})}><span>{c.title}</span><small>{relativeDate(c.ts_last)}</small></button>)}</div></details>)}{!rows.length&&<p className="directory-empty">No matching projects.</p>}</div></div>{renaming&&<RenameDialog kind="project" item={renaming} onClose={()=>setRenaming(null)} refresh={refresh} notify={notify}/>} {creating&&<CreateProject chats={uniqueChats(data?.chats||[]).filter((c:any)=>isRootChat(c)&&!c.automation).sort((a:any,b:any)=>String(b.ts_last).localeCompare(String(a.ts_last)))} projects={data?.projects?.projects||[]} onClose={()=>setCreating(false)} refresh={refresh} notify={notify}/>}</main>;
}
