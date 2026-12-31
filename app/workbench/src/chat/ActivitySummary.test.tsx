import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ActivitySummary} from './ActivitySummary';
const text=(node:any)=>renderToStaticMarkup(node).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
it('shows when a finished chat ended and only the running time of a working one',()=>{
 const ended=Date.now()-2*86400000;
 expect(text(<ActivitySummary phase="Finished" active={false} elapsed="2m 14s" endedAt={ended}/>)).toBe('Finished 2 days ago ran 2m 14s');
 expect(renderToStaticMarkup(<ActivitySummary phase="Finished" active={false} endedAt={ended}/>)).toContain('title="'+new Date(ended).toLocaleString()+'"');
 expect(text(<ActivitySummary phase="Thinking" active startedAt={Date.now()-5000}/>)).toBe('Thinking 5s');
});
