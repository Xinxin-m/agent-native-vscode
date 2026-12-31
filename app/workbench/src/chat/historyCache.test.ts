import {beforeEach,expect,it,vi} from 'vitest';
const api=vi.hoisted(()=>vi.fn());
vi.mock('../api/client',()=>({api,query:(path:string,values:any)=>path+'?key='+values.key}));
const load=()=>import('./historyCache');
const chat=(size:number)=>({turns:[{role:'assistant',text:'x'.repeat(size)}]});
beforeEach(()=>{vi.resetModules();api.mockReset()});

it('keeps a long chat, so a second click does not reload it',async()=>{
 const {cachedHistory,rememberHistory}=await load(),long=chat(1_500_000);
 rememberHistory('long',long);
 expect(cachedHistory('long')).toBe(long);
});
it('stays within its size limit and drops the least recently read chat first',async()=>{
 const {cachedHistory,rememberHistory}=await load();
 for(const key of ['a','b','c'])rememberHistory(key,chat(2_500_000));
 cachedHistory('a');rememberHistory('d',chat(2_500_000));
 expect([...'abcd'].filter(key=>cachedHistory(key))).toEqual(['a','c','d']);
});
it('reads a chat ahead once, again after its transcript moves on, and again after a failed read',async()=>{
 const {cachedHistory,prefetchHistory}=await load();
 api.mockRejectedValueOnce(Error('busy')).mockResolvedValue(chat(1));
 const node={key:'k',ts_last:'1'};
 await prefetchHistory([node]);expect(cachedHistory('k')).toBeUndefined();
 await prefetchHistory([node]);await prefetchHistory([node]);expect(api).toHaveBeenCalledTimes(2);
 expect(cachedHistory('k')).toBeDefined();
 await prefetchHistory([{...node,ts_last:'2'}]);expect(api).toHaveBeenCalledTimes(3);
});
it('stops reading ahead when the tree closes',async()=>{
 const {prefetchHistory}=await load();api.mockResolvedValue(chat(1));
 await prefetchHistory([{key:'a'},{key:'b'}],()=>true);expect(api).not.toHaveBeenCalled();
});
