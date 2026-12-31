import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {createConversationStore} from '../state/conversations';
import {createWaitingSends,passingFailure} from './waitingSend';

const UP={can_execute:true},DOWN={can_execute:false,error:'SSH host check timed out.'};
const message=(text:string,extra:any={})=>({payload:{message:text,operation:'message',provider:'claude',model:'opus',effort:'high',account:'acct-2',host_id:'sc',key:'claude-a',conversation_key:'claude-a',attachments:['file-1'],...extra},text,attachments:[{id:'file-1',name:'f.txt',mime:'text/plain',size:1}]});
function memory(){const data=new Map<string,string>();return {get length(){return data.size},key:(i:number)=>[...data.keys()][i]??null,getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v)}}}
// Two windows share one lock, as navigator.locks does.
function sharedLock(){const tails=new Map<string,Promise<unknown>>();return (name:string,action:()=>Promise<void>)=>{const next=(tails.get(name)||Promise.resolve()).catch(()=>{}).then(action);tails.set(name,next);return next}}

/** One window: its own store and sender over `disk`, answering from `server`. */
function open(disk=memory(),server=fakeServer(),lock=sharedLock(),writer='window-a'){
 const store=createConversationStore(disk,{writerId:writer});
 const sends=createWaitingSends({store,request:server.request as any,probe:server.probe,ingest:()=>{},enqueue:server.enqueue as any,flush:async()=>{},lock});
 return {store,sends,server,disk,lock};
}
function fakeServer(){
 const server={
  health:UP as {can_execute:boolean;error?:string},posts:[] as any[],
  probe:vi.fn(async(_host:string)=>server.health),
  respond:vi.fn(async(body:any):Promise<any>=>({run:{id:'run-'+server.posts.length,key:body.key||'claude-new',provider:'claude'}})),
  request:vi.fn(async(path:string,body?:any)=>{if(path!=='/api/runs')return {run:{key:'claude-new'}};server.posts.push(structuredClone(body));return server.respond(body)}),
  enqueue:vi.fn(async(..._args:any[]):Promise<any>=>({item:{}})),
 };
 return server;
}
const refused=(status:number,error:string,code?:string)=>Object.assign(Error(error),{status,code});
const seconds=(n:number)=>vi.advanceTimersByTimeAsync(n*1000);
beforeEach(()=>{vi.useFakeTimers()});
afterEach(()=>{vi.useRealTimers()});

describe('a message held for an unreachable cluster',()=>{
 it('waits with growing pauses, then sends the original message and settings once',async()=>{
  const {store,sends,server}=open();server.health=DOWN;
  store.patch('chat:a',{text:'run it',attachments:message('').attachments});
  await sends.hold('chat:a',message('run it'));
  expect(store.get('chat:a')).toMatchObject({text:'',attachments:[]});
  expect(store.get('chat:a').waiting).toHaveLength(1);
  await seconds(5);expect(server.probe).toHaveBeenCalledTimes(1);
  await seconds(9);expect(server.probe).toHaveBeenCalledTimes(1);
  await seconds(1);expect(server.probe).toHaveBeenCalledTimes(2);
  expect(server.posts).toEqual([]);
  server.health=UP;await seconds(20);
  await seconds(3600);
  expect(server.posts).toEqual([{...message('run it').payload,request_id:expect.any(String)}]);
  expect(store.get('chat:a').waiting).toBeUndefined();
  expect(store.get('chat:a').sent.map(s=>s.text)).toEqual(['run it']);
 });

 it('returns the message with the reason when the failure will not pass on its own',async()=>{
  const {store,sends,server}=open();
  await sends.hold('chat:a',message('run it'));
  server.health={can_execute:false,error:'SSH authentication failed for this execution host.'};
  await seconds(3600);
  expect(server.probe).toHaveBeenCalledTimes(1);
  expect(server.posts).toEqual([]);
  expect(store.get('chat:a')).toMatchObject({text:'run it',error:'SSH authentication failed for this execution host.',attachments:[{id:'file-1'}]});
  expect(store.get('chat:a').waiting).toBeUndefined();
 });

 it('tells passing reasons from permanent ones',()=>{
  for(const reason of ['SSH host check timed out.','The SSH connection to the execution host timed out.','The execution host refused its SSH connection.','The SC SSH route refused the connection. Retry to check the current allocation.','The SSH connection to the execution host was reset.','The execution host did not answer over the network.','Library did not answer within 20 seconds.','connect ECONNREFUSED 127.0.0.1:8744'])expect(passingFailure(reason),reason).toBe(true);
  for(const reason of ['SSH authentication failed for this execution host.','SSH could not verify the execution host key.','There is no running Slurm allocation for this execution host.','Connector machine identity changed','Cluster connector is not inside an allocated compute node','The selected compute node is no longer in your Slurm allocation.'])expect(passingFailure(reason),reason).toBe(false);
 });

 it('repeats a send that got no answer only under the same request id, and will not cancel it',async()=>{
  const {store,sends,server}=open();
  server.respond.mockRejectedValueOnce(Error('Library timed out. Retry keeps the same request ID.'));
  await sends.hold('chat:a',message('run it'));
  await seconds(5);
  const held=store.get('chat:a').waiting![0];
  sends.cancel('chat:a',held.payload.request_id);
  expect(store.get('chat:a')).toMatchObject({text:'',waiting:[{posted:true}]});
  await seconds(10);
  expect(server.posts.map(p=>p.request_id)).toEqual([held.payload.request_id,held.payload.request_id]);
  expect(store.get('chat:a').waiting).toBeUndefined();
 });

 it('hands a send that failed inside the server to the existing same-request retry',async()=>{
  const {store,sends,server}=open();
  server.respond.mockRejectedValue(refused(500,'internal error'));
  await sends.hold('chat:a',message('run it'));
  await seconds(3600);
  expect(server.posts).toHaveLength(1);
  expect(store.get('chat:a').pending).toMatchObject({text:'run it',payload:{request_id:server.posts[0].request_id}});
  expect(store.get('chat:a').waiting).toBeUndefined();
 });

 it('can be cancelled back into the box, after which nothing is checked',async()=>{
  const {store,sends,server}=open();server.health=DOWN;
  await sends.hold('chat:a',message('run it'));
  store.patch('chat:a',{text:'a newer thought'});
  sends.cancel('chat:a',store.get('chat:a').waiting![0].payload.request_id);
  expect(store.get('chat:a').text).toBe('a newer thought\n\nrun it');
  expect(vi.getTimerCount()).toBe(0);
  await seconds(3600);expect(server.probe).not.toHaveBeenCalled();
 });

 it('is sent after the tab or app is closed and opened again',async()=>{
  const first=open();first.server.health=DOWN;
  await first.sends.hold('chat:a',message('run it'));
  vi.clearAllTimers(); // the page is gone
  const {sends,server,store}=open(first.disk);
  sends.resume(first.disk);
  await seconds(5);
  expect(server.posts.map(p=>p.message)).toEqual(['run it']);
  expect(store.get('chat:a').waiting).toBeUndefined();
 });

 it('is sent by only one of two windows showing the chat, and the other drops its copy of the draft',async()=>{
  const disk=memory(),server=fakeServer(),lock=sharedLock();
  const a=open(disk,server,lock,'window-a'),b=open(disk,server,lock,'window-b');
  server.health=DOWN;
  a.store.patch('chat:a',{text:'run it'});
  b.store.get('chat:a');
  await a.sends.hold('chat:a',message('run it'));
  b.store.receive('chat:a',JSON.parse(disk.getItem('library.workbench.conversation.chat:a')!));
  expect(b.store.get('chat:a')).toMatchObject({text:'',conflicts:[]});
  b.sends.watch('chat:a');
  server.health=UP;await seconds(3600);
  expect(server.posts).toHaveLength(1);
 });

 it('shares one check per host between chats and runs no timer when nothing waits',async()=>{
  const {sends,server}=open();server.health=DOWN;
  expect(vi.getTimerCount()).toBe(0);
  await sends.hold('chat:a',message('one'));
  await sends.hold('chat:b',message('two',{key:'claude-b'}));
  expect(vi.getTimerCount()).toBe(1);
  await seconds(5);
  expect(server.probe).toHaveBeenCalledTimes(1);
  server.health=UP;await seconds(10);
  expect(server.posts.map(p=>p.message).sort()).toEqual(['one','two']);
  expect(vi.getTimerCount()).toBe(0);
 });

 it('leaves a new draft alone and sends a second message after the first, queued behind its turn',async()=>{
  const {store,sends,server}=open();server.health=DOWN;
  await sends.hold('chat:a',message('first'));
  await sends.hold('chat:a',message('second'));
  store.patch('chat:a',{text:'still typing'});
  server.respond.mockImplementationOnce(async()=>({run:{id:'run-1',key:'claude-a'}})).mockRejectedValueOnce(refused(409,'busy','session_busy'));
  server.health=UP;await seconds(5);
  expect(server.posts.map(p=>p.message)).toEqual(['first','second']);
  expect(server.enqueue).toHaveBeenCalledWith('enqueue',expect.objectContaining({key:'claude-a',message:'second',request_id:server.posts[1].request_id}));
  expect(store.get('chat:a')).toMatchObject({text:'still typing'});
  expect(store.get('chat:a').waiting).toBeUndefined();
 });

 it('keeps two messages for a new chat in one conversation',async()=>{
  const {sends,server}=open();server.health=DOWN;
  const fresh={key:undefined,conversation_key:undefined,new:{tool:'claude',cwd:'/w',host_id:'sc'}};
  await sends.hold('draft:n',message('first',fresh));
  await sends.hold('draft:n',message('second',fresh));
  server.health=UP;await seconds(5);
  expect(server.posts[1]).toMatchObject({message:'second',key:'claude-new'});
  expect(server.posts[1].new).toBeUndefined();
 });
});
