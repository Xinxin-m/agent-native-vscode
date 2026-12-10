import {describe,expect,it} from 'vitest';
import {quietProjectIds} from './projectTree';

const now=Date.parse('2026-12-06T20:00:00Z');
const projects=[{id:'parent',created_at:'2026-01-01T00:00:00Z'},{id:'child',parent_id:'parent'},{id:'old'},{id:'unknown'}];
const chats=[{key:'recent',ts_last:'2026-12-03T20:00:00Z'},{key:'older',ts_last:'2026-12-03T19:59:59Z'}];
const assignments={recent:'child',older:'old'};

describe('quiet projects',()=>{
 it('retains recent children and their parents and hides work older than three days',()=>{
  expect([...quietProjectIds(projects,chats,assignments,[],[],now)]).toEqual(['old']);
 });
 it('keeps a project with a running chat visible despite an old timestamp',()=>{
  expect([...quietProjectIds(projects,chats,assignments,[{key:'other',conversation_key:'older',status:'running'}],[],now)]).toEqual([]);
 });
 it('keeps a project with a verified live session visible',()=>{
  const live=[{chat_key:'older',alive:true,status:'working',observed_at:now/1000}];
  expect([...quietProjectIds(projects,chats,assignments,[],live,now)]).toEqual([]);
 });
 it('preserves projects when activity time is unknown',()=>{
  expect([...quietProjectIds([{id:'x'}],[{key:'c'}],{c:'x'},[],[],now)]).toEqual([]);
 });
 it('does not count a stale live observation as current activity',()=>{
  const live=[{chat_key:'older',alive:true,status:'working',observed_at:now/1000-151}];
  expect([...quietProjectIds(projects,chats,assignments,[],live,now)]).toEqual(['old']);
 });
});
