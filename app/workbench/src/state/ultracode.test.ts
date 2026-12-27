import {it,expect} from 'vitest';
import {createConversationStore} from './conversations';
it('a retry keeps its request ID and follows the Ultracode switch as it is now',()=>{
 const store=createConversationStore(),send=(provider='claude')=>store.prepare('x',{message:'hi',provider,ultracode:true});
 store.get('x',{ultracode:true});const first=send();expect(first.ultracode).toBe(true);expect(send()).toBe(first);
 store.patch('x',{ultracode:false});const off=send();expect(off.ultracode).toBeUndefined();expect(off.request_id).toBe(first.request_id);
 store.patch('x',{ultracode:true});expect(send()).toMatchObject({ultracode:true,request_id:first.request_id});
});
