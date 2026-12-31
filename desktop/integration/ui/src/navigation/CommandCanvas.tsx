import {useEffect,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent,type PointerEvent,type DragEvent} from 'react';
import {ChevronDown,Focus,Minus,Plus} from 'lucide-react';
import {CardList,ThreadMenu,type CanvasProject,type CenterSettings} from './CommandCenterViews';
import {orderCanvasProjects,type HierarchyCommand} from './ProjectThreadTree';
import {canvasEdges,canvasForest,canvasPath,layoutCommandCanvas,toggleCanvasPath,type Camera,type CanvasNode} from './commandCanvasLayout';
import './command-canvas.css';

type Point={x:number;y:number};
type Props={
 projects:CanvasProject[];
 scopeId?:string;
 settings:CenterSettings;
 onCreate?:(projectId:string,target?:string)=>void;
 arrange?:(command:HierarchyCommand,message:string)=>Promise<boolean>;
};

export function CommandCanvas({projects,scopeId,settings,onCreate,arrange}:Props){
 const viewport=useRef<HTMLDivElement>(null);
 const world=useRef<HTMLDivElement>(null);
 const pointers=useRef(new Map<number,Point>());
 const [boxes,setBoxes]=useState<Record<string,number>>({});
 const [viewSize,setViewSize]=useState({width:0,height:0});
 const restored=useRef(false);
 const [manual,setManual]=useState<Camera>();
 const [scroll,setScroll]=useState<Record<string,number>>({});
 const [drag,setDrag]=useState<CanvasNode>();
 const [over,setOver]=useState<{id:string;after:boolean}>();
 const forest=useMemo(()=>{
  // Project placement comes from Tree. Keep activity refreshes from moving rows.
  const ordered=orderCanvasProjects(projects.filter(p=>p.id).map(p=>({...p,updatedAt:undefined})));
  const byId=new Map(projects.map(p=>[p.id,p]));
  return canvasForest([...ordered.map(p=>byId.get(p.id)!),...projects.filter(p=>!p.id)]);
 },[projects]);
 const {roots}=forest;
 const key=JSON.stringify(['canvas-path',scopeId||'*']);
 const saved=settings.state.selected[key];
 const path=useMemo(()=>canvasPath(roots,saved),[roots,saved]);
 const remember=(next:string[])=>settings.select(key,JSON.stringify(next));
 useEffect(()=>{
  if(saved===undefined&&path.length)remember(path);
 },[key,saved,path]);
 const layout=useMemo(()=>layoutCommandCanvas(forest,path,viewSize,boxes),[forest,path,viewSize,boxes]);
 const keys=JSON.stringify(layout.columns.map(column=>column.nodes.map(row=>row.node.id)));
 const camera=manual||layout.camera;

 useLayoutEffect(()=>{
  const element=viewport.current;
  if(!element)return;
  const measure=()=>setViewSize({width:element.clientWidth,height:element.clientHeight});
  const watcher=new ResizeObserver(measure);watcher.observe(element);measure();
  return ()=>watcher.disconnect();
 },[roots.length>0]);
 useLayoutEffect(()=>{
  if(!viewSize.width)return;
  const elements=world.current?.querySelectorAll<HTMLElement>('.cc-graph-node');
  if(!elements?.length)return;
  const measure=()=>{
   const heights=Object.fromEntries(Array.from(elements,element=>[element.dataset.nodeId,element.offsetHeight]));
   setBoxes(previous=>Object.keys(previous).length===Object.keys(heights).length&&Object.entries(heights).every(([key,height])=>previous[key]===height)?previous:heights);
  };
  const watcher=new ResizeObserver(measure);elements.forEach(element=>watcher.observe(element));measure();
  return ()=>watcher.disconnect();
 },[keys,layout.width,!!viewSize.width]);

 // Bring a restored selection into view locally, without scrolling the page or
 // moving the camera when a sibling is opened.
 const measured=layout.columns.every(column=>column.nodes.every(row=>boxes[row.node.id]));
 useLayoutEffect(()=>{
  if(!measured||!viewSize.width)return;
  const offsets:Record<string,number>={};
  world.current?.querySelectorAll<HTMLElement>('.cc-graph-column').forEach((element,i)=>{
   const {selected,parent}=layout.columns[i];
   if(!restored.current&&selected&&(selected.y<element.scrollTop||selected.y+selected.height>element.scrollTop+element.clientHeight)){
    element.scrollTop=selected.y+(selected.height-element.clientHeight)/2;
   }
   offsets[parent||'']=element.scrollTop;
  });
  restored.current=true;
  setScroll(offsets);
 },[measured,keys,viewSize]);

 const fit=()=>{
  setManual(undefined);
  world.current?.querySelectorAll<HTMLElement>('.cc-graph-column').forEach(element=>{
   const chosen=element.querySelector<HTMLElement>('[data-current=true]');
   if(chosen)element.scrollTop=chosen.offsetTop+(chosen.offsetHeight-element.clientHeight)/2;
  });
 };
 const scaled=(current:Camera,factor:number,point:Point):Camera=>{
  const scale=Math.min(2.2,Math.max(.055,current.scale*factor));
  return {scale,x:point.x-(point.x-current.x)*scale/current.scale,y:point.y-(point.y-current.y)*scale/current.scale};
 };
 const pan=(x:number,y:number)=>setManual(current=>{const c=current||layout.camera;return {...c,x:c.x+x,y:c.y+y};});
 const zoom=(factor:number,point:Point={x:viewSize.width/2,y:viewSize.height/2})=>setManual(current=>scaled(current||layout.camera,factor,point));

 useEffect(()=>{
  const element=viewport.current;
  if(!element)return;
  const wheel=(event:WheelEvent)=>{
   const column=(event.target as HTMLElement).closest<HTMLElement>('.cc-graph-column');
   if(!event.ctrlKey&&!event.metaKey&&column&&column.scrollHeight>column.clientHeight&&Math.abs(event.deltaY)>Math.abs(event.deltaX))return;
   event.preventDefault();
   const units=event.deltaMode===1?16:event.deltaMode===2?element.clientHeight:1;
   const bounds=element.getBoundingClientRect();
   if(event.ctrlKey||event.metaKey){zoom(Math.exp(-event.deltaY*units*.006),{x:event.clientX-bounds.left,y:event.clientY-bounds.top});return;}
   pan(-event.deltaX*units,-event.deltaY*units);
  };
  element.addEventListener('wheel',wheel,{passive:false});
  return ()=>element.removeEventListener('wheel',wheel);
 },[roots.length>0,layout.camera.scale,layout.camera.x]);
 const pointerDown=(event:PointerEvent<HTMLDivElement>)=>{
  if(event.button!==0||(event.target as HTMLElement).closest('button,summary,a,input,[draggable=true]'))return;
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

 const endDrag=()=>{setDrag(undefined);setOver(undefined);};
 function reorder(node:CanvasNode,siblings:CanvasNode[]){
  const draggable=!!arrange&&(!!node.thread?.edit||node.kind==='project'&&!!node.project.id&&node.project.id!==scopeId);
  const eligible=draggable&&drag&&drag.id!==node.id&&drag.kind===node.kind&&
   (node.thread?drag.project.id===node.project.id&&drag.thread?.parentId===node.thread.parentId:drag.project.parentId===node.project.parentId);
  const after=(event:DragEvent)=>{
   const box=event.currentTarget.getBoundingClientRect();
   return event.clientY>box.top+box.height/2;
  };
  return {draggable,
   'data-placement':over?.id===node.id?(over.after?'after':'before'):undefined,
   onDragStart:(event:DragEvent)=>{
    event.dataTransfer.effectAllowed='move';
    event.dataTransfer.setData('text/x-library-canvas',node.id);
    setDrag(node);
   },
   onDragEnd:endDrag,
   onDragOver:(event:DragEvent)=>{
    if(!eligible)return;
    event.preventDefault();
    setOver({id:node.id,after:after(event)});
   },
   onDragLeave:()=>setOver(undefined),
   onDrop:(event:DragEvent)=>{
    if(!eligible)return;
    event.preventDefault();
    const anchor=after(event)?siblings.slice(siblings.indexOf(node)+1).find(other=>other.id!==drag.id&&
     other.kind===node.kind&&(node.thread||other.project.parentId===node.project.parentId)):node;
    endDrag();
    if(node.thread)void arrange({action:'thread_move',thread_id:drag.thread.id,project_id:node.project.id,
     from_project_id:node.project.id,parent_id:node.thread.parentId||null,before_thread_id:anchor?.thread?.id||null},'Thread moved.');
    else void arrange({action:'project_place',project_id:drag.project.id,parent_id:node.project.parentId||null,
     before_project_id:anchor?.project.id||null},'Project moved.');
   }};
 }

 if(!roots.length)return null;
 return <section className="cc-graph" aria-label="Project work map">
  <div className="cc-graph-viewport" ref={viewport} tabIndex={0} aria-label="Project canvas" onKeyDown={keyboard}
   onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd}
   onFocusCapture={event=>{
    const target=event.target as HTMLElement;
    if(!manual||!target.matches(':focus-visible')||!target.closest('.cc-graph-node'))return;
    const frame=event.currentTarget.getBoundingClientRect(),box=target.getBoundingClientRect();
    const dx=box.left<frame.left||box.right>frame.right?frame.left+frame.width/2-box.left-box.width/2:0;
    const dy=box.top<frame.top||box.bottom>frame.bottom-38?frame.top+frame.height/2-box.top-box.height/2:0;
    if(dx||dy)pan(dx,dy);
   }}>
   <div className="cc-graph-world" ref={world} style={{width:layout.width,height:layout.height,visibility:viewSize.width?undefined:'hidden',
    transform:`translate(${camera.x}px,${camera.y}px) scale(${camera.scale})`}}>
    <svg className="cc-graph-edges" aria-hidden="true" width={layout.width} height={layout.height}>
     {canvasEdges(layout,scroll).map(({id,x1,y1,x2,y2,current})=>{
      const mid=(x1+x2)/2;
      return <path key={id} data-current={current||undefined} d={`M${x1} ${y1} C${mid} ${y1},${mid} ${y2},${x2} ${y2}`}/>;
     })}
    </svg>
    {layout.columns.map(({parent,x,width,contentHeight,nodes,selected},i)=>{
     const siblings=nodes.map(row=>row.node);
     return <div key={parent||'projects'} className="cc-graph-column" style={{left:x-6,width:width+24,height:layout.height}}
      onScroll={event=>{
       const top=event.currentTarget.scrollTop;
       setScroll(previous=>({...previous,[parent||'']:top}));
      }}>
      <div style={{height:contentHeight}}>
       {nodes.map(row=>{
        const {node,y}=row;
        const open=row===selected;
        const note=node.thread?.note||(node.thread&&!node.children.length?'No open tasks':'');
        return <div key={node.id} className="cc-graph-node" data-node-id={node.id} data-parent-id={parent} data-kind={node.kind}
         data-current={open||undefined} data-empty={!node.card&&!node.children.length||undefined} data-state={node.card?.stage} style={{top:y,width}}>
         <div className="cc-graph-node-card" style={{borderLeftColor:node.color}}>
          {node.card?<CardList rows={[node.card]} limitKey={'canvas-node:'+node.id} settings={settings} initial={1}/>:
           <div className="cc-graph-node-head" {...reorder(node,siblings)}
            onClickCapture={event=>{
             const menu=(event.target as HTMLElement).closest<HTMLDetailsElement>('.cc-thread-menu');
             if(!menu||menu.open)return;
             const bounds=menu.closest('.cc-graph-column')!.getBoundingClientRect();
             const rect=menu.getBoundingClientRect();
             const above=rect.top-bounds.top,below=bounds.bottom-rect.bottom;
             menu.dataset.up=String(above>below);
             menu.style.setProperty('--menu-height',Math.max(60,Math.max(above,below)/camera.scale-6)+'px');
            }}>
            <button type="button" className="cc-graph-toggle" aria-label={(open?'Collapse ':'Expand ')+node.title+(node.live?', live activity':'')} aria-expanded={open}
             title={node.title} onClick={()=>remember(toggleCanvasPath(path,i,node.id))}>
             <span className="cc-graph-copy"><span className="cc-graph-node-title">{node.title}</span>
              {note&&<span className="cc-graph-node-meta" title={note}>{note}</span>}
             </span>
             {node.live&&<span className="cc-branch-live" role="img" aria-label="Live activity" title="Live activity"/>}
             <span className="cc-graph-count">{node.children.length}{open&&<ChevronDown size={14}/>}</span>
            </button>
            {onCreate&&node.project.id&&(!node.thread||node.thread.edit)&&
             <button type="button" className="cc-mini" title={node.thread?'Add subthread':'New thread'} aria-label={'Add thread under '+node.title}
              onClick={()=>onCreate(node.project.id,node.thread?.id)}><Plus size={14}/></button>}
            <ThreadMenu title={node.title} edit={node.thread?.edit}/>
           </div>}
         </div>
        </div>;
       })}
      </div>
     </div>;
    })}
   </div>
  </div>
  <div className="cc-graph-toolbar" role="group" aria-label="Canvas navigation">
   <button type="button" aria-label="Zoom out" title="Zoom out" onClick={()=>zoom(1/1.2)}><Minus size={16}/></button>
   <output className="cc-graph-scale" aria-label="Canvas zoom">{Math.round(camera.scale*100)}%</output>
   <button type="button" aria-label="Zoom in" title="Zoom in" onClick={()=>zoom(1.2)}><Plus size={16}/></button>
   <button type="button" aria-label="Fit canvas" title="Fit canvas" onClick={fit}><Focus size={16}/></button>
  </div>
 </section>;
}
