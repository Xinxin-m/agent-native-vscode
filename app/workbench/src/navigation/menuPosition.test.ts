import {expect,it} from 'vitest';
import {menuPosition} from './menuPosition';
it('positions beside the anchor, flipping at viewport edges',()=>{
 expect(menuPosition(100,80,200,150,800,600)).toEqual({left:100,top:80});
 expect(menuPosition(790,590,200,150,800,600)).toEqual({left:590,top:440});
 expect(menuPosition(2,2,400,500,320,240)).toEqual({left:8,top:8});
});
