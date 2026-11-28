import {api} from '../api/client';
import {createdProjectId} from './chatSelection';

/** Older servers ignore keys; their response has no id, so assign once in a batch. */
export async function createProject(name:string,keys:string[],projects:any[]){
 const result=await api('/api/projects',{action:'create',name,pinned_bottom:true,keys});
 if(typeof result.id==='string'&&result.id)return ''; 
 let id:string;try{id=createdProjectId(result.projects?.projects||[],new Set(projects.map(p=>p.id)),name);}catch{return 'Project created, but its identity could not be confirmed. Refresh before adding conversations.';}
 if(keys.length){try{await api('/api/assign',{keys,project:id});}catch(e){return `Project created, but conversations could not be added: ${e instanceof Error?e.message:String(e)}`;}}
 return '';
}
