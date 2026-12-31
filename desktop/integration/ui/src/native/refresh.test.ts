import {expect,it,vi} from 'vitest';
import {createNativeRefresh} from './refresh';

it('keeps polling after a request that is never answered',async()=>{
 let calls=0;
 const send=vi.fn((path:string)=>path!=='/api/state'?Promise.resolve({}):++calls===1?new Promise(()=>{}):Promise.resolve({chats:[],revision:'r1'}));
 const states:unknown[]=[],errors:string[]=[];
 const controller=(createNativeRefresh as any)(send,{state:(value:unknown)=>states.push(value),error:(value:string)=>errors.push(value)},20);
 void controller.refresh();
 await new Promise(resolve=>setTimeout(resolve,60));
 void controller.refresh();
 await new Promise(resolve=>setTimeout(resolve,20));
 expect(states).toHaveLength(1);
 expect(errors).toEqual(['The Library did not answer. Retrying.','']);
});

it('asks for changes only and merges them into the list it holds',async()=>{
 const replies=[{revision:'r1',projects:{p:1},chats:[{key:'a'},{key:'b'}]},{delta:true,since:'r1',revision:'r2',changed:[{key:'c'}],removed:['b'],same:['projects'],state:{views:{a:1}}},
  {delta:true,since:'other',revision:'r3',changed:[],removed:[],state:{}},{revision:'r3',chats:[{key:'d'}]}];
 const asked:any[]=[],states:any[]=[];
 const controller=(createNativeRefresh as any)((path:string,options:any)=>{if(path!=='/api/state')return Promise.resolve({});asked.push([options.since,options.delta]);return Promise.resolve(replies.shift())},
  {state:(value:any)=>states.push(value)});
 for(let i=0;i<4;i++)await controller.refresh(true);
 expect(states).toEqual([{revision:'r1',projects:{p:1},chats:[{key:'a'},{key:'b'}]},{revision:'r2',projects:{p:1},views:{a:1},chats:[{key:'a'},{key:'c'}]},{revision:'r3',chats:[{key:'d'}]}]);
 expect(states[1].chats[0]).toBe(states[0].chats[0]);
 expect(asked).toEqual([[undefined,true],['r1',true],['r2',true],[undefined,true]]);
});
