import {expect,it} from 'vitest';
import {submittedMessages} from './sharedRuns';
const run={id:'r',provider:'claude',status:'running',message:'look',created_at:'2026-12-01T10:00:00Z',attachment_records:[{id:'a',mime:'image/png'}]},shot={id:'b',name:'B.png',mime:'image/png'};
it('keeps the files of steered, pending and queued messages with those messages',()=>{
 const steered={seq:2,event:'steered',ts:'2026-12-01T10:00:02Z',data:{message:'look',attachments:[shot]}},plain={seq:3,event:'steered',ts:'2026-12-01T10:00:03Z',data:{message:'more'}};
 const item={id:'q1',text:'',attachments:['b'],files:[shot],created_at:'2026-12-01T10:00:04Z'},delivered={seq:4,event:'queue',ts:'2026-12-01T10:00:05Z',data:{change:{action:'delivered',state:'delivered',item_id:'q1',item}}};
 const pending:any={runId:'r',requestId:'p',message:'now',attachments:[shot],phase:'sending',sentAt:'2026-12-01T10:00:06Z',cursor:9};
 const messages=submittedMessages([],[],run,[steered,plain,delivered] as any,pending);
 expect(messages.map((m:any)=>[m.operation,m.text,m.attachments,m.queued?.files])).toEqual([
  [undefined,'look',undefined,undefined],['steer','look',[shot],undefined],['steer','more',[],undefined],['queue','',undefined,[shot]],['steer','now',[shot],undefined]]);
});
it('shows a first message that is only an image',()=>{
 expect(submittedMessages([],[],{...run,message:''},[]).map((m:any)=>m.text)).toEqual(['']);
 expect(submittedMessages([],[],{...run,message:'',attachment_records:[]},[])).toEqual([]);
});
