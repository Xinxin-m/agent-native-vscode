import {afterEach,expect,it,vi} from 'vitest';
const api=vi.hoisted(()=>vi.fn());
vi.mock('../api/client',()=>({api,query:(path:string)=>path}));
// Run the store's subscription directly, without a component.
vi.mock('react',()=>({useCallback:(fn:any)=>fn,useSyncExternalStore:(subscribe:any,read:any)=>{(globalThis as any).stop=subscribe(()=>{});return read()}}));
import {ingestRun,useRun} from './runs';
afterEach(()=>{(globalThis as any).stop?.();vi.useRealTimers();vi.unstubAllGlobals()});
it('a finished chat clears its connection notice by itself once the server answers again',async()=>{
 vi.useFakeTimers();vi.stubGlobal('localStorage',{getItem:()=>null,setItem(){},removeItem(){}});
 ingestRun({id:'r',status:'completed'});
 api.mockRejectedValueOnce(Error('Library did not answer within 20 seconds.')).mockResolvedValue({run:{id:'r',status:'completed'},events:[]});
 useRun('r');await vi.advanceTimersByTimeAsync(0);
 const first=(globalThis as any).stop,state=()=>{const s=useRun('r');(globalThis as any).stop();return s};
 expect(state().error).toContain('did not answer');
 await vi.advanceTimersByTimeAsync(10_000);expect(state().error).toBeUndefined();
 const calls=api.mock.calls.length;await vi.advanceTimersByTimeAsync(60_000);expect(api.mock.calls.length).toBe(calls); // no further polling once it is read
 first();
});
