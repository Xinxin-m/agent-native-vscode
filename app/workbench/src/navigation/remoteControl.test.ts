import {describe,expect,it} from 'vitest';
import {remoteControlFor,remoteControlRows,identityLabel} from './remoteControl';

const chat={key:'claude-a',source:'claude'};
describe('remote control state of a chat',()=>{
 it('is on while a Library run holds a connected session',()=>{
  const runs=[{id:'r1',key:'claude-a',operation:'remote_control',status:'remote_idle',remote_control:{status:'connected',session_url:'https://claude.ai/code/s'}}];
  expect(remoteControlFor(chat,runs,[])).toEqual({on:true,status:'connected',runId:'r1',url:'https://claude.ai/code/s',owned:true});
 });
 it('is off after that run finished',()=>{
  const runs=[{id:'r1',key:'claude-a',operation:'remote_control',status:'completed',remote_control:{status:'disconnected'}}];
  expect(remoteControlFor(chat,runs,[]).on).toBe(false);
 });
 it('reports a failed attempt with its reason',()=>{
  const runs=[{id:'r2',key:'claude-a',operation:'remote_control',status:'failed',remote_control:{status:'error',error:'Remote Control is unavailable for this Claude account'}}];
  expect(remoteControlFor(chat,runs,[])).toMatchObject({on:false,status:'error',error:'Remote Control is unavailable for this Claude account'});
 });
 it('shows a session started outside Library as on but not switchable here',()=>{
  expect(remoteControlFor(chat,[],[{chat_key:'claude-a',remote_control:'https://claude.ai/code/x'}])).toEqual({on:true,status:'connected',url:'https://claude.ai/code/x',owned:false});
 });
 it('ignores ordinary message runs',()=>{
  expect(remoteControlFor(chat,[{id:'m',key:'claude-a',operation:'message',status:'running'}],[])).toEqual({on:false,status:'disconnected',owned:false});
 });
});

const now=()=>Date.now()/1000;
describe('remote control section rows',()=>{
 const chats=[{key:'claude-a',title:'A',ts_last:'2026-12-04T10:00:00Z'},{key:'claude-b',title:'B',ts_last:'2026-12-04T12:00:00Z'},{key:'claude-c',title:'C',ts_last:'2026-12-04T11:00:00Z'}];
 it('lists Library runs and native sessions on every place, changing and failed first, then newest',()=>{
  const runs=[
   {id:'r1',key:'claude-a',operation:'remote_control',status:'remote_idle',host_id:'sc',remote_control:{status:'connected'},remote_identity:{account_id:'claude-default',email:'y@example.com'}},
   {id:'r2',key:'claude-c',operation:'remote_control',status:'failed',host_id:'mac',remote_control:{status:'error',error:'unavailable'}},
  ];
  const live=[{chat_key:'claude-b',remote_control:'https://claude.ai/code/b',node:'mac',alive:true,observed_at:now(),account_email:'z@example.com'}];
  const rows=remoteControlRows(chats,runs,live);
  expect(rows.map(r=>[r.key,r.place,r.state.status])).toEqual([['claude-c','mac','error'],['claude-b','mac','connected'],['claude-a','sc','connected']]);
  expect(rows[2].state.identity).toEqual({account_id:'claude-default',email:'y@example.com'});
  expect(rows[1].state.owned).toBe(false);
 });
 it('drops a chat once its Remote Control is confirmed off',()=>{
  const runs=[{id:'r1',key:'claude-a',operation:'remote_control',status:'completed',remote_control:{status:'disconnected'}}];
  expect(remoteControlRows(chats,runs,[])).toEqual([]);
 });
 it('keeps a chat while it is disconnecting, even when its process still advertises the bridge',()=>{
  const runs=[{id:'r1',key:'claude-a',operation:'remote_control',status:'remote_idle',remote_control:{status:'disconnecting'}}];
  const live=[{chat_key:'claude-a',remote_control:'https://claude.ai/code/a',node:'mac',alive:true,observed_at:now()}];
  const rows=remoteControlRows(chats,runs,live);
  expect(rows.map(r=>[r.key,r.state.status,r.state.owned])).toEqual([['claude-a','disconnecting',true]]);
 });
 it('ignores stale or dead native sessions and keeps an unindexed one by its link',()=>{
  const live=[{chat_key:'',name:'tmux-x',remote_control:'https://claude.ai/code/x',node:'sc',alive:true,observed_at:now()},{chat_key:'claude-b',remote_control:'https://claude.ai/code/b',alive:true,observed_at:now()-3600},{chat_key:'claude-c',remote_control:'https://claude.ai/code/c',alive:false,observed_at:now()}];
  expect(remoteControlRows(chats,[],live).map(r=>[r.key,r.title,r.place])).toEqual([['https://claude.ai/code/x','tmux-x','sc']]);
 });
});
describe('attached account label',()=>{
 const accounts=[{id:'claude-default',label:'Default',email:'x@example.com'},{id:'claude-y',label:'Work',email:'Y@example.com'}];
 it('names the account whose email the login reports, not the account the run was started with',()=>{
  expect(identityLabel({account_id:'claude-default',email:'y@example.com'},accounts)).toEqual({label:'Work',title:'y@example.com'});
 });
 it('shows the email when no account has it, and says unknown when there is no email',()=>{
  expect(identityLabel({email:'q@example.com'},accounts).label).toBe('q@example.com');
  expect(identityLabel({account_id:'claude-default',email:''},accounts).label).toBe('account unknown');
  expect(identityLabel(undefined,accounts).label).toBe('account unknown');
 });
});

