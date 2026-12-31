import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {pollWhileVisible} from './client';
let page:EventTarget&{hidden:boolean};
const show=(visible:boolean)=>{page.hidden=!visible;page.dispatchEvent(new Event('visibilitychange'))};
beforeEach(()=>{vi.useFakeTimers();page=Object.assign(new EventTarget(),{hidden:false});vi.stubGlobal('document',page)});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()});
it('asks nothing while hidden and once when shown again',()=>{
 const ask=vi.fn(),stop=pollWhileVisible(ask,5000);
 expect(ask).toHaveBeenCalledTimes(1);
 vi.advanceTimersByTime(10_000);expect(ask).toHaveBeenCalledTimes(3);
 show(false);vi.advanceTimersByTime(600_000);expect(ask).toHaveBeenCalledTimes(3);
 show(true);expect(ask).toHaveBeenCalledTimes(4);
 vi.advanceTimersByTime(5000);expect(ask).toHaveBeenCalledTimes(5);
 stop();show(true);vi.advanceTimersByTime(10_000);expect(ask).toHaveBeenCalledTimes(5);
});
it('keeps asking in a window that is visible but not focused',()=>{
 const ask=vi.fn();vi.stubGlobal('hasFocus',()=>false);const stop=pollWhileVisible(ask,5000);
 vi.advanceTimersByTime(15_000);expect(ask).toHaveBeenCalledTimes(4);stop();
});
