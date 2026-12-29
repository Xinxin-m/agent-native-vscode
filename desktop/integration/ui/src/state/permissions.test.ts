import {expect,it} from 'vitest';
import {createConversationStore} from './conversations';
it('sends a retry with the permissions the menu shows now, under the same request',()=>{
 const store=createConversationStore();store.patch('c',{text:'hello'});
 const first=store.prepare('c',{message:'hello',provider:'claude',permissions:'auto'});
 const stricter=store.prepare('c',{message:'ignored',provider:'claude',permissions:'ask'});
 expect(stricter).toEqual({...first,permissions:'ask'});
 expect(store.get('c').pending?.payload).toEqual(stricter);
 expect(store.prepare('c',{message:'ignored',provider:'codex',permissions:'read'})).toEqual(stricter);
 const unset=store.prepare('c',{message:'ignored',provider:'claude'});
 expect(unset).toEqual({message:'hello',provider:'claude',request_id:first.request_id});
});
it('drops a choice when the chat moves to the other provider, which has its own',()=>{
 const store=createConversationStore();store.patch('c',{provider:'claude'});store.patch('c',{permissions:'ask',permissionsSeen:'r:ask'});
 expect(store.hydrate('c',{provider:'claude',model:'opus'}).permissions).toBe('ask');
 expect(store.hydrate('c',{provider:'codex'})).toMatchObject({permissions:'',permissionsSeen:''});
});
