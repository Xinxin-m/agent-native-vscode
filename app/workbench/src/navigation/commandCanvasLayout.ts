import type {CanvasProject,CanvasThread,CenterCard} from './CommandCenterViews';

export type CanvasNode = {
 id:string;
 kind:'project'|'thread'|'task';
 title:string;
 project:CanvasProject;
 thread?:CanvasThread;
 card?:CenterCard;
 color?:string;
 live:boolean;
 updatedAt:number;
 children:CanvasNode[];
};

const colors=['#a998e0','#8fb8e6','#82cbbf','#eeae80','#e79db0','#97c98b','#dcc06a','#b39bd6'];
const priority=(card:CenterCard)=>card.kind==='decision'?2:card.status==='Running'||card.status==='Waiting for input'?1:0;

// Keep manual order. Activity chooses the initial path only, never the order of siblings.
export function canvasForest(projects:CanvasProject[]){
 let depth=1;
 const roots:CanvasNode[]=projects.map(project=>{
  const byId=new Map(project.threads.map(thread=>[thread.id,thread]));
  const groups=new Map<string|undefined,CanvasThread[]>();
  for(const thread of project.threads){
   const parent=thread.parentId&&byId.has(thread.parentId)?thread.parentId:undefined;
   const group=groups.get(parent)||[];
   group.push(thread);
   groups.set(parent,group);
  }
  const visited=new Set<string>();
  function branch(thread:CanvasThread,color:string,level:number):CanvasNode{
   visited.add(thread.id);
   const children:CanvasNode[]=[];
   for(const child of groups.get(thread.id)||[]){
    if(!visited.has(child.id))children.push(branch(child,color,level+1));
   }
   for(const card of [...thread.cards].sort((a,b)=>priority(b)-priority(a))){
    children.push({id:JSON.stringify(['task',project.id,thread.id,card.id]),kind:'task',title:card.title,
     project,card,color,live:priority(card)>0,updatedAt:card.updatedAt||0,children:[]});
   }
   // A task arriving or finishing must not change the reserved width.
   depth=Math.max(depth,level+1);
   return {id:JSON.stringify(['thread',project.id,thread.id]),kind:'thread',title:thread.title,project,thread,color,
    live:children.some(child=>child.live),updatedAt:latest(children,thread.updatedAt),children};
  }
  const children:CanvasNode[]=[];
  // Also surface disconnected cycles once, without following a parent back into itself.
  for(const thread of [...groups.get(undefined)||[],...project.threads]){
   if(!visited.has(thread.id))children.push(branch(thread,colors[children.length%colors.length],2));
  }
  return {id:JSON.stringify(['project',project.id]),kind:'project',title:project.name,project,
   live:children.some(child=>child.live),updatedAt:latest(children,project.updatedAt),children};
 });
 return {roots,depth};
}

function latest(children:CanvasNode[],own?:number){
 return children.reduce((time,child)=>Math.max(time,child.updatedAt),own||0);
}

export function toggleCanvasPath(path:string[],depth:number,id:string){
 const ancestors=path.slice(0,depth);
 return path[depth]===id?ancestors:[...ancestors,id];
}

export function canvasPath(roots:CanvasNode[],saved?:string){
 let requested:unknown;
 try{if(saved)requested=JSON.parse(saved);}catch{/* Use activity for an unreadable setting. */}
 const path:string[]=[];
 let rows=roots;
 if(Array.isArray(requested)){
  for(const id of requested){
   const match=rows.find(node=>node.id===id&&node.kind!=='task');
   if(!match)break;
   path.push(match.id);
   rows=match.children;
  }
  if(path.length||!requested.length)return path;
 }
 while(rows.length){
  const recent=rows.reduce((best,node)=>node.updatedAt>best.updatedAt||
   (node.updatedAt===best.updatedAt&&Number(node.live)>Number(best.live))?node:best);
  if(recent.kind==='task')break;
  path.push(recent.id);
  rows=recent.children;
 }
 return path;
}

export type CanvasPane={width:number;height:number};
export type Camera={x:number;y:number;scale:number};

// Reserve the widest possible path, even with every branch closed. Only the
// pane and tree depth determine the camera. Each column centers independently.
export function layoutCommandCanvas(forest:ReturnType<typeof canvasForest>,path:string[],pane:CanvasPane,boxes:Record<string,number>={}){
 const {depth,roots}=forest;
 const available=Math.max(1,pane.width-32);
 const gap=Math.max(24,Math.min(56,Math.floor(available/depth*.17)));
 const unit=Math.max(150,Math.min(254,Math.floor((available-gap*(depth-1))/depth)));
 const widths=Array.from({length:depth},(_,i)=>depth===1?unit:i===0?Math.round(unit*.82):i===depth-1?Math.round(unit*1.18):unit);
 const width=widths.reduce((sum,w)=>sum+w,0)+gap*(depth-1);
 const scale=Math.min(1,available/width);
 const height=Math.max(1,Math.floor((pane.height-62)/scale));
 const camera={scale,x:(pane.width-width*scale)/2,y:6};
 type Row={node:CanvasNode;height:number;y:number};
 const columns:{parent?:string;x:number;width:number;nodes:Row[];selected?:Row;contentHeight:number}[]=[];
 let rows=roots,x=0;
 for(let i=0;rows.length;i++){
  const parent=path[i-1];
  const nodes=rows.map(node=>({node,height:boxes[node.id]||(node.card?86:i?52:40),y:0}));
  const spacing=i?12:5; // Projects sit closer so the whole list stays in view.
  const total=nodes.reduce((sum,row)=>sum+row.height+spacing,0)-spacing;
  let y=Math.max(6,Math.round((height-total)/2));
  for(const row of nodes){
   row.y=y;
   y+=row.height+spacing;
  }
  const selected=nodes.find(row=>row.node.id===path[i]);
  columns.push({parent,x,width:widths[i],nodes,selected,contentHeight:Math.max(height,y-6)});
  x+=widths[i]+gap;
  rows=selected?.node.children||[];
 }
 return {width,height,camera,columns};
}

export function canvasEdges({columns,height}:ReturnType<typeof layoutCommandCanvas>,scroll:Record<string,number>){
 return columns.flatMap(({parent,x,nodes,selected},i)=>{
  if(!i)return [];
  const prev=columns[i-1],from=prev.selected!;
  const x1=prev.x+prev.width;
  const y1=Math.max(0,Math.min(height,from.y+from.height/2-(scroll[prev.parent||'']||0)));
  return nodes.flatMap(row=>{
   const y2=row.y+row.height/2-(scroll[parent]||0);
   if(y2<0||y2>height)return [];
   return [{id:row.node.id,x1,y1,x2:x,y2,current:row===selected||(!selected&&!!row.node.card)}];
  });
 });
}
