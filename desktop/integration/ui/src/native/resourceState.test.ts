import {it,expect} from 'vitest';import {pageResource,resourceState,restoredStorage} from './resourceState';
it('pane presets use the current draft provider without changing stable tab identity',()=>{
 const resource={kind:'chat',draftId:'a',meta:{source:'claude'}};
 const result=resourceState(resource,{'library.workbench.conversation.draft:a':JSON.stringify({record:{id:'draft:a',provider:'codex',nativeKey:'codex-b'}})});
 expect(result.draftId).toBe('a');expect(result.meta.source).toBe('codex');expect(result.meta.nativeKey).toBe('codex-b');expect(resource.meta.source).toBe('claude');
});
it('a Files tab restores with the workspace chosen in it',()=>{
 const resource={kind:'files',root_id:'',title:'Files'};
 expect(resourceState(resource,{'library.files.root':JSON.stringify({root_id:'file:///w/a',title:'a'})})).toEqual({kind:'files',root_id:'file:///w/a',title:'a'});
 expect(resourceState(resource,{})).toBe(resource);
});
const PREFIX='library.workbench.conversation.',ALIASES='library.workbench.conversation-aliases';
const raw=(record:any)=>JSON.stringify({version:1,record}),shown=(values:any,key:string)=>JSON.parse(values[PREFIX+'chat:'+key]||'null')?.record;
it('a webview reused for another chat never lends it a record, and an own record found under the source name is renamed',()=>{
 const linked={[PREFIX+'chat:claude-a']:raw({nativeKey:'codex-b',text:'for b',writer:'w'}),[ALIASES]:JSON.stringify({'claude-a':'chat:claude-a','codex-b':'chat:claude-a'}),'library.last-model.claude':'"opus"'};
 const a=shown(restoredStorage({kind:'chat',key:'claude-a'},{},linked,true,7),'claude-a');expect(a).toMatchObject({text:'',conflicts:[{text:'for b',at:7}]});expect(a.nativeKey).toBeUndefined();
 expect(shown(restoredStorage({kind:'chat',key:'claude-a'},{[PREFIX+'chat:claude-a']:raw({text:'',conflicts:[{text:'for b'}]})},linked,true),'claude-a').conflicts).toHaveLength(1);
 expect(restoredStorage({kind:'chat',key:'claude-a'},{},linked)).toEqual({'library.last-model.claude':'"opus"'});
 const b=restoredStorage({kind:'chat',key:'codex-b'},{},linked);expect(shown(b,'codex-b')).toMatchObject({id:'chat:codex-b',text:'for b'});expect(shown(b,'claude-a')).toBeUndefined();expect(b[ALIASES]).toBeUndefined();
 const saved={[PREFIX+'chat:codex-b']:raw({nativeKey:'codex-b',text:'b draft'})},other={[PREFIX+'chat:claude-a']:raw({nativeKey:'claude-a'}),[ALIASES]:JSON.stringify({'claude-a':'chat:claude-a'})};
 expect(shown(restoredStorage({kind:'chat',key:'codex-b'},saved,other),'codex-b').text).toBe('b draft');
});
it('the held copy of a chat wins, and a different saved draft is kept as a saved draft',()=>{
 const name=PREFIX+'chat:codex-b',merge=(a:any,b:any)=>shown(restoredStorage({kind:'chat',key:'codex-b'},{[name]:raw(a)},{[name]:raw(b)},false,7),'codex-b');
 expect(merge({text:'older',writer:'w'},{text:'newest',writer:'w'})).toMatchObject({text:'newest'});expect(merge({text:'older',writer:'w'},{text:'newest',writer:'w'}).conflicts).toBeUndefined();
 expect(merge({text:'mine',writer:'v'},{text:'held',writer:'w'})).toMatchObject({text:'held',conflicts:[{text:'mine',at:7}]});
 for(const resource of [{kind:'chat',draftId:'d'},{kind:'files'}])expect(restoredStorage(resource,{a:'1'},{b:'2'})).toEqual({a:'1',b:'2'});
});
it('a page recreated in another window keeps the linked chat its tab moved to; a tab opened for another chat does not',()=>{
 const boot={id:'p1',resource:{kind:'chat',key:'claude-a',title:'A'}},state={moved:{page:'p1',key:'codex-b'}};
 expect(pageResource(boot,state)).toEqual({kind:'chat',key:'codex-b',title:'A'});
 for(const [page,held] of [[{...boot,id:'p2'},state],[boot,undefined],[boot,{}]] as any)expect(pageResource(page,held)).toBe(boot.resource);
});
