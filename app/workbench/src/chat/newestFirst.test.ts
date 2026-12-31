import {expect,it} from 'vitest';
import {firstBatch,firstRendered} from './newestFirst';

it('renders the newest turns of a long chat first',()=>{expect(firstRendered(100,12,false)).toBe(88);});
it('renders a short chat whole',()=>{expect(firstRendered(5,12,false)).toBe(0);});
it('renders every turn while searching or restoring a reading position',()=>{expect(firstRendered(100,12,true)).toBe(0);});
it('draws fewer turns first when they are long, and always at least one',()=>{
 expect(firstBatch(Array(100).fill({text:'short'}))).toBe(12);
 expect(firstBatch(Array(100).fill({text:'x'.repeat(5000)}))).toBe(3);
 expect(firstBatch([{text:'x'.repeat(90000)}])).toBe(1);
 expect(firstBatch([])).toBe(1);
});
