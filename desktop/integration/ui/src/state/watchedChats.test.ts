import {expect,it} from 'vitest';
import {watchChat,watchedChats} from './watchedChats';

it('lists a chat shown inside another pane until its last view closes',()=>{
 const first=watchChat('child'),second=watchChat('child');
 expect(watchedChats()).toEqual(['child']);
 first();expect(watchedChats()).toEqual(['child']);
 second();expect(watchedChats()).toEqual([]);
});
