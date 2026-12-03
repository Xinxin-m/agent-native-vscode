"""Project structured, confirmed provider tasks without reading assistant prose."""
import hashlib
import json
import re
from collections import Counter

SOURCES = {'codex':'codex-plan', 'claude':'claude-todos'}
STATUSES = {'inprogress':'doing','pending':'todo','completed':'done',
            'todo':'todo','doing':'doing','done':'done'}


def task_status(value):
    return STATUSES.get(str(value or '').replace('_','').lower())


def fingerprint(*parts):
    return hashlib.sha256(json.dumps(parts,ensure_ascii=False).encode()).hexdigest()[:24]


def normalize_plan(entries):
    if not isinstance(entries,list):
        return None
    counts=Counter()
    tasks=[]
    for entry in entries[:80]:
        if not isinstance(entry,dict):
            continue
        title=entry.get('step') or entry.get('content') or entry.get('title')
        status=task_status(entry.get('status'))
        if not isinstance(title,str) or not title.strip() or not status:
            continue
        title=title.strip()[:500]
        normalized=' '.join(title.split()).casefold()
        counts[normalized]+=1
        tasks.append({'id':fingerprint(normalized,counts[normalized]),'title':title,'status':status})
    return tasks if tasks or not entries else None


class Capture:
    def __init__(self):
        self.turn=None
        self.pending={}
        self.plans={}
        self.tasks={}

    def _plan(self, items, at, turn):
        if items is not None:
            self.plans[turn or '']={'items':items,'at':at,'turn_id':turn}

    def result(self):
        result={}
        if self.plans:
            result['plans']=self.plans
            result['plan']=list(self.plans.values())[-1]
        if self.tasks:
            result['tasks']=self.tasks
        return result

    def codex(self, kind, payload, at):
        typ=payload.get('type')
        if kind=='turn_context' or kind=='event_msg' and typ=='task_started':
            self.turn=payload.get('turn_id') or self.turn
        if kind!='response_item':
            return
        call=payload.get('call_id')
        if typ=='function_call' and payload.get('name')=='update_plan' and call:
            try:
                arguments=json.loads(payload.get('arguments') or '{}')
            except (TypeError,ValueError):
                return
            if isinstance(arguments,dict):
                self.pending[call]=(normalize_plan(arguments.get('plan')),self.turn)
        elif typ=='function_call_output' and call in self.pending:
            items,turn=self.pending.pop(call)
            value=payload.get('output')
            if isinstance(value,str) and value.strip()=='Plan updated':
                self._plan(items,at,turn)

    def claude(self, role, blocks, at, turn, *, result=None):
        if role=='user' and turn and (isinstance(blocks,str) or isinstance(blocks,list) and
                                     any(isinstance(b,dict) and b.get('type')=='text' for b in blocks)):
            self.turn=turn
        if not isinstance(blocks,list):
            return
        for block in blocks:
            if not isinstance(block,dict):
                continue
            typ=block.get('type')
            if role=='assistant' and typ=='tool_use' and block.get('id') and block.get('name') in ('TodoWrite','TaskCreate','TaskUpdate'):
                data=block.get('input')
                if isinstance(data,dict):
                    self.pending[block['id']]=(block['name'],data,self.turn)
            if role=='user' and typ=='tool_result':
                pending=self.pending.pop(block.get('tool_use_id'),None)
                if not pending or block.get('is_error'):
                    continue
                name,data,seen_turn=pending
                if name=='TodoWrite':
                    self._plan(normalize_plan(data.get('todos')),at,seen_turn)
                else:
                    self._claude_task(name,data,block.get('content'),result,at,seen_turn)

    def _claude_task(self,name,data,content,result,at,turn):
        if isinstance(content,list):
            content='\n'.join(b['text'] for b in content if isinstance(b,dict) and isinstance(b.get('text'),str))
        receipt=content if isinstance(content,str) else ''
        if name=='TaskCreate':
            match=re.match(r'^Task #(\d+) created successfully\b',receipt)
            structured=(result or {}).get('task') if isinstance(result,dict) else None
            raw_id=structured.get('id') if isinstance(structured,dict) else None
            task_id=str(raw_id) if raw_id is not None else match[1] if match else None
            title=data.get('subject')
            if task_id and isinstance(title,str) and title.strip():
                self.tasks[task_id]={'title':title.strip()[:500],'status':'todo','at':at,'turn_id':turn}
            return
        task_id=str(data.get('taskId') or '')
        task=self.tasks.get(task_id)
        if not task or not re.match(r'^Updated task #'+re.escape(task_id)+r'\b',receipt):
            return
        if data.get('status')=='deleted':
            self.tasks[task_id]={**task,'deleted':True,'at':at}
            return
        status=task_status(data.get('status')) or task['status']
        title=data.get('subject')
        if not isinstance(title,str) or not title.strip():
            title=task['title']
        self.tasks[task_id]={**task,'title':title.strip()[:500],'status':status,'at':at}
