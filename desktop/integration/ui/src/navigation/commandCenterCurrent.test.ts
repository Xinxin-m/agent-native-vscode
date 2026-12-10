import {describe,expect,it} from 'vitest';
import {taskIsCurrent,taskIsTerminal,historyRows} from './CommandCenterHistory';
import {orderCanvasProjects} from './ProjectThreadTree';
import type {IndexedTask,TaskIndex} from '../chat/taskIndex';

const now=Date.parse('2026-12-07T12:00:00Z');
const task=(overrides:Partial<IndexedTask>):IndexedTask=>({id:'t1',title:'Task',status:'todo',...overrides});

describe('Command Center age rules',()=>{
 it('keeps activity within 72 hours and sends older or unknown open tasks to History without changing status',()=>{
  const fresh=task({updated_at:new Date(now-72*60*60*1000+1).toISOString()});
  const old=task({id:'old',status:'blocked',updated_at:new Date(now-72*60*60*1000-1).toISOString()});
  const unknown=task({id:'unknown'});
  expect(taskIsCurrent(fresh,now)).toBe(true);expect(taskIsCurrent(old,now)).toBe(false);expect(taskIsCurrent(unknown,now)).toBe(false);
  const index={tasks:[fresh,old,unknown],registered_threads:[]} as TaskIndex;
  const rows=historyRows(index,new Map(),()=>true,now);
  expect(rows.map(row=>[row.task?.id,row.status,row.at])).toEqual([['old','Blocked',now-72*60*60*1000-1],['unknown','To do',undefined]]);
 });
 it('keeps verified live and explicitly scheduled work current, while terminal work is immediately History',()=>{
  expect(taskIsCurrent(task({live:true}),now)).toBe(true);
  expect(taskIsCurrent(task({activity:'scheduled'}),now)).toBe(true);
  const done=task({id:'done',status:'done'});expect(taskIsTerminal(done)).toBe(true);
  expect(historyRows({tasks:[done],registered_threads:[]} as TaskIndex,new Map(),()=>true,now)[0].group).toBe('completed');
 });
});

describe('Canvas project sorting',()=>{
 it('places meaningful projects first, keeps recency within priority, and moves Misc and Ops last by default',()=>{
  const rows=orderCanvasProjects([
   {id:'personal-ops',name:'Misc and Ops',threads:[],updatedAt:now},
   {id:'research-old',name:'Research',threads:[],updatedAt:now-100},
   {id:'research-new',name:'Trading Research',threads:[],updatedAt:now},
  ]);
  expect(rows.map(row=>row.id)).toEqual(['research-new','research-old','personal-ops']);
 });
 it('preserves manual sibling positions and parent hierarchy',()=>{
  const rows=orderCanvasProjects([
   {id:'b',name:'Research B',threads:[],position:2},
   {id:'a',name:'Research A',threads:[],position:1},
   {id:'ops',name:'Ops',threads:[],position:3},
   {id:'child',name:'Child',parentId:'a',threads:[]},
  ]);
  expect(rows.map(row=>row.id)).toEqual(['a','child','b','ops']);
 });
});
