import {useState} from 'react';
import {TaskCard} from './SessionWork';
import {tasksFrom, taskLabels, taskStatuses} from './sessionWorkData';

interface Chat {key: string; title?: string; parent_key?: string; root_key?: string}
export function ProjectWork({chats, runs, open, initial = 'canvas'}: {
 chats: Chat[]; runs: any[]; open: (chat: Chat) => void; initial?: 'board' | 'canvas';
}) {
 const [view, setView] = useState(initial);
 const plans = new Map<string, any>();
 const latest = new Map<string, any>();
 for (const run of runs) {
  if (!run.key) continue;
  if (!latest.has(run.key)) latest.set(run.key, run);
  if (Array.isArray(run.task_plan) && !plans.has(run.key)) plans.set(run.key, run);
 }
 const threads = new Map<string, {chat: Chat; members: Chat[]}>();
 const known = new Map(chats.map(chat => [chat.key, chat]));
 for (const chat of chats) {
  const root = known.get(chat.root_key || '') || known.get(chat.parent_key || '') || chat;
  const thread = threads.get(root.key) || {chat: root, members: []};
  thread.members.push(chat);
  threads.set(root.key, thread);
 }
 const rows = chats.flatMap(chat => {
  const plan = plans.get(chat.key), run = latest.get(chat.key);
  const live = run === plan && ['running', 'streaming', 'steering'].includes(run?.status) && !run?.stalled;
  return tasksFrom(plan?.task_plan).map(task => ({chat, task, live}));
 });
 const chatButton = (chat: Chat) => <button className="project-work-chat" type="button" title={chat.title || 'Open chat'} onClick={() => open(chat)}>{chat.title || 'Untitled chat'}</button>;
 return <div className="project-work">
  <div className="project-work-toolbar" role="group" aria-label="Project view">
   <button type="button" aria-pressed={view === 'canvas'} onClick={() => setView('canvas')}>Threads</button>
   <button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')}>Board</button>
  </div>
  {view === 'board' ? <div className="project-work-board">{taskStatuses.map(status => {
   const group = rows.filter(row => row.task.status === status);
   return <section className="project-work-lane" key={status}><h3>{taskLabels[status]} <span>{group.length}</span></h3>
    <ul>{group.map(({chat, task, live}) => <li key={chat.key + '/' + task.id}><TaskCard task={task} live={live}>{chatButton(chat)}</TaskCard></li>)}</ul>
   </section>;
  })}</div> : threads.size ? <div className="project-work-canvas">{Array.from(threads.values(), ({chat, members}) => (
   <section className="project-work-thread" key={chat.key}>{chatButton(chat)}
    <ul>{members.filter(member => member.key !== chat.key).map(member => <li key={member.key}>{chatButton(member)}</li>)}
    {rows.filter(row => members.some(member => member.key === row.chat.key)).map(row => (
     <li key={row.chat.key + '/' + row.task.id}><TaskCard task={row.task} live={row.live}>{row.chat.key !== chat.key && chatButton(row.chat)}</TaskCard></li>
    ))}</ul>
   </section>
  ))}</div> : <p>No chats in this project.</p>}
  {view === 'board' && !rows.length && <p>No session plans recorded for this project.</p>}
 </div>;
}
