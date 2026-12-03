import {describe,expect,it} from 'vitest';
import './composerMarkdown.js';
const cm=(globalThis as any).LibraryComposerMarkdown;
const run=(v:string,at=v.length)=>{const e=cm.continueList(v,at,at);return e&&v.slice(0,e.from)+e.insert+v.slice(e.to)};

describe('continueList',()=>{
 it('continues a bullet with the same character',()=>{expect(run('- one')).toBe('- one\n- ');expect(run('* one')).toBe('* one\n* ')});
 it('numbers up by one and keeps indentation',()=>{expect(run('1. a')).toBe('1. a\n2. ');expect(run('  9) a')).toBe('  9) a\n  10) ')});
 it('splits an item at the caret',()=>{expect(run('- ab',3)).toBe('- a\n- b')});
 it('ends the list on an empty item',()=>{expect(run('- a\n- ')).toBe('- a\n');expect(run('1. a\n2. ')).toBe('1. a\n')});
 it('continues a task item with an unchecked box',()=>{expect(run('- [x] done')).toBe('- [x] done\n- [ ] ')});
 it('leaves other lines, markers without a space, and code fences alone',()=>{expect(run('hello')).toBeNull();expect(run('-5 degrees')).toBeNull();expect(run('```\n- a')).toBeNull();expect(run('**bold**')).toBeNull()});
 it('renumbers later siblings of the same list in the same edit',()=>{
  expect(run('1. a\n2. b\n3. c',4)).toBe('1. a\n2. \n3. b\n4. c');
  expect(run('1. a\n   - x\n2. b',4)).toBe('1. a\n2. \n   - x\n3. b');
  expect(run('1. a\n2. b\n\n9. other',4)).toBe('1. a\n2. \n3. b\n\n9. other');
  expect(run('1. a\n   1. n\n2. b',4)).toBe('1. a\n2. \n   1. n\n3. b');
 });
 it('leaves a selection and a caret inside the marker alone',()=>{expect(cm.continueList('- ab',2,4)).toBeNull();expect(run('- ab',1)).toBeNull()});
});

describe('caret after a renumbering edit',()=>{it('lands after the new marker',()=>{const e=cm.continueList('1. a\n2. b',4,4);expect(e.selStart).toBe(4+'\n2. '.length)})});

describe('shiftList',()=>{
 it('indents and outdents bullets and numbers',()=>{
  expect(cm.shiftList('- a',3,3,false).insert).toBe('  - a');
  expect(cm.shiftList('1. a',4,4,false).insert).toBe('   1. a');
  expect(cm.shiftList('  - a',5,5,true).insert).toBe('- a');
  expect(cm.shiftList('- a',3,3,true)).toBeNull();
  expect(cm.shiftList('plain',5,5,false)).toBeNull();
 });
 it('keeps the caret on the same character',()=>{const e=cm.shiftList('- ab',3,3,false);expect([e.selStart,e.selEnd]).toEqual([5,5])});
});

describe('highlight',()=>{
 const text=(html:string)=>html.replace(/<[^>]+>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
 it('keeps every source character, so the layers stay aligned',()=>{
  for(const s of ['# T\n- **b** and *i* `c`\n> q\n```\ncode **x**\n```\n1. <b>&','snake_case_name','a * b * c','中文 **加粗** 列表\n- 项目\n'])expect(text(cm.highlight(s)).replace(/ $/,'')).toBe(s.replace(/\n$/,'\n'));
 });
 it('styles bold, italic, code, heading, quote, list marker and fences',()=>{
  const h=cm.highlight('# T\n- **b** *i* `c`\n> q\n```\n**x**\n```');
  for(const c of ['md-h','md-b','md-i','md-c','md-q','md-fence','md-mark'])expect(h).toContain(c);
  expect(h).not.toContain('<span class="md-b">x');
 });
 it('does not style snake_case or spaced asterisks',()=>{expect(cm.highlight('snake_case_name')).not.toContain('md-i');expect(cm.highlight('a * b * c')).not.toContain('md-i')});
  it('mirror metrics cover kerning, ligatures, features, stretch and wrapping',()=>{const copied:Record<string,string>={},mirror={style:new Proxy({},{set:(_,k:string,v)=>{copied[k]=v;return true}})};(globalThis as any).getComputedStyle=()=>new Proxy({},{get:(_,k:string)=>'v-'+k});cm.sync(mirror,{offsetLeft:0,clientLeft:0,offsetTop:0,clientTop:0,clientWidth:1,clientHeight:1,scrollTop:0,scrollLeft:0});for(const k of ['fontKerning','fontVariantLigatures','fontFeatureSettings','wordBreak','overflowWrap','fontStretch'])expect(copied[k]).toBe('v-'+k)});
 it('escapes HTML',()=>{expect(cm.highlight('<img onerror=x>')).not.toContain('<img')});
});
