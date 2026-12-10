import {useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {ArrowUpRight, Check, Circle, File, X} from 'lucide-react';
import type {Task} from './sessionWorkData';
import {useTaskIndex,recordedTaskStatus,taskIndexLabels,type IndexedTask} from './taskIndex';

const sessionTaskOrder:IndexedTask['status'][]=['doing','blocked','todo','done','cancelled'];
import './session-work.css';

export type SessionPanelView = 'tasks' | 'files';

export function SessionWork({view, sessionKey, files, loading, close, openFile}: {
 view: SessionPanelView; sessionKey?: string; files: string[]; loading: boolean;
 close: () => void; openFile: (path: string) => void;
}) {
 const read=useTaskIndex(view==='tasks'&&Boolean(sessionKey),sessionKey);
 const tasks=[...read.data?.tasks||[],...(read.data?.dropped_tasks||[]).map(task=>({...task,status:'cancelled' as const}))];
 return <aside className="session-work" aria-label={view === 'tasks' ? 'Session tasks' : 'Session files'} onKeyDown={e => {
  if (e.key === 'Escape') { e.stopPropagation(); close(); }
 }}>
  <header><strong>{view === 'tasks' ? 'Tasks' : 'Files'}</strong><div className="session-work-actions">
   <button type="button" title="Close session panel" aria-label="Close session panel" onClick={close}><X size={15}/></button>
  </div></header>
  <div className="session-work-scroll">{view === 'tasks' ? (
   <>
    {read.failed&&<p role="status">{read.data?'Task index unavailable. Showing recorded tasks.':'Task index unavailable.'}</p>}
    {tasks.length ? sessionTaskOrder.map(status => {
     const group=tasks.filter(task=>task.status===status);
     return group.length>0&&<section className="session-work-section" key={status}><h3>{taskIndexLabels[status]} <span>{group.length}</span></h3>
      <ul>{group.map(task=><li key={task.id} data-task-id={task.id}><TaskCard task={task} live={recordedTaskStatus(task,read.failed)==='Running'}>
       {task.triage==='dropped'&&<small>Dropped</small>}
       {task.status==='doing'&&<small>{recordedTaskStatus(task,read.failed)}</small>}
       {[task.dependency,task.evidence].filter(Boolean).join(' · ')&&<small>{[task.dependency,task.evidence].filter(Boolean).join(' · ')}</small>}
      </TaskCard></li>)}</ul>
     </section>;
    }):!read.failed&&<p>{sessionKey&&!read.data?'Loading tasks…':'No tasks recorded for this chat.'}</p>}
   </>
  ) : files.length ? <ul className="session-work-files">{files.map(path => {
   const slash = path.lastIndexOf('/');
   return <li key={path}><button type="button" onClick={() => openFile(path)} title={path}>
    <File size={14}/><span><strong>{path.slice(slash + 1)}</strong><small dir="ltr">{path.slice(0, slash) || '/'}</small></span><ArrowUpRight size={13}/>
   </button></li>;
  })}</ul> : <p>{loading ? 'Loading session…' : 'No created or modified files recorded.'}</p>}</div>
 </aside>;
}

export function TaskCard({task, live, children}: {task: Task|IndexedTask; live: boolean; children?: ReactNode}) {
 return <div className="session-task-card" data-state={task.status} data-live={live && task.status === 'doing'}>
  {task.status === 'done' ? <Check size={13}/> : <Circle size={task.status === 'doing' ? 9 : 12}/>}
  <div><strong>{task.title}</strong>{children}</div>
 </div>;
}

export function SessionWorkLayout({panel, children}: {panel: ReactNode; children: ReactNode}) {
 const root = useRef<HTMLDivElement>(null);
 const [width, setWidth] = useState(248);
 const drag = useRef<{pointer: number; x: number; initial: number} | null>(null);
 function resize(next: number) {
  setWidth(Math.max(192, Math.min(next, 420, Math.max(192, (root.current?.clientWidth ?? 450) - 24))));
 }
 return <div ref={root} className={'session-work-layout'+(panel ? ' has-panel' : '')} style={{'--session-panel-width':width+'px'} as CSSProperties}>
  <div className="session-work-main">{children}</div>
  {panel && <div className="session-work-dock">
   <div role="separator" aria-label="Resize session panel" aria-orientation="vertical" aria-valuenow={width} aria-valuemin={192} aria-valuemax={420}
    tabIndex={0} className="session-work-resize"
    onPointerDown={e => {
     if (e.button !== 0) return;
     drag.current = {pointer:e.pointerId, x:e.clientX, initial:e.currentTarget.parentElement!.getBoundingClientRect().width};
     e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
     const start = drag.current;
     if (start?.pointer === e.pointerId) resize(start.initial + start.x - e.clientX);
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onKeyDown={e => {
     if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
     e.preventDefault();
     resize(width + (e.key === 'ArrowLeft' ? 16 : -16));
    }}/>
   {panel}
  </div>}
 </div>;
}
