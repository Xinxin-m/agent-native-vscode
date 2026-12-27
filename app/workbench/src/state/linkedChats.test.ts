import {describe,it,expect} from 'vitest';
import {conversationIdentity as identity,conversations,hasUnsent} from './conversations';
import {findOpenChat} from './workspace';
const chat=(key:string)=>({kind:'chat',key}) as any;
describe('chats linked by a model switch',()=>{
 it('gives the source chat its own record while the switched tab keeps its own',()=>{
  const id=identity(chat('claude-a'));conversations.get(id,{nativeKey:'claude-a'});conversations.patch(id,{nativeKey:'codex-b',nativeProvider:'codex',text:'for b'});
  expect(identity(chat('codex-b'))).toBe(id);const source=identity(chat('claude-a'));expect(source).not.toBe(id);
  expect(conversations.get(source,{nativeKey:'claude-a'}).text).toBe('');expect(identity(chat('claude-a'))).toBe(source);
  const panels=[{params:{resource:chat('codex-b')}}];expect(findOpenChat(panels,chat('claude-a'))).toBeUndefined();expect(findOpenChat(panels,chat('codex-b'))).toBe(panels[0]);
 });
 it('keeps chains apart, and a chat started as a draft opens on its own after the draft tab moved on',()=>{
  const a=identity(chat('claude-1'));for(const key of ['claude-1','codex-2','claude-3'])conversations.patch(a,{nativeKey:key});
  expect(identity(chat('claude-3'))).toBe(a);expect(new Set(['claude-1','codex-2','claude-3'].map(key=>identity(chat(key)))).size).toBe(3);
  const draft=identity({kind:'chat',draftId:'d'} as any);conversations.patch(draft,{nativeKey:'claude-7'});expect(identity(chat('claude-7'))).toBe(draft);
  conversations.patch(draft,{nativeKey:'codex-8'});expect(identity(chat('codex-8'))).toBe(draft);expect(identity(chat('claude-7'))).toBe('chat:claude-7');
 });
 it('returns a linked chat to its own record when the switch was refused, and reports unsent content',()=>{
  const own=identity(chat('codex-x'));conversations.get(own,{nativeKey:'codex-x'});conversations.patch(own,{text:'typed in x'});expect(hasUnsent(own)).toBe(true);
  const source=identity(chat('claude-s'));conversations.patch(source,{nativeKey:'codex-x'});conversations.hydrate(source,{nativeKey:'claude-s'});
  expect(identity(chat('codex-x'))).toBe(own);expect(conversations.get(own).text).toBe('typed in x');expect(identity(chat('claude-s'))).toBe(source);expect(hasUnsent(source)).toBe(false);
 });
});
