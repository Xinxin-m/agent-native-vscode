import {useEffect,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent,type PointerEvent} from 'react';
import {ChevronDown,ChevronRight,Focus,Minus,Plus} from 'lucide-react';
import {CardList,type CanvasProject,type CanvasThread,type CenterCard,type CenterSettings} from './CommandCenterViews';
import {orderCanvasProjects} from './ProjectThreadTree';
import {layoutCommandCanvas,type CanvasLayoutNode} from './commandCanvasLayout';
import './command-canvas.css';

type Node={id:string;kind:'project'|'thread'|'task'|'more';title:string;parent?:string;canFold?:boolean;expanded?:boolean;
 live?:boolean;card?:CenterCard;meta?:string;more?:()=>void;children:Node[]};
type Point={x:number;y:number};
type Camera=Point&{scale:number};
const widths={project:174,thread:222,task:252,more:168};
const heights={project:54,thread:58,task:86,more:36};
const priority=(card:CenterCard)=>card.kind==='decision'?2:card.status==='Running'||card.status==='Waiting for input'?1:0;
const active=(card:CenterCard)=>priority(card)>0;
const hasTask=(thread:CanvasThread)=>thread.cards.some(card=>card.taskId);

function createForest(projects:CanvasProject[],scopeId:string|undefined,settings:CenterSettings){
 const byProject=new Map(projects.map(project=>[project.id,project]));
 const visibleProjects=new Set<string>();
 for(const project of projects){
  if(!project.threads.length&&project.id!==scopeId)continue;
  for(let row:CanvasProject|undefined=project;row&&!visibleProjects.has(row.id);row=byProject.get(row.parentId||''))visibleProjects.add(row.id);
 }
 const ordered=orderCanvasProjects(projects.filter(project=>visibleProjects.has(project.id)));
 const liveProjects=new Set<string>();
 for(const project of ordered){
  if(!project.threads.some(thread=>thread.cards.some(active)))continue;
  for(let row:CanvasProject|undefined=project;row&&!liveProjects.has(row.id);row=byProject.get(row.parentId||''))liveProjects.add(row.id);
 }
 const projectChildren=new Map<string,CanvasProject[]>();
 for(const project of ordered){
  const parent=project.parentId&&visibleProjects.has(project.parentId)&&project.id!==scopeId?project.parentId:'';
  const group=projectChildren.get(parent)||[];group.push(project);projectChildren.set(parent,group);
 }
 const primary=ordered.find(project=>project.id===scopeId&&project.threads.length)||ordered.find(project=>project.threads.length);
 const openProjects=new Set(liveProjects);
 if(scopeId)openProjects.add(scopeId);
 const primaryPath=new Set<string>();
 for(let row=primary;row&&!primaryPath.has(row.id);row=byProject.get(row.parentId||'')){primaryPath.add(row.id);openProjects.add(row.id);}
 const isOpen=(id:string,fallback:boolean)=>settings.state.expanded['canvas-fold:'+id]??fallback;
 const visitedProjects=new Set<string>();
 const index=new Map<string,Node>();
 const remember=(node:Node)=>{index.set(node.id,node);return node;};

 function buildProject(project:CanvasProject,parent?:string):Node{
  const id=JSON.stringify(['project',project.id]);
  visitedProjects.add(project.id);
  const visitedThreads=new Set<string>();
  const validThreads=new Set(project.threads.map(thread=>thread.id));
  const byThreadParent=new Map<string,CanvasThread[]>();
  for(const thread of project.threads){
   const owner=thread.parentId&&validThreads.has(thread.parentId)?thread.parentId:'';
   const group=byThreadParent.get(owner)||[];group.push(thread);byThreadParent.set(owner,group);
  }
  const liveThreads=new Set<string>();
  const threadsById=new Map(project.threads.map(thread=>[thread.id,thread]));
  for(const thread of project.threads){
   if(!thread.cards.some(active))continue;
   for(let row:CanvasThread|undefined=thread;row&&!liveThreads.has(row.id);row=threadsById.get(row.parentId||''))liveThreads.add(row.id);
  }
  function buildThread(thread:CanvasThread,threadParent:string,first:boolean):Node{
   const threadId=JSON.stringify(['thread',project.id,thread.id]);
   visitedThreads.add(thread.id);
   const nested=(byThreadParent.get(thread.id)||[]).filter(row=>!visitedThreads.has(row.id));
   const live=liveThreads.has(thread.id);
   const expanded=isOpen(threadId,live||first||project.threads.length<=4);
   const countKey='canvas-cards:'+threadId;
   const maximum=settings.state.shown[countKey]||4;
   const cards=thread.cards.slice().sort((a,b)=>priority(b)-priority(a));
   const children:Node[]=expanded?nested.filter(row=>!visitedThreads.has(row.id)).map(row=>buildThread(row,threadId,false)):[];
   if(expanded){
    for(const card of cards.slice(0,maximum))children.push(remember({id:JSON.stringify(['task',project.id,thread.id,card.id]),kind:'task',title:card.title,
     parent:threadId,live:active(card),card,children:[]}));
    if(cards.length>maximum)children.push(remember({id:JSON.stringify(['more',project.id,thread.id]),kind:'more',title:`Show ${Math.min(cards.length-maximum,6)} more`,
     parent:threadId,more:()=>settings.reveal(countKey,maximum+6),children:[]}));
   }
   return remember({id:threadId,kind:'thread',title:thread.title,parent:threadParent,canFold:nested.length>0||cards.length>0,
    expanded,live,meta:thread.note,children});
  }
  const expanded=isOpen(id,openProjects.has(project.id));
  const subprojects=projectChildren.get(project.id)||[];
  const visibleThreads=(byThreadParent.get('')||[]);
  const children:Node[]=[];
  if(expanded){
   const countKey='canvas-threads:'+id;
   const runningThreads=visibleThreads.filter(thread=>liveThreads.has(thread.id));
   const limit=Math.max(settings.state.shown[countKey]||6,runningThreads.length);
   const first=runningThreads.find(hasTask)||visibleThreads.find(hasTask)||runningThreads[0]||visibleThreads.find(thread=>thread.cards.length)||visibleThreads[0];
   const ranked=new Set([...runningThreads,...(first?[first]:[]),...visibleThreads]);
   const preview=new Set([...ranked].slice(0,Math.max(limit,runningThreads.length+(first&&!runningThreads.includes(first)?1:0))));
   for(const thread of visibleThreads)if(preview.has(thread)&&!visitedThreads.has(thread.id))children.push(buildThread(thread,id,thread===first));
   if(visibleThreads.length>preview.size)children.push(remember({id:JSON.stringify(['more-threads',project.id]),kind:'more',
    title:`Show ${Math.min(visibleThreads.length-preview.size,6)} more threads`,parent:id,
    more:()=>settings.reveal(countKey,limit+6),children:[]}));
   for(const child of subprojects)if(!visitedProjects.has(child.id))children.push(buildProject(child,id));
  }
  return remember({id,kind:'project',title:project.name,parent,expanded,canFold:subprojects.length>0||visibleThreads.length>0,
   live:liveProjects.has(project.id),children});
 }
 const roots=(projectChildren.get('')||[]).map(project=>buildProject(project));
 return {roots,index};
}

export function CommandCanvas({projects,scopeId,settings}:{projects:CanvasProject[];scopeId?:string;settings:CenterSettings}){
 const viewport=useRef<HTMLDivElement>(null);
 const world=useRef<HTMLDivElement>(null);
 const pointers=useRef(new Map<number,Point>());
 const [boxes,setBoxes]=useState<Record<string,number>>({});
 const [viewSize,setViewSize]=useState({width:0,height:0});
 const [camera,setCamera]=useState<Camera>();
 const {roots,index}=useMemo(()=>createForest(projects,scopeId,settings),[projects,scopeId,settings.state.expanded,settings.state.shown]);
 const layout=useMemo(()=>{
  const measured=(node:Node):CanvasLayoutNode=>({id:node.id,width:widths[node.kind],height:boxes[node.id]||heights[node.kind],children:node.children.map(measured)});
  return layoutCommandCanvas(roots.map(measured));
 },[roots,boxes]);
 const keys=JSON.stringify(layout.nodes.map(node=>node.id));

 useLayoutEffect(()=>{
  const element=viewport.current;
  if(!element)return;
  const measure=()=>setViewSize({width:element.clientWidth,height:element.clientHeight});
  const watcher=new ResizeObserver(measure);watcher.observe(element);measure();
  return ()=>watcher.disconnect();
 },[roots.length>0]);
 useLayoutEffect(()=>{
  const elements=world.current?.querySelectorAll<HTMLElement>('.cc-graph-node');
  if(!elements?.length)return;
  const measure=()=>{
   const heights=Object.fromEntries(Array.from(elements,element=>[element.dataset.nodeId,element.offsetHeight]));
   setBoxes(previous=>Object.keys(previous).length===Object.keys(heights).length&&Object.entries(heights).every(([key,height])=>previous[key]===height)?previous:heights);
  };
  const watcher=new ResizeObserver(measure);elements.forEach(element=>watcher.observe(element));measure();
  return ()=>watcher.disconnect();
 },[keys]);

 const scaled=(current:Camera,factor:number,point:Point):Camera=>{
  const scale=Math.min(2.2,Math.max(.055,current.scale*factor));
  return {scale,x:point.x-(point.x-current.x)*scale/current.scale,y:point.y-(point.y-current.y)*scale/current.scale};
 };
 const fit=()=>{
  const width=Math.max(1,viewSize.width-28),height=Math.max(1,viewSize.height-58);
  const scale=Math.max(.035,Math.min(1,width/layout.width,height/layout.height));
  setCamera({scale,x:(viewSize.width-layout.width*scale)/2,y:Math.max(6,(height-layout.height*scale)/2)});
 };
 useLayoutEffect(()=>{
  if(camera||!viewSize.width||!viewSize.height||!roots.length||layout.nodes.some(node=>!boxes[node.id]))return;
  const openRoot=roots.find(node=>node.children.length)||roots[0];
  const priorityChild=openRoot.children.find(node=>node.live)||openRoot.children[0];
  const narrow=viewSize.width<440;
  const project=layout.nodeById.get(openRoot.id)!;
  const branch=layout.nodeById.get(priorityChild?.id||openRoot.id)!;
  if(narrow){
   const task=layout.nodes.find(placed=>index.get(placed.id)?.card?.taskId&&index.get(placed.id)?.live)
    ||layout.nodes.find(placed=>index.get(placed.id)?.card?.taskId)||branch;
   const scale=.94;
   setCamera({scale,x:16-task.x*scale,y:Math.round(viewSize.height*.38-(task.y+task.height/2)*scale)});
   return;
  }
  const top=Math.min(project.y,branch.y);
  const bottom=Math.max(project.y+project.height,branch.y+branch.height);
  const availableHeight=Math.max(1,viewSize.height-84);
  const scale=Math.min(.96,Math.max(.67,Math.min((viewSize.width-36)/layout.width,availableHeight/(bottom-top))));
  const wantedY=availableHeight/2+18-(top+bottom)*scale/2;
  const keepProjectY=Math.min(availableHeight-project.y*scale-project.height*scale,Math.max(18-project.y*scale,wantedY));
  const wantedX=(viewSize.width-Math.min(layout.width,850)*scale)/2-project.x*scale;
  setCamera({scale,x:Math.max(0,wantedX),y:Math.min(18,Math.max(availableHeight-layout.height*scale,keepProjectY))});
 },[camera,viewSize,roots,layout,index,boxes]);
 const pan=(x:number,y:number)=>setCamera(current=>current?{...current,x:current.x+x,y:current.y+y}:current);
 const zoom=(factor:number,point:Point={x:viewSize.width/2,y:viewSize.height/2})=>setCamera(current=>current?scaled(current,factor,point):current);

 useEffect(()=>{
  const element=viewport.current;
  if(!element)return;
  const wheel=(event:WheelEvent)=>{
   event.preventDefault();
   const units=event.deltaMode===1?16:event.deltaMode===2?element.clientHeight:1;
   const bounds=element.getBoundingClientRect();
   if(event.ctrlKey||event.metaKey){zoom(Math.exp(-event.deltaY*units*.006),{x:event.clientX-bounds.left,y:event.clientY-bounds.top});return;}
   pan(-event.deltaX*units,-event.deltaY*units);
  };
  element.addEventListener('wheel',wheel,{passive:false});
  return ()=>element.removeEventListener('wheel',wheel);
 },[roots.length>0]);
 const pointerDown=(event:PointerEvent<HTMLDivElement>)=>{
  if(event.button!==0||(event.target as HTMLElement).closest('button,summary,a,input'))return;
  event.currentTarget.setPointerCapture(event.pointerId);
  pointers.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
  event.currentTarget.dataset.dragging='true';
 };
 const pointerMove=(event:PointerEvent<HTMLDivElement>)=>{
  const previous=pointers.current.get(event.pointerId);
  if(!previous)return;
  const point={x:event.clientX,y:event.clientY};
  const other=[...pointers.current.entries()].find(([id])=>id!==event.pointerId)?.[1];
  pointers.current.set(event.pointerId,point);
  if(!other){pan(point.x-previous.x,point.y-previous.y);return;}
  const before=Math.hypot(previous.x-other.x,previous.y-other.y),after=Math.hypot(point.x-other.x,point.y-other.y);
  const bounds=event.currentTarget.getBoundingClientRect();
  if(before>0)zoom(after/before,{x:(other.x+point.x)/2-bounds.left,y:(other.y+point.y)/2-bounds.top});
 };
 const pointerEnd=(event:PointerEvent<HTMLDivElement>)=>{
  pointers.current.delete(event.pointerId);
  if(!pointers.current.size)delete event.currentTarget.dataset.dragging;
 };
 const keyboard=(event:KeyboardEvent<HTMLDivElement>)=>{
  if(event.target!==event.currentTarget||event.altKey||event.ctrlKey||event.metaKey)return;
  const directions:Record<string,Point>={ArrowRight:{x:-50,y:0},ArrowLeft:{x:50,y:0},ArrowDown:{x:0,y:-50},ArrowUp:{x:0,y:50}};
  const direction=directions[event.key];
  if(direction)pan(direction.x,direction.y);
  else if(event.key==='+'||event.key==='=')zoom(1.2);
  else if(event.key==='-')zoom(1/1.2);
  else if(event.key==='0')fit();
  else return;
  event.preventDefault();
 };

 if(!roots.length)return null;
 return <section className="cc-graph" aria-label="Project work map">
  <div className="cc-graph-viewport" ref={viewport} tabIndex={0} aria-label="Project canvas" onKeyDown={keyboard}
   onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd}
   onFocusCapture={event=>{
    if(!(event.target as HTMLElement).matches(':focus-visible'))return;
    const node=(event.target as HTMLElement).closest<HTMLElement>('.cc-graph-node');
    const frame=event.currentTarget.getBoundingClientRect(),box=node?.getBoundingClientRect();
    if(box&&(box.left<frame.left||box.right>frame.right||box.top<frame.top||box.bottom>frame.bottom-38))pan(frame.left+frame.width/2-box.left-box.width/2,frame.top+frame.height/2-box.top-box.height/2);
   }}>
   <div className="cc-graph-world" ref={world} style={{width:layout.width,height:layout.height,visibility:camera?undefined:'hidden',
    transform:camera?`translate(${camera.x}px,${camera.y}px) scale(${camera.scale})`:undefined}}>
    <svg className="cc-graph-edges" aria-hidden="true" width={layout.width} height={layout.height}>{layout.edges.map(edge=>{
     const mid=(edge.x1+edge.x2)/2;
     return <path key={edge.to} data-current={index.get(edge.to)?.live||undefined} d={`M${edge.x1} ${edge.y1} C${mid} ${edge.y1},${mid} ${edge.y2},${edge.x2} ${edge.y2}`}/>;
    })}</svg>
    {layout.nodes.map(placed=>{
     const node=index.get(placed.id)!;
     return <div key={node.id} className="cc-graph-node" data-node-id={node.id} data-parent-id={node.parent} data-kind={node.kind}
      data-current={node.live||undefined} data-state={node.card?.stage} style={{left:placed.x,top:placed.y,width:placed.width}}>
      <div className="cc-graph-node-card">
      {node.card?<CardList rows={[node.card]} limitKey={'canvas-node:'+node.id} settings={settings} initial={1}/>:node.more?
       <button type="button" className="cc-graph-more" onClick={node.more}>{node.title}</button>:
       <div className="cc-graph-node-head">
        {node.canFold?<button type="button" className="cc-graph-toggle" aria-label={(node.expanded?'Collapse ':'Expand ')+node.title} aria-expanded={node.expanded}
         onClick={()=>settings.toggle('canvas-fold:'+node.id,!node.expanded)}>
          <span className="cc-graph-node-title">{node.title}</span>{node.expanded?<ChevronDown size={15}/>:<ChevronRight size={15}/>}
         </button>:<span className="cc-graph-node-title">{node.title}</span>}
        {node.meta&&<span className="cc-graph-node-meta" title={node.meta}>{node.meta}</span>}
       </div>}
      </div>
     </div>;
    })}
   </div>
  </div>
  <div className="cc-graph-toolbar" role="group" aria-label="Canvas navigation">
   <button type="button" aria-label="Zoom out" title="Zoom out" onClick={()=>zoom(1/1.2)}><Minus size={16}/></button>
   <output className="cc-graph-scale" aria-label="Canvas zoom">{Math.round((camera?.scale||1)*100)}%</output>
   <button type="button" aria-label="Zoom in" title="Zoom in" onClick={()=>zoom(1.2)}><Plus size={16}/></button>
   <button type="button" aria-label="Fit canvas" title="Fit canvas" onClick={fit}><Focus size={16}/></button>
  </div>
 </section>;
}
