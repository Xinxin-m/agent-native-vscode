import {describe,expect,it} from 'vitest';
import type {CanvasProject,CanvasThread,CenterCard} from './CommandCenterViews';
import {canvasEdges,canvasForest,canvasPath,layoutCommandCanvas,toggleCanvasPath} from './commandCanvasLayout';

const task=(id:string,updatedAt=1):CenterCard=>({id,title:id,status:'Running',stage:'doing',meta:'',updatedAt});
const thread=(id:string,parentId?:string,cards:CenterCard[]=[]):CanvasThread=>({id,title:id,locality:'',parentId,cards});
const project=(id:string,threads:CanvasThread[]):CanvasProject=>({id,name:id,threads});
const pane={width:1100,height:700};
const projects=[
 project('first',[thread('other',undefined,[task('a')])]),
 project('second',[thread('parent'),thread('nested','parent',[task('latest',50)]),thread('sibling',undefined,[task('b',2)])]),
];
const forest=canvasForest(projects);
const [first,second]=forest.roots;
const [parent,sibling]=second.children;
const nested=parent.children[0];
const initial=[second.id,parent.id,nested.id];
const show=(path:string[])=>layoutCommandCanvas(forest,path,pane).columns.map(col=>col.nodes.map(row=>row.node.title));

describe('Command Center canvas',()=>{
 it('opens only the latest activity path, preserving sibling order even with multiple running tasks',()=>{
  expect(canvasPath(forest.roots)).toEqual(initial);
  expect(show(initial)).toEqual([['first','second'],['parent','sibling'],['nested'],['latest']]);
  expect(second.live&&parent.live&&sibling.live).toBe(true);
  expect(nested.children[0].color).toBe(parent.color);
  expect(sibling.color).not.toBe(parent.color);
 });

 it('replaces a whole branch when switching threads or projects',()=>{
  const switched=toggleCanvasPath(initial,1,sibling.id);
  expect(switched).toEqual([second.id,sibling.id]);
  expect(show(switched)).toEqual([['first','second'],['parent','sibling'],['b']]);
  const next=toggleCanvasPath(switched,0,first.id);
  expect(show(next)).toEqual([['first','second'],['other']]);
  expect(toggleCanvasPath(next,0,second.id)).toEqual([second.id]);
 });

 it('closes the open node on a second click, including its descendants',()=>{
  const closed=toggleCanvasPath(initial,1,parent.id);
  expect(closed).toEqual([second.id]);
  expect(show(closed)).toHaveLength(2);
  expect(toggleCanvasPath(closed,1,parent.id)).toEqual([second.id,parent.id]);
  expect(toggleCanvasPath(closed,0,second.id)).toEqual([]);
 });

 it('restores saved selections including an explicit collapse after newer activity, and trims a missing descendant',()=>{
  const changed=canvasForest([{...projects[0],updatedAt:100},projects[1]]);
  expect(canvasPath(changed.roots)[0]).toBe(first.id);
  for(const path of [initial,[second.id,sibling.id],[second.id],[]]){
   expect(canvasPath(changed.roots,JSON.stringify(path))).toEqual(path);
  }
  expect(canvasPath(changed.roots,JSON.stringify([second.id,parent.id,sibling.id]))).toEqual([second.id,parent.id]);
  expect(canvasPath(changed.roots,'invalid')).toEqual(canvasPath(changed.roots));
 });

 it.each([[1512,900],[1100,700],[718,445]])('keeps zoom and left positions fixed at %i by %i across clicks and measurements',(width,height)=>{
  const layout=(path:string[])=>layoutCommandCanvas(forest,path,{width,height},{[parent.id]:92,[nested.id]:150});
  const open=layout(initial);
  expect(open.camera.scale).toBeGreaterThanOrEqual(.95);
  expect(open.width*open.camera.scale+open.camera.x).toBeLessThanOrEqual(width);
  expect(open.height*open.camera.scale+open.camera.y).toBeLessThanOrEqual(height-50);
  for(const path of [[second.id],[second.id,sibling.id],[],[first.id]]){
   const next=layout(path);
   expect(next.camera).toEqual(open.camera);
   const positions=(columns:typeof open.columns)=>columns.slice(0,path[0]===second.id?2:1).map(c=>[c.x,c.width,c.nodes.map(n=>n.y)]);
   expect(positions(next.columns)).toEqual(positions(open.columns));
  }
 });

 it('keeps overflow local to a column of 60 threads and centers short columns',()=>{
  const many=canvasForest([project('p',Array.from({length:60},(_,i)=>thread(String(i),undefined,[task('t',i)])))]);
  const layout=layoutCommandCanvas(many,canvasPath(many.roots),pane);
  const [root,list,leaf]=layout.columns;
  expect(list.selected?.node.title).toBe('59');
  expect(list.nodes).toHaveLength(60);
  expect(list.contentHeight).toBeGreaterThan(layout.height);
  expect(root.contentHeight).toBe(leaf.contentHeight);
  expect(leaf.contentHeight).toBe(layout.height);
  expect(root.nodes[0].y+root.nodes[0].height/2).toBeCloseTo(layout.height/2,0);
  expect(layout.camera.scale).toBe(1);
 });

 it('anchors connectors to measured centers and tracks independent column scrolling',()=>{
  const layout=layoutCommandCanvas(forest,initial,pane,{[parent.id]:111,[sibling.id]:73});
  const [root,threads,next]=layout.columns;
  const edges=canvasEdges(layout,{[second.id]:12});
  const selected=threads.selected!;
  expect(edges.find(edge=>edge.id===parent.id)).toEqual({
   id:parent.id,current:true,x1:root.x+root.width,x2:threads.x,
   y1:root.selected!.y+root.selected!.height/2,y2:selected.y+111/2-12,
  });
  expect(edges.find(edge=>edge.id===sibling.id)?.current).toBe(false);
  expect(edges.find(edge=>edge.id===nested.id)).toMatchObject({current:true,x2:next.x,y1:selected.y+111/2-12});
  expect(canvasEdges(layout,{[second.id]:1000}).some(edge=>edge.id===parent.id)).toBe(false);
 });

 it('keeps the frame when tasks arrive or leave and supports four nested thread levels',()=>{
  const chain=[thread('a'),thread('b','a'),thread('c','b')];
  const frame=(cards:CenterCard[])=>{
   const data=canvasForest([project('p',[...chain,thread('d','c',cards)])]);
   return layoutCommandCanvas(data,canvasPath(data.roots),pane);
  };
  const empty=frame([]),active=frame([task('last')]);
  expect(active.columns).toHaveLength(6);
  expect(active.camera).toEqual(empty.camera);
  expect(active.camera.scale).toBe(1);
  expect(active.columns.at(-1)!.x+active.columns.at(-1)!.width).toBeLessThanOrEqual(pane.width);
 });

 it('handles empty projects, isolated threads, and cycles without losing rows',()=>{
  const empty=canvasForest([project('empty',[])]);
  expect(layoutCommandCanvas(empty,canvasPath(empty.roots),pane).columns).toHaveLength(1);
  const single=canvasForest([project('one',[thread('a')])]);
  expect(canvasPath(single.roots)).toHaveLength(2);
  const cycle=canvasForest([project('p',[thread('a','b'),thread('b','a')])]);
  expect(canvasPath(cycle.roots)).toHaveLength(3);
 });
});
