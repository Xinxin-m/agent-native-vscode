import {describe,it,expect,vi,afterEach} from 'vitest';
import * as client from '../api/client';
import {createImageStepper,neighbouringImage,sortedImageNames,stepDirection} from './imageSiblings';
afterEach(()=>vi.restoreAllMocks());
const entry=(name:string,type='file')=>({name,type});
const file=(name:string,folder='pics')=>({root_id:'r1',relative_path:folder?folder+'/'+name:name,path:'/fixture/'+(folder?folder+'/':'')+name,name,host_id:'mac'}) as any;
const resource={kind:'file' as const};
const listing=(...pages:any[])=>{const list=vi.spyOn(client,'api');for(const page of pages)list.mockResolvedValueOnce(page);return list;};

describe('image order',()=>{
 const names=['img10.png','notes.txt','img2.png','IMG1.PNG','zeta.jpg','sub'];
 it('is natural name order, skips other files and stops at the ends',()=>{
  const images=sortedImageNames(names);
  expect(images).toEqual(['IMG1.PNG','img2.png','img10.png','zeta.jpg']);
  expect([neighbouringImage(images,'img2.png',-1),neighbouringImage(images,'img2.png',1),neighbouringImage(images,'IMG1.PNG',-1),neighbouringImage(images,'zeta.jpg',1),neighbouringImage(images,'notes.txt',1)]).toEqual(['IMG1.PNG','img10.png',undefined,undefined,undefined]);
 });
});

describe('image stepper',()=>{
 it('reads every page and addresses the neighbour in the same folder',async()=>{
  const list=listing({entries:[entry('a.png')],next_cursor:'1'},{entries:[entry('b.png'),entry('c','directory')]});
  const target=await createImageStepper()(file('a.png'),{kind:'file'},1);
  expect(target).toMatchObject({kind:'file',root_id:'r1',host_id:'mac',path:'/fixture/pics/b.png',title:'b.png'});
  expect(list.mock.calls.map(c=>c[0])).toEqual(['/api/files/list?root_id=r1&path=pics&cursor=','/api/files/list?root_id=r1&path=pics&cursor=1']);
 });
 it('skips symlinks, which the file service refuses to open',async()=>{
  listing({entries:[entry('a.png'),entry('b.png','symlink'),entry('c.png')]});
  expect((await createImageStepper()(file('a.png'),resource,1))?.title).toBe('c.png');
 });
 it('lists the folder once and again when the folder changes',async()=>{
  const list=listing({entries:[entry('a.png'),entry('b.png'),entry('c.png')]},{entries:[entry('x.png'),entry('y.png')]});
  const step=createImageStepper();
  expect((await step(file('a.png'),resource,1))?.title).toBe('b.png');
  expect((await step(file('b.png'),resource,1))?.title).toBe('c.png');
  expect(list).toHaveBeenCalledTimes(1);
  expect((await step(file('x.png','other'),resource,1))?.title).toBe('y.png');
  expect(list).toHaveBeenCalledTimes(2);
 });
 it('lists again when the open image is not in the cached list',async()=>{
  const list=listing({entries:[entry('a.png'),entry('c.png')]},{entries:[entry('a.png'),entry('b.png'),entry('c.png')]});
  const step=createImageStepper();
  await step(file('a.png'),resource,1);
  expect((await step(file('b.png'),resource,1))?.title).toBe('c.png');
  expect(list).toHaveBeenCalledTimes(2);
 });
 it('does nothing in an empty folder, with one image, or at the ends',async()=>{
  listing({entries:[]},{entries:[entry('only.png'),entry('x.txt')]},{entries:[entry('a.png'),entry('b.png')]});
  const step=createImageStepper();
  expect(await step(file('gone.png','e'),resource,1)).toBeUndefined();
  expect(await step(file('only.png','one'),resource,1)).toBeUndefined();
  expect(await step(file('only.png','one'),resource,-1)).toBeUndefined();
  expect(await step(file('b.png','two'),resource,1)).toBeUndefined();
  expect(await step(file('a.png','two'),resource,-1)).toBeUndefined();
 });
 it('refuses a truncated folder listing',async()=>{
  listing({entries:[entry('a.png')],truncated:true});
  await expect(createImageStepper()(file('a.png'),resource,1)).rejects.toThrow('Folder too large to step through');
 });
 it('reports a listing error and tries again on the next press',async()=>{
  const list=vi.spyOn(client,'api').mockRejectedValueOnce(new client.ApiError('denied',403)).mockResolvedValueOnce({entries:[entry('a.png'),entry('b.png')]});
  const step=createImageStepper();
  await expect(step(file('a.png'),resource,1)).rejects.toThrow('denied');
  expect((await step(file('a.png'),resource,1))?.title).toBe('b.png');
  expect(list).toHaveBeenCalledTimes(2);
 });
 it('drops a press while another is pending',async()=>{
  let finish:(page:any)=>void=()=>{};
  const list=vi.spyOn(client,'api').mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  const step=createImageStepper();
  const first=step(file('a.png'),resource,1);
  expect(await step(file('a.png'),resource,1)).toBeUndefined();
  finish({entries:[entry('a.png'),entry('b.png')]});
  expect((await first)?.title).toBe('b.png');
  expect(list).toHaveBeenCalledTimes(1);
 });
 it('does not step a file without a workspace root',async()=>{
  const list=vi.spyOn(client,'api');
  expect(await createImageStepper()({...file('a.png'),root_id:undefined},resource,1)).toBeUndefined();
  expect(list).not.toHaveBeenCalled();
 });
});

describe('arrow keys on the image',()=>{
 const key=(over:object={})=>({key:'ArrowRight',altKey:false,metaKey:false,ctrlKey:false,shiftKey:false,isComposing:false,onStage:true,...over});
 const fits={scrollLeft:0,clientWidth:500,scrollWidth:500};
 it('step only when the image itself has focus and no modifier is held',()=>{
  expect([stepDirection(key(),fits),stepDirection(key({key:'ArrowLeft'}),fits),stepDirection(key({onStage:false}),fits),stepDirection(key({shiftKey:true}),fits),stepDirection(key({metaKey:true}),fits),stepDirection(key({altKey:true}),fits),stepDirection(key({ctrlKey:true}),fits),stepDirection(key({isComposing:true}),fits),stepDirection(key({key:'ArrowUp'}),fits),stepDirection(key({key:'a'}),fits)]).toEqual([1,-1,...Array(8).fill(undefined)]);
 });
 it('pan a zoomed image until its edge, then step',()=>{
  const zoomed=(scrollLeft:number)=>({scrollLeft,clientWidth:500,scrollWidth:1500});
  expect([stepDirection(key(),zoomed(0)),stepDirection(key(),zoomed(998)),stepDirection(key(),zoomed(999)),stepDirection(key({key:'ArrowLeft'}),zoomed(1)),stepDirection(key({key:'ArrowLeft'}),zoomed(0))]).toEqual([undefined,undefined,1,undefined,-1]);
 });
});
