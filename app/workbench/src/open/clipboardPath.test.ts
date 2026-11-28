import {expect,it} from 'vitest';
import {linkClipboardText} from './links';

it('writes the literal folder or file path without editor coordinates',()=>{
 const path='/Users/example/Projects/Audio/Voice Assets';
 expect(linkClipboardText({kind:'file',host_id:'mac',path})).toBe(path);
 expect(linkClipboardText({kind:'file',host_id:'sc',path:'/cluster/report.pdf',page:12,line:5,anchor:'methods'})).toBe('/cluster/report.pdf');
});

it('copies actual web URLs and never substitutes a Workbench URL for a file ID',()=>{
 const url='https://example.com/report?q=5';
 expect(linkClipboardText({kind:'url',url})).toBe(url);
 expect(linkClipboardText({kind:'file',file_id:'id-only'})).toBe('');
});
