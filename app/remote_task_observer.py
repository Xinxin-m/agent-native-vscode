"""Opt-in, read-only task metadata sync through an existing SSH source."""
import copy
import json
import os
import re
import shlex
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from task_capture import fingerprint

DATA = Path(__file__).resolve().parent / 'data'
INTERVAL = 30
MAX_AGE = 3 * INTERVAL
LOCK = threading.Lock()
SNAPSHOT = {}
HOST = re.compile(r'^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,90}$')
SSH = ['/usr/bin/ssh', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
       '-o', 'ConnectTimeout=5', '-o', 'ConnectionAttempts=1', '-T']
REMOTE = r'''
import csv,io,json,re,sys,os
from pathlib import Path

cfg=json.loads(sys.argv[1])
fields={
    'threads':('id','project','title','status','touched_at'),
    'sessions':('session','tool','project','thread'),
}
native=re.compile(r'^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$',re.I)
task_id=re.compile(r'^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,90}$')
states={'OPEN':'todo','TODO':'todo','DOING':'doing','IN PROGRESS':'doing',
        'DONE':'done','COMPLETE':'done','BLOCKED':'blocked','CANCELLED':'cancelled'}
limit=256*1024

def clean(value,n=500):
    return value.strip()[:n] if isinstance(value,str) else ''

def rows(path,kind,project=None):
    with path.open('rb') as file:
        raw=file.read(limit+1)
    if len(raw)>limit:
        raise ValueError('File exceeds metadata size limit.')
    text=raw.decode('utf-8')
    if kind not in fields:
        found=[]
        thread=''
        for line in text.splitlines():
            heading=re.fullmatch(r'##\s+(.+?)\s*',line)
            if heading:
                thread=clean(heading[1])
            task=re.fullmatch(r'###\s+(T-\d+)\s*·\s*([^·]+?)\s*·\s*(\S.*)',line)
            if task and (status:=states.get(task[2].strip().upper())):
                found.append(dict(task_id=task[1],title=clean(task[3]),status=status,
                                  project_id=project,thread_label=thread))
        return found
    reader=csv.DictReader(io.StringIO(text),delimiter='\t')
    keep=fields[kind]
    if not reader.fieldnames or not set(keep).issubset(reader.fieldnames):
        raise ValueError('Registry columns do not match the schema.')
    found=[]
    for row in reader:
        item={k:clean(row.get(k)) for k in keep}
        if kind=='threads' and task_id.fullmatch(item['id']) and task_id.fullmatch(item['project']) and item['title']:
            found.append(item)
        if kind=='sessions' and item['tool'] in ('codex','claude') and native.fullmatch(item['session']) and task_id.fullmatch(item['project']) and task_id.fullmatch(item['thread']):
            item['session']=item['session'].lower()
            found.append(item)
    return found

def transitions(path,cursor):
    entries=[]
    with path.open('rb') as handle:
        stat=os.fstat(handle.fileno())
        identity=[stat.st_dev,stat.st_ino]
        offset=cursor.get('offset',0) if identity==cursor.get('identity') else 0
        if offset>stat.st_size:
            offset=0
        handle.seek(offset)
        chunk=handle.read(limit)
        end=chunk.rfind(b'\n')+1
        if not end and len(chunk)==limit:
            raise ValueError('Transition exceeds metadata size limit.')
        for line in chunk[:end].splitlines():
            row=json.loads(line)
            if isinstance(row,dict) and row.get('schema')!=1:
                continue
            if not isinstance(row,dict) or not re.fullmatch(r'[0-9a-f]{16,64}',row.get('event_id','')) or row.get('provider') not in ('claude','codex') or not native.fullmatch(row.get('session','')):
                raise ValueError('Transition does not match task schema.')
            items=[]
            for item in row.get('items',[]):
                key,title,status,evidence=(clean(item.get(k)) for k in ('key','title','status','evidence'))
                if key and title and status in ('todo','doing','blocked','done','cancelled'):
                    items.append(dict(key=key,title=title,status=status,evidence=evidence))
            entries.append(dict(schema=1,event_id=row['event_id'],ts=clean(row.get('ts'),35),
                                observed_at=clean(row.get('observed_at'),40) or None,
                                phase=row.get('phase') if row.get('phase') in ('started','answered') else None,
                                session=row['session'].lower(),provider=row['provider'],
                                turn_id=clean(row.get('turn_id'),160) or None,items=items))
    return {'rows':entries,'cursor':{'identity':identity,'offset':offset+end},
            'remaining':max(0,stat.st_size-offset-end)}

result={}
for name,source in cfg['sources'].items():
    try:
        path=Path(source['path']).expanduser()
        if name=='transitions':
            result[name]=transitions(path,cfg.get('cursor') or {})
        else:
            result[name]={'rows':rows(path,name,source.get('project_id'))}
    except FileNotFoundError:
        result[name]={'error':'unavailable'}
    except (OSError,ValueError,AttributeError,TypeError,KeyError):
        result[name]={'error':'invalid-source'}
print(json.dumps(result,separators=(',',':'),ensure_ascii=False))
'''


def config(data=DATA):
    try:
        raw=json.loads((data/'config.json').read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(raw,dict):
        return None
    value=raw.get('remote_task_observer')
    if not isinstance(value,dict):
        return None
    host,alias=value.get('host_id',''),value.get('ssh_host','')
    if not isinstance(host,str) or not isinstance(alias,str) or not HOST.fullmatch(host) or not HOST.fullmatch(alias):
        return None
    approved=any(src.get('name')==host and alias in (src.get('read_alias'),src.get('host'))
                 for src in raw.get('remote_sources') or [] if isinstance(src,dict))
    if not approved:
        return None
    sources={}
    for name,key in (('threads','threads_path'),('sessions','sessions_path'),('transitions','transition_path')):
        path=value.get(key)
        if isinstance(path,str) and path.startswith(('/', '~/')):
            sources[name]={'path':path}
    projects=value.get('project_map')
    projects={k:v for k,v in projects.items() if isinstance(v,str) and HOST.fullmatch(k) and HOST.fullmatch(v)} if isinstance(projects,dict) else {}
    worklogs=value.get('worklogs')
    for row in worklogs[:8] if isinstance(worklogs,list) else []:
        if not isinstance(row,dict):
            continue
        project,path=row.get('project_id',''),row.get('path','')
        if isinstance(project,str) and HOST.fullmatch(project) and isinstance(path,str) and path.startswith(('/', '~/')):
            project=projects.get(project,project)
            sources['worklog:'+project]={'path':path,'project_id':project}
    return {'host':host,'alias':alias,'sources':sources,'project_map':projects} if sources else None


def collect(setting,cursor):
    request=json.dumps({'sources':setting['sources'],'cursor':cursor},separators=(',',':'))
    command='python3 - ' + shlex.quote(request)
    result=subprocess.run([*SSH,setting['alias'],command],input=REMOTE,
                          capture_output=True,text=True,check=True,timeout=12)
    if len(result.stdout)>3*1024*1024:
        raise ValueError('Observer response exceeds local size limit.')
    return json.loads(result.stdout)


def _publish(path,state):
    path.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w',dir=path.parent,delete=False) as handle:
        temporary=Path(handle.name)
        try:
            json.dump(state,handle,separators=(',',':'),ensure_ascii=False)
            handle.flush()
            os.fsync(handle.fileno())
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def refresh(data=DATA, fetch=collect, clock=time.time):
    """Keep last-known rows per file and publish source health together."""
    global SNAPSHOT
    setting=config(data)
    if not setting:
        with LOCK:
            SNAPSHOT={}
        return
    host=setting['host']
    cache=data/'remote'/host/'workspace_tasks.json'
    with LOCK:
        previous=copy.deepcopy(SNAPSHOT) if SNAPSHOT.get('host')==host else {}
    if not previous:
        try:
            previous=json.loads(cache.read_text())
        except (OSError,ValueError):
            previous={}
    state={'host':host,'project_map':setting['project_map'],'sources':{}}
    now=clock()
    old=previous.get('sources',{})
    try:
        remote=fetch(setting,(old.get('transitions') or {}).get('cursor'))
        if not isinstance(remote,dict):
            raise ValueError('Invalid remote result.')
    except (OSError,subprocess.SubprocessError,ValueError):
        remote={}
    for name in setting['sources']:
        prior=old.get(name,{})
        observation=remote.get(name) or {}
        if 'rows' not in observation:
            state['sources'][name]={**prior,'last_attempt':now,
                                    'error':observation.get('error','unreachable')}
            continue
        rows=observation['rows']
        if name=='transitions':
            dedup={item['event_id']:item for item in prior.get('rows',[])}
            for item in rows:
                dedup.setdefault(item['event_id'],item)
            rows=list(dedup.values())
        state['sources'][name]={'last_ok':now,'last_attempt':now,'rows':rows,
                                **{k:observation[k] for k in ('cursor','remaining') if k in observation}}
    _publish(cache,state)
    with LOCK:
        SNAPSHOT=state


def thread_section(status):
    value=str(status or '').strip().casefold().replace('_','-')
    if value in {'active','current','ongoing','in-progress'}:
        return 'active'
    if value in {'archived','completed','done','historical','obsolete','superseded'}:
        return 'historical'
    return 'other'


def thread_flags(status):
    section=thread_section(status)
    return {'section':section,'active':section=='active','historical':section=='historical'}


def view(clock=time.time):
    with LOCK:
        state=copy.deepcopy(SNAPSHOT)
    host=state.get('host')
    sources=state.get('sources',{})
    project_map=state.get('project_map') or {}
    thread_rows={(entry['project'],entry['id']):entry
                 for entry in (sources.get('threads') or {}).get('rows',[])}
    candidates={}
    for row in (sources.get('sessions') or {}).get('rows',[]):
        pair=(row['project'],row['thread'])
        if pair in thread_rows:
            candidates.setdefault(row['tool']+'-'+row['session'],set()).add(pair)
    links={}
    sessions_by_thread={}
    for key,possible in candidates.items():
        if len(possible)==1:
            pair=next(iter(possible))
            thread=thread_rows[pair]
            sessions_by_thread.setdefault(pair,set()).add(key)
            links[key]={'thread_id':thread['id'],'thread_title':thread['title'],
                        'project_id':project_map.get(thread['project'],thread['project']),
                        'thread_status':thread['status']}
    now=clock()
    coverage={}
    for name,source in sources.items():
        last_ok=source.get('last_ok')
        error=source.get('error')
        stage=('stale' if error or now-last_ok>MAX_AGE else 'catching-up' if source.get('remaining') else 'current') if last_ok is not None else 'unavailable'
        coverage[name]={'state':stage,'last_ok':last_ok,'last_attempt':source.get('last_attempt'),
                        'error':error,'pending_bytes':source.get('remaining',0)}
    registered=[]
    by_project={}
    for pair,row in thread_rows.items():
        keys=sorted(sessions_by_thread.get(pair,set()))
        project=project_map.get(row['project'],row['project'])
        entry={'id':row['id'],'title':row['title'],'status':row['status'],'project_id':project,
               'host_id':host,'touched_at':row['touched_at'],'session_keys':keys,
               'session_key':keys[0] if len(keys)==1 else None,**thread_flags(row['status'])}
        registered.append(entry)
        by_project.setdefault((project,row['id']),[]).append(entry)
    registered.sort(key=lambda row:(row['section']!='active',row['historical'],row['title'].casefold()))
    worklogs=[]
    for name,source in sources.items():
        if not name.startswith('worklog:'):
            continue
        for row in source.get('rows',[]):
            project=row['project_id']
            heading=row.get('thread_label') or 'No thread'
            declared=re.fullmatch(r'Thread:\s*([A-Za-z0-9][A-Za-z0-9_.-]*)',heading)
            matches=by_project.get((project,declared[1]),[]) if declared else []
            thread=matches[0] if len(matches)==1 else None
            thread_id=thread['id'] if thread else 'worklog-group:'+fingerprint(project,' '.join(heading.split()).casefold())
            worklogs.append({**row,'id':f"worklog:{project}:{row['task_id']}",
                             'thread_id':thread_id,'thread_label':thread['title'] if thread else heading,
                             'thread_status':thread['status'] if thread else None,
                             'thread_section':thread['section'] if thread else 'other',
                             'source':'project-worklog','host_id':host,'session_key':None,'live':False,
                             'availability':'stale' if coverage[name]['state']=='stale' else 'recorded'})
    return {'host_id':host,'coverage':coverage,'registered_threads':registered,
            'links':links,'project_map':project_map,'worklogs':worklogs,'receipts':(sources.get('transitions') or {}).get('rows',[])}


BACKGROUND=[(refresh,INTERVAL)]
