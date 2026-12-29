import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {defaultPermission,permissionChoices,runRules} from './permissions';
import {PermissionRow} from './PermissionRow';

const claude=['ask','edits','auto','plan','full'],codex=['ask','auto','full','read'];
describe('permission choices',()=>{
 it('offers only what this server can run',()=>{
  expect(permissionChoices('claude',claude).map(c=>c.name)).toEqual(['Ask me','Accept edits','Auto','Plan','Full access']);
  expect(permissionChoices('codex',codex).map(c=>c.name)).toEqual(['Ask me','Auto','Full access','Read only']);
  expect(permissionChoices('claude',['ask','later']).map(c=>c.id)).toEqual(['ask']);
  expect(permissionChoices('claude',undefined)).toEqual([]);
 });
 it('uses the default from Settings, except where a folder has its own approval rule',()=>{
  const config={default_permissions:{claude:'auto',codex:'plan'},workspace_rules:[{path:'/w/strict/',auto_approve_tools:false},{path:'/w/other',agent_questions:'ask'}]};
  expect(['/w','/w/strict','/w/strict/a','/w/strictly','/w/other'].map(cwd=>defaultPermission(config,'claude',cwd))).toEqual(['auto','','','auto','auto']);
  expect(defaultPermission(config,'codex','/w')).toBe('');
  expect(defaultPermission(undefined,'claude','/w')).toBe('');
 });
 it('leaves a ~ folder to the server when folders have rules',()=>{
  const rules={default_permissions:{claude:'full'},workspace_rules:[{path:'/w/strict',auto_approve_tools:false}]};
  expect(defaultPermission(rules,'claude','~/strict')).toBe('');
  expect(defaultPermission({...rules,workspace_rules:[]},'claude','~/strict')).toBe('full');
 });
 it('reads the rules a run is really under from its newest record or event',()=>{
  const change=(seq:number,permissions:string,message='')=>({seq,event:'permissions',data:{permissions,permissions_choice:'auto',message}});
  const run={permissions:'auto',permissions_choice:'auto',last_seq:4};
  expect(runRules({run,events:[]})).toEqual({permissions:'auto',permissions_choice:'auto',message:''});
  expect(runRules({run,events:[change(5,'ask','Claude asks you now: off')]})).toEqual({permissions:'ask',permissions_choice:'auto',message:'Claude asks you now: off'});
  expect(runRules({run:{...run,permissions:'full',permissions_choice:'full',last_seq:6},events:[change(5,'ask','old'),change(6,'full')]})).toEqual({permissions:'full',permissions_choice:'full',message:''});
  expect(runRules({run:{status:'running'},events:[]})).toBeUndefined();
 });
 it('shows Default only while nothing is chosen',()=>{
  const row=(value:string)=>renderToStaticMarkup(<PermissionRow choices={permissionChoices('claude',claude)} value={value} disabled={false} onChange={()=>{}}/>);
  expect(row('')).toContain('Default');
  expect(row('auto')).not.toContain('Default');
  expect(row('auto')).toContain('A safety check stops risky steps.');
 });
});
