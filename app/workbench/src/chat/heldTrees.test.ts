import {expect,it} from 'vitest';
import {heldTree,rememberTree} from './heldTrees';

it('holds the last good tree and never an error or an empty one',()=>{
 const tree={key:'root',nodes:[{key:'root'}]};
 rememberTree('root',tree);expect(heldTree('root')).toBe(tree);
 rememberTree('root',{error:'Session not found',nodes:[]});expect(heldTree('root')).toBeNull();
});
