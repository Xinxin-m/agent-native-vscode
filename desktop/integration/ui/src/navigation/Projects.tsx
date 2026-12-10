import {useMemo,useState} from 'react';
import {ArrowUpRight,LayoutGrid,X} from 'lucide-react';
import {useTaskIndex} from '../chat/taskIndex';
import {CommandCenter} from './CommandCenter';
import {directoryProjects} from './directoryScope';
import {WorkspaceSelector,useWorkspaceScope} from './WorkspaceSelector';
import {relativeDate} from './Sidebar';
import './directories.css';

export function Projects({data,open}:any){
 const [selected,setSelected]=useState('');
 const [query,setQuery]=useState('');
 const [sort,setSort]=useState('date');
 const {roots,choice}=useWorkspaceScope();
 const ledger=useTaskIndex(true);
 const projects=useMemo(()=>{
  const index=ledger.data;
  if(!index)return [];
  const aliases=index.project_aliases||{};
  const stored=data?.projects?.stored_assignments||data?.projects?.assignments||{};
  const assignments=Object.fromEntries(Object.entries(stored).map(([key,id])=>[key,aliases[String(id)]||String(id)]));
  return directoryProjects(index.managed_projects||[],data?.chats||[],assignments,{roots,choice});
 },[data,ledger.data,roots,choice]);
 const rows=projects.filter(row=>row.name.toLowerCase().includes(query.trim().toLowerCase()));
 if(sort==='name')rows.sort((a,b)=>a.name.localeCompare(b.name));
 const current=projects.find(row=>row.id===selected);
 return <main className="project-directory"><div className="directory-inner">
  <h1>Projects</h1>
  <div className="directory-controls"><input aria-label="Search projects" placeholder="Search projects" value={query} onChange={e=>setQuery(e.target.value)}/>
   <WorkspaceSelector label="Projects workspace" className="directory-workspace"/>
   <select aria-label="Sort projects" value={sort} onChange={e=>setSort(e.target.value)}><option value="date">Recent activity</option><option value="name">Name</option></select>
  </div>
  {current&&<section className="directory-project-work" aria-label={current.name+' work'}><header><strong>{current.name}</strong><button type="button" aria-label="Close project canvas" onClick={()=>setSelected('')}><X size={15}/></button></header><CommandCenter mapProject={current.id}/></section>}
  <div className="directory-results">{rows.map(row=><details className="directory-project" key={row.id}>
   <summary><span className="directory-title">{row.name}</span><span className="directory-meta">{row.chats.length} {row.chats.length===1?'chat':'chats'}</span></summary>
   <div className="directory-actions"><button type="button" onClick={()=>setSelected(row.id)}><LayoutGrid size={14}/>Project canvas</button>
    <button type="button" onClick={()=>open({kind:'project-map',project_id:row.id,title:row.name})}><ArrowUpRight size={14}/>Open map in pane</button></div>
   <div className="directory-children">{row.chats.map(chat=><button className="directory-chat" key={chat.key} onClick={()=>open({kind:'chat',key:chat.key,title:chat.title,meta:chat})}>
    <span>{chat.title}</span><small>{relativeDate(chat.ts_last)}</small></button>)}</div>
  </details>)}</div>
  {!rows.length&&<p className="directory-empty">{ledger.failed?'Project registry unavailable.':ledger.data?'No matching projects.':'Loading projects…'}</p>}
 </div></main>;
}
