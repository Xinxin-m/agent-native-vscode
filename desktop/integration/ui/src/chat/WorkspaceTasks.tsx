import {useWorkbench} from '../state/context';
import {TaskCard} from './SessionWork';
import {taskLabels, taskStatuses, tasksFrom} from './sessionWorkData';

export function WorkspaceTasks() {
 const {data, runs, open} = useWorkbench();
 const chats = new Map<string, any>((data?.chats || []).map((chat:any) => [chat.key, chat]));
 const projectNames = new Map<string, string>((data?.projects?.projects || []).map((project:any) => [project.id, project.name]));
 const seen = new Set<string>();
 const latest = new Map<string, any>();
 const plans = runs.flatMap(run => {
  if (!run.key || !chats.has(run.key)) return [];
  if (!latest.has(run.key)) latest.set(run.key, run);
  if (seen.has(run.key) || !Array.isArray(run.task_plan)) return [];
  seen.add(run.key);
  const chat = chats.get(run.key);
  const project = projectNames.get(data?.projects?.assignments?.[run.key]);
  const live = latest.get(run.key) === run && run.status === 'running' && !run.stalled;
  return tasksFrom(run.task_plan).map(task => ({chat, project, live, task}));
 });
 return <main className="workspace-tasks" aria-label="Workspace tasks">
  {!plans.length && <p>{data ? 'No session plans recorded.' : 'Loading tasks…'}</p>}
  {taskStatuses.map(status => {
   const group = plans.filter(({task}) => task.status === status);
   return group.length > 0 && <section key={status}><h3>{taskLabels[status]}</h3><ul>
    {group.map(({chat, project, task, live}) => <li key={chat.key+'/'+task.id}>
     <TaskCard task={task} live={live}><button type="button" title={'Open '+(chat.title||'chat')} onClick={()=>open({kind:'chat',key:chat.key,title:chat.title,meta:chat},'tab')}>{project ? project+' · ' : ''}{chat.title||'Open chat'}</button></TaskCard>
    </li>)}
   </ul></section>;
  })}
 </main>;
}
