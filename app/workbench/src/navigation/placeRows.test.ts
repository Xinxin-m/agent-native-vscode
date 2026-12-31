import {describe,expect,it} from 'vitest';
import {placeRows,localProfileForEmail,placeProblem,placeFromHost} from './accountRows';

const mac=[{id:'claude-default',tool:'claude',label:'Default',email:'r@example.com',logged_in:true},{id:'claude-acme',tool:'claude',label:'',email:'x@example.com',logged_in:true},{id:'claude-old',tool:'claude',label:'Old',email:'o@example.com',logged_in:false,previously_used:true},{id:'claude-broken',tool:'claude',label:'Broken',email:'b@example.com',logged_in:true,error:'usage unavailable: credential lookup failed'}];
const sc={id:'sc',label:'Compute cluster',accounts:[{id:'claude-default',tool:'claude',label:'claude-default',email:'x@example.com',logged_in:true},{id:'claude-solo',tool:'claude',label:'Solo',email:'s@example.com',logged_in:true},{id:'claude-off',tool:'claude',label:'Off',logged_in:false},{id:'codex-default',tool:'codex',email:'x@example.com',logged_in:true}]};
const places=[{id:'mac',label:'This Mac',accounts:null},sc];
const tags=(rows:any[],key:string)=>rows.find(r=>r.key===key).tags.map((t:any)=>[t.place.id,t.state]);

describe('account rows by identity with one tag per place',()=>{
 const rows=placeRows('claude',mac,places,[{status:'running',account_id:'claude-default',host_id:'sc'},{status:'completed',account_id:'claude-default',host_id:'mac'}]);
 it('joins a cluster account to the Mac account with the same email, never by name',()=>{
  expect(tags(rows,'claude-acme')).toEqual([['mac','signed-in'],['sc','active']]);
  expect(tags(rows,'claude-default')).toEqual([['mac','signed-in'],['sc','signed-out']]);
 });
 it('offers Mac sign-in for a cluster-only account with a verified email',()=>{
  expect(tags(rows,'sc:claude-solo')).toEqual([['mac','signed-out'],['sc','signed-in']]);
  expect(tags(rows,'sc:claude-off')).toEqual([['sc','signed-out']]);
  expect(rows.some(r=>r.key==='sc:codex-default')).toBe(false);
 });
 it('marks expired or unreadable credentials for attention and counts running chats as active',()=>{
  expect(tags(rows,'claude-old')[0]).toEqual(['mac','attention']);
  expect(tags(rows,'claude-broken')[0]).toEqual(['mac','attention']);
  expect(rows.find(r=>r.key==='claude-acme')!.tags[1].title).toBe('In use by 1 running chat');
 });
 it('does not call a Mac account signed out at a place whose signed-in login has no readable email',()=>{
  const codex=placeRows('codex',[{id:'codex-default',tool:'codex',email:'x@example.com',logged_in:true}],[places[0],{id:'sc',label:'Compute cluster',accounts:[{id:'codex-default',tool:'codex',logged_in:true}]}],[]);
  expect(tags(codex,'codex-default')).toEqual([['mac','signed-in'],['sc','unchecked']]);
  expect(tags(codex,'sc:codex-default')).toEqual([['sc','signed-in']]);
 });
 it('gives two Mac slots with the same email the same cluster tag, matched within one provider only',()=>{
  const codexMac=[{id:'codex-default',tool:'codex',email:'x@example.com',logged_in:true},{id:'codex-third',tool:'codex',email:'x@example.com',logged_in:true}];
  const rows=placeRows('codex',codexMac,places,[]);
  expect(tags(rows,'codex-default')).toEqual([['mac','signed-in'],['sc','signed-in']]);
  expect(tags(rows,'codex-third')).toEqual([['mac','signed-in'],['sc','signed-in']]);
  const claudeOnly=placeRows('codex',codexMac.slice(0,1),[places[0],{id:'sc',label:'Compute cluster',accounts:[{id:'claude-default',tool:'claude',email:'x@example.com',logged_in:true}]}],[]);
  expect(tags(claudeOnly,'codex-default')).toEqual([['mac','signed-in'],['sc','signed-out']]);
 });
 it('names an unreadable Mac login truthfully and offers sign-in again',()=>{
  expect(rows.find(r=>r.key==='claude-broken')!.tags[0].title).toBe('Signed in, but Library cannot read this login. Sign in again.');
 });
 it('says sign-in is unknown at a place that is not connected',()=>{
  const offline=placeRows('claude',mac.slice(0,1),[places[0],{id:'sc',label:'Compute cluster',accounts:null}],[]);
  expect(tags(offline,'claude-default')).toEqual([['mac','signed-in'],['sc','unchecked']]);
 });
});
describe('a remote place while its check is in flight',()=>{
 const host={id:'sc',label:'Compute cluster',accounts:[{id:'claude-default',tool:'claude',email:'x@example.com',logged_in:true}]};
 it('keeps the last known accounts from the hosts list instead of calling the place not connected',()=>{
  const place=placeFromHost(host,{hostId:'sc',phase:'checking'});
  expect(tags(placeRows('claude',mac.slice(1,2),[places[0],place],[]),'claude-acme')).toEqual([['mac','signed-in'],['sc','signed-in']]);
 });
 it('does not call an account signed out while the place has logins whose sign-in is not checked yet',()=>{
  const unchecked=placeFromHost({id:'sc',label:'Compute cluster',accounts:[{id:'claude-default',tool:'claude',logged_in:null}]},{hostId:'sc',phase:'checking'});
  const tag=placeRows('claude',mac.slice(0,1),[places[0],unchecked],[])[0].tags[1];
  expect([tag.state,tag.title]).toEqual(['unchecked','Checking…']);
 });
 it('shows a dashed Checking tag on first load and not connected only once a check returned it',()=>{
  const first=placeFromHost({id:'sc',label:'Compute cluster'},{hostId:'sc',phase:'checking'});
  const tag=placeRows('claude',mac.slice(1,2),[places[0],first],[])[0].tags[1];
  expect([tag.state,tag.title]).toEqual(['unchecked','Checking…']);
  const down=placeFromHost(host,{hostId:'sc',phase:'unavailable',error:'timeout'});
  expect(placeRows('claude',mac.slice(1,2),[places[0],down],[])[0].tags[1].title).toBe('Compute cluster is not connected, so sign-in there is unknown');
 });
 it('uses the finished check once it settles',()=>{
  const ready=placeFromHost(host,{hostId:'sc',phase:'ready',host:{...host,accounts:[{id:'claude-default',tool:'claude',email:'x@example.com',logged_in:false}]}});
  expect(tags(placeRows('claude',mac.slice(1,2),[places[0],ready],[]),'claude-acme')).toEqual([['mac','signed-in'],['sc','signed-out']]);
 });
});
describe('remote place problem line',()=>{
 it('names one signed-out account, counts several, and is empty when all is well',()=>{
  expect(placeProblem('Compute cluster','unavailable',[])).toBe('Compute cluster: not connected');
  expect(placeProblem('Compute cluster','ready',[{id:'codex-default',logged_in:false}])).toBe('Compute cluster: codex-default signed out');
  expect(placeProblem('Compute cluster','ready',[{id:'a',logged_in:false},{id:'b',label:'B',logged_in:false}])).toBe('Compute cluster: 2 accounts signed out');
  expect(placeProblem('Compute cluster','ready',[{id:'a',logged_in:true},{id:'c',logged_in:false,disabled:true}])).toBe('');
 });
});

describe('signing in to the same account on another host',()=>{
 it('groups the same verified identity from two remote hosts and offers Mac sign-in once',()=>{
  const partner={id:'second-mac',label:'Second Mac',accounts:[{id:'claude-default',tool:'claude',email:'S@example.com',logged_in:true}]};
  const rows=placeRows('claude',mac,[...places,partner],[]);
  expect(tags(rows,'sc:claude-solo')).toEqual([['mac','signed-out'],['sc','signed-in'],['second-mac','signed-in']]);
  expect(rows.some(r=>r.key==='second-mac:claude-default')).toBe(false);
 });
 it('reuses an isolated profile that is hidden as a duplicate of a different account',()=>{
  const duplicate={id:'claude-email-profile',tool:'claude',label:'s@example.com',email:'r@example.com',logged_in:true,duplicate_of:'claude-default'};
  const rows=placeRows('claude',mac,places,[],[...mac,duplicate]);
  const tag=rows.find(r=>r.key==='sc:claude-solo')?.tags[0];
  expect([tag?.state,tag?.account.id]).toEqual(['signed-out',duplicate.id]);
  expect(localProfileForEmail('claude','s@example.com',[{...duplicate,duplicate_of:undefined}])).toBeUndefined();
 });
 it('reuses the saved profile for a matching pending email and never uses the global login by label',()=>{
  const pending={id:'claude-pending',tool:'claude',label:'Account 2',expected_email:'s@example.com',logged_in:false};
  const global={id:'claude-default',tool:'claude',label:'s@example.com',is_default:true,logged_in:false};
  expect(localProfileForEmail('claude','S@example.com',[global,pending])).toBe(pending);
 });
});
