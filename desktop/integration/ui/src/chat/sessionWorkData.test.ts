import {describe, expect, it} from 'vitest';
import {mentionedFiles, sessionFiles, sessionTasks} from './sessionWorkData';

describe('session work evidence', () => {
 it('uses the latest session plan, including an explicit cleared plan', () => {
  const saved = [{id:'1',title:'Review',status:'todo'}];
  expect(sessionTasks([], saved)).toEqual(saved);
  expect(sessionTasks([{event:'task_plan',seq:3,data:{tasks:[]}}], saved)).toEqual([]);
 });

 it('lists indexed and successfully edited files once', () => {
  expect(sessionFiles([{path:'./report.md'}], [
   {event:'tool',seq:1,data:{id:'a',name:'Write',input:{file_path:'/unit/report.md'}}},
   {event:'tool_result',seq:2,data:{tool_use_id:'a'}},
   {event:'tool',seq:3,data:{id:'b',name:'Edit',input:{file_path:'failed.md'}}},
   {event:'tool_result',seq:4,data:{tool_use_id:'b',is_error:true}},
   {event:'file_change',seq:5,data:{status:'completed',changes:[{path:'data.csv'}]}},
  ], '/unit')).toEqual(['/unit/data.csv','/unit/report.md']);
 });
});

it('finds referenced notebooks without edits and keeps URLs out',()=>{
 const saved=[{text:'See /Users/example/src/a.ts:23. and \x60./notes.md\x60'}, {text:'[Jupyter](http://localhost/lab/tree/a.ipynb) [Download](/Users/example/Example%20Group/report/a.ipynb)'}];
 expect(mentionedFiles(saved,'[again](/Users/example/Example%20Group/report/a.ipynb) \x60.ipynb\x60','/project')).toEqual(['/Users/example/Example Group/report/a.ipynb','/Users/example/src/a.ts','/project/notes.md']);
});
