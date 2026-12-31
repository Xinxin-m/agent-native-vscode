import {expect,test} from 'vitest';
import {loadSavedChats,slim,valid} from './savedChats';
const now=Date.parse('2026-12-31T10:00:00Z');
const chat=(key:string,extra={})=>({key,title:'Chat '+key,sidebar_visible:true,ts_last:'2026-12-31T09:00:00Z',first_prompt:'private text',live_status:'working',...extra});
const state={chats:[chat('a'),chat('child',{sidebar_visible:false}),chat('f',{flagged:true,ts_last:'2026-01-01'})],projects:{projects:[{id:'p'}],assignments:{a:'p',child:'p'}},config:{sidebar_list:'recent',user_context:'private'}};
test('keeps side bar rows only, flagged first, without prompts, settings or running marks',()=>{
 const saved:any=slim(state,{managed_projects:[]},now);
 expect(saved.chats.map((c:any)=>c.key)).toEqual(['f','a']);expect(saved.projects.assignments).toEqual({a:'p'});expect(saved.saved_at).toBe(now);
 for(const word of ['child','private','working'])expect(JSON.stringify(saved)).not.toContain(word);
});
test('ignores an old, future, other-version or broken list',()=>{
 const saved:any=slim(state,undefined,now);
 expect(valid(saved,now)).toBe(true);
 for(const [bad,at] of [[saved,now+15*86400000],[saved,now-1],[{...saved,version:0},now],[{...saved,chats:[{key:'a'}]},now],[{...saved,projects:null},now],[undefined,now]])expect(valid(bad,at as number)).toBeFalsy();
});
test('a browser without storage waits for the server',async()=>{expect(await loadSavedChats()).toBeUndefined()});
