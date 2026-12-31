"""Opt-in, read-only task metadata sync through an existing SSH source."""
import copy
from datetime import datetime, timezone
import hashlib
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
LEGACY_TRIAGE_SOURCE = None
REMOTE = r'''
import csv,hashlib,io,json,re,sys,os
from pathlib import Path
import tempfile
from datetime import datetime, timezone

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
    maximum=2*1024*1024 if kind.startswith('worklog:') else limit
    with path.open('rb') as file:
        raw=file.read(maximum+1)
    if len(raw)>maximum:
        raise ValueError('File exceeds metadata size limit.')
    text=raw.decode('utf-8')
    if kind not in fields:
        found=[]
        thread=''
        item=None
        uuid=r'([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})'
        for line in text.splitlines():
            heading=re.fullmatch(r'##\s+(.+?)\s*',line)
            if heading:
                thread=clean(heading[1])
                item=None
                continue
            task=re.fullmatch(r'###\s+(T-\d+)\s*·\s*([^·]+?)\s*·\s*(\S.*)',line)
            if line.startswith('### '):
                item=None
                if task:
                    state=re.sub(r'\s+\d{4}-\d{2}-\d{2}.*$','',task[2].upper())
                    status=states.get(state) or {'OBSOLETE':'cancelled','CLAIMED':'doing'}.get(state)
                    if status:
                        item=dict(task_id=task[1],title=clean(task[3]),status=status,
                                  project_id=project,thread_label=thread)
                        if status in {'done','cancelled'}:
                            date=re.search(r'\b(\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?)$',task[2])
                            if date:
                                item['updated_at']=date[1].replace(' ','T')
                        found.append(item)
                continue
            listed=re.fullmatch(r'- \[ \] (.+?) _\(((in progress)|waiting on (.+?)|[^()]*)(?: \d{4}-\d{2}-\d{2})?\)_',line)
            if listed:   # a page generated from the thread records
                key=hashlib.sha1((thread+listed[1]).encode()).hexdigest()[:10]
                found.append(dict(task_id='L-'+key,title=clean(listed[1]),status='doing' if listed[3] else 'blocked' if listed[4] else 'todo',
                                  project_id=project,thread_label=thread,**({'dependency':clean(listed[4],220)} if listed[4] else {})))
                continue
            if item is None:
                continue
            if line.startswith('- Asked:'):
                match=re.search(r'\b(claude|codex)[:-]'+uuid+r'\b',line,re.I)
                if match:item['source_session_key']='-'.join(match.groups()).lower()
            elif line.startswith('- Owner:'):
                owner=clean(line.removeprefix('- Owner:'),100)
                owner=re.sub(r'\s*\(claimed\b[^)]*\)\s*$','',owner,flags=re.I).strip()
                if owner and not re.match(r'unclaimed|unassigned|none|unknown',owner,re.I):
                    match=re.fullmatch(r'(claude|codex)[:-]'+uuid,owner,re.I)
                    if match:
                        item['assigned_session_key']='-'.join(match.groups()).lower()
                        item['owner']=match[1].capitalize()
                    else:
                        short=re.fullmatch(r'(claude|codex)(-orch)?[:-][0-9a-f]{6,12}',owner,re.I)
                        item['owner']=(short[1].capitalize()+(' orchestrator' if short[2] else '')) if short else owner
            elif line.startswith('- Thread:') and (tid:=clean(line.removeprefix('- Thread:'))):
                item['thread_label']='Thread: '+tid
            elif line.startswith(('- Blocked by:','- Blocker:','- Waiting on:')):
                item['dependency']=clean(line.split(':',1)[1],220)
            elif line.startswith('- What changed:'):
                item['evidence']=clean(line.split(':',1)[1],220)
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
                    entry=dict(key=key,title=title,status=status,evidence=evidence)
                    if item.get('waiting_on') in ('user','external','agent'):
                        entry['waiting_on']=item['waiting_on']
                    if isinstance(item.get('scheduled_for'),str) and clean(item.get('schedule_evidence')):
                        entry['scheduled_for']=clean(item['scheduled_for'],45)
                        entry['schedule_evidence']=clean(item['schedule_evidence'],160)
                    items.append(entry)
            entries.append(dict(schema=1,event_id=row['event_id'],ts=clean(row.get('ts'),35),
                                observed_at=clean(row.get('observed_at'),40) or None,
                                phase=row.get('phase') if row.get('phase') in ('started','answered') else None,
                                session=row['session'].lower(),provider=row['provider'],
                                turn_id=clean(row.get('turn_id'),160) or None,items=items))
    return {'rows':entries,'cursor':{'identity':identity,'offset':offset+end},
            'remaining':max(0,stat.st_size-offset-end)}

result={}
triage=globals().get('TRIAGE')
if triage is not None:
    target=Path(cfg['triage_path']).expanduser()
    try:
        expires=datetime.fromisoformat(triage['expires_at']).timestamp()
        now=datetime.now(timezone.utc).timestamp()
        if not now < expires <= now+660 or len(triage['pairs'])>2000:
            raise ValueError('Invalid terminal mirror.')
        if any(not re.fullmatch(r'(?:claude|codex)-[a-z0-9-]{36}',session)
               or not isinstance(key,str) or not key or len(key)>120 for session,key in triage['pairs']):
            raise ValueError('Invalid terminal mirror identity.')
        with tempfile.NamedTemporaryFile(mode='w',dir=target.parent,delete=False) as handle:
            temp=Path(handle.name)
            try:
                json.dump(triage,handle,separators=(',',':'))
                handle.flush()
                os.fsync(handle.fileno())
                temp.replace(target)
            finally:
                temp.unlink(missing_ok=True)
        result['triage_digest']=triage['digest']
    except (OSError,ValueError,TypeError,KeyError):
        pass
for name,source in cfg['sources'].items():
    try:
        path=Path(source['path']).expanduser()
        if name=='transitions':
            result[name]=transitions(path,cfg.get('cursor') or {})
        elif name.startswith('worklog:'):
            files=[path]
            if source.get('history') and path.name=='TODO.md':
                archives=sorted(path.parent.glob('DONE-????-??.md'))
                if (path.parent/'DONE.md').is_file():archives.append(path.parent/'DONE.md')
                files=archives+[path]
            signature=['owners-v3',[[f.name,st.st_mtime_ns,st.st_size] for f in files for st in [f.stat()]]]
            if signature==source.get('signature'):
                result[name]={'unchanged':True}
            else:
                indexed={}
                for f in files:
                    for row in rows(f,name,source['project_id']):
                        indexed[row['task_id']]=row
                result[name]={'rows':list(indexed.values()),'signature':signature}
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
            sources['worklog:'+project]={'path':path,'project_id':project,'history':row.get('history') is True}
    triage_path = value.get('triage_path')
    transition_path = sources.get('transitions', {}).get('path')
    if triage_path is None and (host, transition_path) == LEGACY_TRIAGE_SOURCE:
        triage_path = str(Path(transition_path).with_name('workspace_task_triage.json'))
    if not isinstance(triage_path, str) or not triage_path.startswith(('/', '~/')) or triage_path == transition_path:
        triage_path = None
    return {'host':host,'alias':alias,'sources':sources,'project_map':projects,'triage_path':triage_path} if sources else None


def collect(setting,cursor):
    request=json.dumps({'sources':setting['sources'],'cursor':cursor,'triage_path':setting.get('triage_path')},separators=(',',':'))
    command='python3 - ' + shlex.quote(request)
    mirror=setting.get('triage_payload')
    script=(f'TRIAGE={mirror!r}\n' if mirror is not None else '')+REMOTE
    result=subprocess.run([*SSH,setting['alias'],command],input=script,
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


def terminal_mirror(data, setting, now, prior):
    if not setting.get('triage_path'):
        return None
    from task_management import Management
    try:
        events=Management(data/'task-management.json').events()
    except (OSError,ValueError):
        return None
    latest={}
    for event in events:
        row=event.get('task')
        if row and event.get('actor')=='human' and event.get('action') in {'complete','drop','undo','reopen'}:
            latest[row['id']]=event
    identities=set()
    for event in latest.values():
        row=event['task']
        key=row.get('task_key')
        if event['action'] in {'undo','reopen'} or row.get('host_id')!=setting['host'] or not isinstance(key,str):
            continue
        key='-'.join(re.findall(r'[^\W_]+',key.casefold())[:12])[:120]
        if not key:
            continue
        for session in [row.get('session_key'),*(row.get('session_keys') or ())]:
            if isinstance(session,str) and re.fullmatch(r'(?:claude|codex)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',session,re.I):
                identities.add((session.lower(),key))
    if len(identities)>2000:
        return None
    pairs=sorted(identities)
    digest=hashlib.sha256(json.dumps(pairs).encode()).hexdigest()
    if prior.get('digest')==digest and now-prior.get('sent_at',0)<300:
        return None
    return {'schema':1,'pairs':pairs,'digest':digest,
            'expires_at':datetime.fromtimestamp(now+600,timezone.utc).isoformat()}


def refresh(data=DATA, fetch=collect, clock=time.time, cache_name='workspace_tasks.json'):

    """Keep last-known rows per file and publish source health together."""
    global SNAPSHOT
    setting=config(data)
    if not setting:
        with LOCK:
            SNAPSHOT={}
        return
    host=setting['host']
    cache=data/'remote'/host/cache_name
    with LOCK:
        previous=copy.deepcopy(SNAPSHOT) if SNAPSHOT.get('host')==host else {}
    if not previous:
        try:
            path=cache if cache.exists() else cache.with_name('workspace_tasks.json')
            previous=json.loads(path.read_text())
        except (OSError,ValueError):
            previous={}
    state={'host':host,'project_map':setting['project_map'],'sources':{}}
    now=clock()
    old=previous.get('sources',{})
    state['typed_receipts']=True
    prior_mirror=previous.get('triage_mirror') or {}
    state['triage_mirror']=prior_mirror
    mirror=terminal_mirror(data,setting,now,prior_mirror)
    if mirror is not None:
        setting['triage_payload']=mirror
    for name,source in setting['sources'].items():
        if name.startswith('worklog:'):
            source['signature']=old.get(name,{}).get('signature')
    try:
        cursor=(old.get('transitions') or {}).get('cursor') if previous.get('typed_receipts') else None
        remote=fetch(setting,cursor)
        if not isinstance(remote,dict):
            raise ValueError('Invalid remote result.')
    except (OSError,subprocess.SubprocessError,ValueError):
        remote={}
    if mirror is not None and remote.get('triage_digest')==mirror['digest']:
        state['triage_mirror']={'digest':mirror['digest'],'sent_at':now}
    for name in setting['sources']:
        prior=old.get(name,{})
        observation=remote.get(name) or {}
        if observation.get('unchanged') and 'rows' in prior:
            state['sources'][name]=dict(prior,last_attempt=now,last_ok=now,error=None)
            continue
        if 'rows' not in observation:
            state['sources'][name]={**prior,'last_attempt':now,
                                    'error':observation.get('error','unreachable')}
            continue
        rows=observation['rows']
        if name=='transitions':
            dedup={item['event_id']:item for item in prior.get('rows',[])}
            for item in rows:
                dedup[item['event_id']]=item
            rows=list(dedup.values())
        state['sources'][name]={'last_ok':now,'last_attempt':now,'rows':rows,
                                **{k:observation[k] for k in ('cursor','remaining','signature') if k in observation}}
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
            heading=row.get('thread_label') or 'Unassigned to a thread'
            if re.fullmatch(r'(?:thread:\s*)?(?:none|unassigned|n/a|no thread)',heading,re.I):
                heading='Unassigned to a thread'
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
