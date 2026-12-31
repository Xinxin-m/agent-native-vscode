import {describe,it,expect} from 'vitest';
import {chatModels,chatProvider,matchesChatFilters} from './chats';

describe('conversation filters',()=>{
 const chat={key:'claude-123',source:'claude',model_main:'claude-fable-5-0',models:{'claude-opus-4-6':3},node:'mac+sc',account_id:'a'};
 it('lists actual models without repeating the main model',()=>expect(chatModels({...chat,models:{...chat.models,'claude-fable-5-0':1}})).toEqual(['claude-fable-5-0','claude-opus-4-6']));
 it('matches provider, actual model, and location together',()=>{
  expect(matchesChatFilters(chat,{provider:'claude',model:'claude-opus-4-6',host:'sc'})).toBe(true);
  expect(matchesChatFilters(chat,{provider:'claude',model:'gpt-5',host:'sc'})).toBe(false);
  expect(matchesChatFilters(chat,{provider:'codex',model:'',host:''})).toBe(false);
 });
 it('falls back to the key for provider and does not invent models',()=>{
  expect(chatProvider({key:'codex-123'})).toBe('codex');
  expect(chatModels({key:'codex-123'})).toEqual([]);
 });
});
