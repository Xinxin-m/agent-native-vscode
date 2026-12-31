import {parseFileLink} from '../open/links';
import type {RunEvent} from '../state/runs';

export type TaskStatus = 'doing' | 'todo' | 'done';
export interface Task { id: string; title: string; status: TaskStatus }
export const taskStatuses: TaskStatus[] = ['doing', 'todo', 'done'];
export const taskLabels: Record<TaskStatus, string> = {doing: 'In progress', todo: 'Todo', done: 'Done'};

export function tasksFrom(value: unknown): Task[] {
 if (!Array.isArray(value)) return [];
 return value.slice(0, 80).flatMap((entry, index) => {
  const title = [entry?.title, entry?.step, entry?.content].find(x => typeof x === 'string' && x.trim());
  const status = String(entry?.status || '').replaceAll('_', '').toLowerCase();
  const mapped = {inprogress: 'doing', pending: 'todo', completed: 'done', doing: 'doing', todo: 'todo', done: 'done'}[status] as TaskStatus | undefined;
  return title && mapped ? [{id: String(entry.id ?? index), title: title.trim(), status: mapped}] : [];
 });
}

export function sessionTasks(events: RunEvent[], saved?: unknown): Task[] {
 for (let i = events.length - 1; i >= 0; i--) {
  const event = events[i];
  if (event.event === 'task_plan' && Array.isArray(event.data?.tasks)) return tasksFrom(event.data.tasks);
 }
 return tasksFrom(saved);
}

export function sessionFiles(indexed: unknown, events: RunEvent[], cwd: string): string[] {
 const paths = new Set<string>();
 function add(path: unknown) {
  if (typeof path !== 'string' || !path || path.includes('\0')) return;
  const parts = (path.startsWith('/') ? path : cwd.startsWith('/') ? cwd.replace(/\/$/, '') + '/' + path : '').split('/');
  if (parts.shift() !== '') return;
  const clean: string[] = [];
  for (const part of parts) {
   if (part === '..') clean.pop();
   else if (part && part !== '.') clean.push(part);
  }
  if (clean.length) paths.add('/' + clean.join('/'));
 }
 for (const row of Array.isArray(indexed) ? indexed : []) add(row?.path);
 const edits = new Map<string, unknown>();
 for (const {event, data} of events) {
  if (event === 'tool' && ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(data?.name)) {
   if (typeof data.id === 'string') edits.set(data.id, data.input?.file_path ?? data.input?.notebook_path);
  } else if (event === 'tool_result' && data?.is_error !== true) {
   add(edits.get(data?.tool_use_id));
  } else if (event === 'file_change' && (data?.status === 'completed' || data?.status === 'successful')) {
   for (const change of Array.isArray(data.changes) ? data.changes : []) add(change?.path);
  }
 }
 return Array.from(paths).sort((a,b) => a.localeCompare(b));
}

// Match the explicit path forms accepted by file_service.explicit_file_links.
// Never infer a different directory from a similar filename.
export function mentionedFiles(turns: {text?: string}[], live: string, cwd: string) {
 const found = new Set<string>();
 for (const {text} of [{text: live}, ...[...(turns || [])].reverse()]) {
  if (!text) continue;
  for (const match of text.matchAll(/\]\((<[^>\n]+>|(?:\\[()]|\([^()\n]*\)|[^()\n])+)\)|\x60+([^\x60\n]+)\x60+|(?<![\w:/])((?:~\/|\/)[^\s<>"'\x60]+)/g)) {
   const [,link,code,bare] = match;
   const value = (link || code || bare.replace(/[.,;:!?)}\]]+$/, '')).replace(/^<|>$/g,'').replace(/\\([()])/g,'$1');
   if (bare && !value.includes('/',1)) continue;
   if (code && !/^(?:\/|\.\.?\/|~\/|file:\/\/|(?:[\w.@-]+\/)*[\w.@-]+\.\w+(?::\d+(?::\d+)?)?(?:#.*)?$)/.test(value)) continue;
   if (!cwd && !value.startsWith('/') && !value.startsWith('file:///')) continue;
   const path = parseFileLink(value,cwd)?.path;
   if (path && !path.includes('\0') && /\/[^/]+\.[\w-]+$/.test(path)) found.add(path);
  }
 }
 return [...found];
}
