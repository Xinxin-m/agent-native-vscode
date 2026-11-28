import {describe,it,expect,vi,beforeEach} from 'vitest';
import {createProject} from './projectCreate';
import {api} from '../api/client';
vi.mock('../api/client',()=>({api:vi.fn()}));
const call=vi.mocked(api);
beforeEach(()=>call.mockReset());
describe('project creation compatibility',()=>{
 it('uses the atomic response without a second write',async()=>{call.mockResolvedValueOnce({id:'p'});expect(await createProject('P',['c'],[])).toBe('');expect(call).toHaveBeenCalledTimes(1);expect(call).toHaveBeenCalledWith('/api/projects',{action:'create',name:'P',pinned_bottom:true,keys:['c']});});
 it('assigns conversations in one batch on an older server',async()=>{call.mockResolvedValueOnce({projects:{projects:[{id:'p',name:'P'}]}}).mockResolvedValueOnce({ok:true});expect(await createProject('P',['a','b'],[])).toBe('');expect(call).toHaveBeenLastCalledWith('/api/assign',{keys:['a','b'],project:'p'});});
 it('reports a failed fallback without inviting duplicate creation',async()=>{call.mockResolvedValueOnce({projects:{projects:[{id:'p',name:'P'}]}}).mockRejectedValueOnce(Error('offline'));expect(await createProject('P',['a'],[])).toContain('Project created, but conversations could not be added: offline');});
});
