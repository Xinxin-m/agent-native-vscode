import {describe,it,expect} from 'vitest';
import {projectTree,projectMembers} from './projectTree';
describe('project hierarchy',()=>{
 it('aggregates children and keeps a distinct child project',()=>{const projects=[{id:'parent',name:'Applications',pinned:true},{id:'child',parent_id:'parent',name:'Application'}];const tree=projectTree(projects,[{key:'a',ts_last:'2026-11-15'}],{a:'child'});expect(tree.map(p=>[p.id,p.depth,p.chats.length])).toEqual([['parent',0,1],['child',1,1]]);});
 it('keeps explicitly bottom-placed projects in creation order after existing projects',()=>{const projects=[{id:'old',name:'Old'},{id:'new1',name:'New 1',pinned_bottom:true},{id:'new2',name:'New 2',pinned_bottom:true}];const chats=[{key:'c2',ts_last:'2026-11-28'},{key:'c1',ts_last:'2026-11-27'},{key:'old',ts_last:'2026-11-01'}];expect(projectTree(projects,chats,{c2:'new2',c1:'new1',old:'old'}).map(p=>p.id)).toEqual(['old','new1','new2']);});
 it('bounds malformed cycles',()=>expect([...projectMembers([{id:'a',parent_id:'b'},{id:'b',parent_id:'a'}],'a')]).toEqual(['a','b']));
});

describe('workspace-scoped project activity',()=>{
 it('orders and dates projects by selected-workspace chats while retaining global eligibility',()=>{
  const now=Date.now(),stamp=(days:number)=>new Date(now-days*86400000).toISOString();
  const projects=[{id:'a',name:'A'},{id:'b',name:'B'}],assignments:any={};
  const library=['a','b'].flatMap(id=>Array.from({length:5},(_,i)=>{const key=id+i;assignments[key]=id;return {key,ts_last:stamp(i===0?(id==='a'?10:1):0)};}));
  const scoped=[library.find(c=>c.key==='b0')!,library.find(c=>c.key==='a0')!];
  const result=projectTree(projects,scoped,assignments,library);
  expect(result.map(p=>p.id)).toEqual(['b','a']);expect(result[0].chats).toHaveLength(1);expect(result[0].active).toBe(true);expect(result[1].active).toBe(false);expect(result[1].last).toBe(stamp(10));
 });
});
