import {describe,it,expect} from 'vitest';
import {executionDefaults} from './helpers';
describe('account follows its provider',()=>{
 it('a reloaded Claude chat does not put its Claude account on a conversation switched to Codex',()=>{
  const switched={provider:'codex',account:'',executionOverrides:{provider:true,account:false}};
  expect(executionDefaults(switched,{provider:'claude',account:'claude-a',cwd:'/w'}).account).toBeUndefined();
 });
 it('the chat account still applies while the provider is unchanged',()=>{
  expect(executionDefaults({provider:'claude',account:''},{provider:'claude',account:'claude-a'}).account).toBe('claude-a');
  expect(executionDefaults({provider:'codex',account:''},{account:'codex-a'}).account).toBe('codex-a');
 });
});
