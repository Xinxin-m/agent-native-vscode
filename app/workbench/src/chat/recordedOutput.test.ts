import {expect,it} from 'vitest';
import {displayedTurnText,unrecordedOutput} from './recordedOutput';

it('replaces the flat aggregate with authoritative commentary and final turns',()=>{
 const turns=[{role:'user',text:'go'},{role:'assistant',channel:'commentary',text:'Checking.'},{role:'assistant',channel:'final',text:'Done.'}];
 expect(unrecordedOutput(turns,'Checking.\n\nDone.')).toBe('');
 expect(unrecordedOutput(turns,'Checking.Done.')).toBe('');
 expect(unrecordedOutput(turns,'new unfinished output')).toBe('new unfinished output');
 expect(unrecordedOutput([...turns,{role:'user',text:'next'}],'Done.')).toBe('Done.');
});

it('filters old thread routing, keeps research questions, and reconciles recorded text',()=>{
 const note='Thread question (0123abcd): Choose a folder. 1. Archive 2. Keep.';
 const newThread='New-thread question (deadbeef): File under an existing thread?';
 const answer='The first estimate is ready.\n\nWhat drives the effect?';
 const raw=answer+'\n\n'+note+'\n'+newThread;
 const saved={role:'assistant',text:raw};
 expect(displayedTurnText(saved).trim()).toBe(answer);
 expect(displayedTurnText({role:'user',text:raw})).toBe(raw);
 expect(unrecordedOutput([saved],answer)).toBe('');
 expect(unrecordedOutput([{role:'assistant',text:answer}],raw)).toBe('');
 expect(unrecordedOutput([],raw).trim()).toBe(answer);
 expect(unrecordedOutput([],note)).toBe('');
});
