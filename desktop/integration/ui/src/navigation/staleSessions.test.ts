import {describe,expect,it} from 'vitest';
import {historyRows,staleSessionRows} from './CommandCenterHistory';
import type {TaskIndex} from '../chat/taskIndex';

const now=Date.parse('2026-12-13T12:00:00Z');
const old=new Date(now-5*24*60*60*1000).toISOString();
const index={tasks:[
 {id:'a',title:'Render deck',status:'doing',session_key:'s1',project_id:'p',updated_at:old,session_stale:true},
 {id:'b',title:'Check figures',status:'todo',session_key:'s1',project_id:'p',updated_at:old,session_stale:true},
 {id:'c',title:'Other project',status:'todo',session_key:'s2',project_id:'q',updated_at:old,session_stale:true},
],registered_threads:[],stale_sessions:[
 {session_key:'s1',session_title:'Deck session',project_id:'p',idle_since:old,task_ids:['a','b']},
 {session_key:'s2',session_title:'Q session',project_id:'q',idle_since:old,task_ids:['c']},
]} as unknown as TaskIndex;

describe('Close all stale',()=>{
 it('lists each stale session once and keeps its rows out of the other History groups',()=>{
  const inP=(id?:string)=>id==='p';
  expect(staleSessionRows(index,new Map([['p','Project P']]),inP).map(row=>[row.key,row.title,row.project,row.count])).toEqual([['s1','Deck session','Project P',2]]);
  expect(historyRows(index,new Map(),()=>true,now)).toEqual([]);
 });
});
