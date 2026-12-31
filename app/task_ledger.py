"""Read-only portfolio projection from Library's recorded task evidence."""
from collections import Counter, defaultdict
import re
from task_capture import SOURCES, fingerprint, normalize_plan
from remote_task_observer import thread_flags
from task_management import Management, Rejected

ACTIVE={'queued','running','waiting','waiting_for_input'}
NATIVE_KEY=re.compile(r'^(claude|codex)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:-agent-[0-9a-f]+)?$',re.I)
PLAN_SOURCES={*SOURCES.values(),'claude-tasks','library-plan'}


def _turn_task_identity(row):
    title=' '.join(str(row.get('title') or '').split()).casefold()
    turn=row.get('turn_id')
    return (row.get('session_key'),turn,title) if turn and title else None


def _structured_counts(rows):
    return Counter(_turn_task_identity(row) for row in rows if row.get('source') in PLAN_SOURCES)


def _overlaps_plan(row,counts):
    identity=_turn_task_identity(row)
    return bool(identity and counts[identity]==1)


def _registry_task_id(value):
    value=str(value or '').strip().upper()
    return value if re.fullmatch(r'T-\d+',value) else None


def _run_key(run,index):
    provider=run.get('provider')
    session=run.get('session_id')
    native=f'{provider}-{session}' if provider and session else None
    if native in index:
        return native
    return run.get('conversation_key') or native or run.get('key')


def _sort_at(at):
    return str(at or '').replace('+00:00','Z')


def build(index, projects, runs, session_key=None, active_run_ids=(), turn_entries=(), thread_links=None):
    labels={p['id']:p.get('name','') for p in projects.get('projects',[]) if p.get('id')}
    assignments=projects.get('assignments') or {}
    scopes=defaultdict(list)
    native_scopes=set()
    managed=0
    for key,meta in index.items():
        if session_key and key!=session_key:
            continue
        ev=meta.get('task_evidence') or {}
        source=SOURCES.get(meta.get('source'))
        if not source or not ev:
            continue
        native_scopes.add(key)
        plans=ev.get('plans') or ({'':ev['plan']} if ev.get('plan') else {})
        scopes[key].extend((plan,source,None) for plan in plans.values())
        scopes[key].extend(({'items':[dict(item,id='native-'+native_id)],'at':item.get('at'),
                             'turn_id':item.get('turn_id'),'host_id':item.get('host_id'),'individual':True}, 'claude-tasks',None)
                           for native_id,item in (ev.get('tasks') or {}).items())
    for run in runs:
        key=_run_key(run,index)
        if not key or session_key and key!=session_key:
            continue
        history=run.get('task_plan_history') or {}
        plan=normalize_plan(run.get('task_plan'))
        if not history and plan is None:
            continue
        managed+=1
        source=SOURCES.get(run.get('provider'),'library-plan')
        if history:
            scopes[key].extend((entry,source,run) for entry in history.values())
        else:
            scopes[key].append(({'items':plan,'at':run.get('task_plan_at') or run.get('updated_at'),
                                 'turn_id':run.get('task_plan_turn')},source,run))
    tasks=[]
    for key,captures in scopes.items():
        meta=index.get(key) or {}
        thread=meta.get('root_key') or key
        root=index.get(thread) or meta
        project=assignments.get(key) or assignments.get(thread)
        # Replace only the same provider turn's list. Individual native tasks
        # are continuously updated by an exact provider task ID.
        latest={}
        for capture,source,run in sorted(captures,key=lambda row:_sort_at(row[0].get('at'))):
            turn=capture.get('turn_id')
            cid=(source, capture['items'][0]['id']) if capture.get('individual') else ('plan',turn or '')
            latest[cid]=(capture,source,run)
        unique={}
        for capture,source,run in sorted(latest.values(),key=lambda row:_sort_at(row[0].get('at'))):
            turn=capture.get('turn_id')
            execution=run or {}
            run_id=execution.get('id')
            observed_turn=active_run_ids.get(run_id) if isinstance(active_run_ids,dict) else execution.get('task_plan_turn')
            live=bool(turn and run_id in active_run_ids and execution.get('status') in ACTIVE and observed_turn==turn)
            host=execution.get('host_id') or capture.get('host_id') or meta.get('task_evidence_host') or (meta.get('node') if '+' not in str(meta.get('node','')) else None)
            for item in capture['items']:
                if item.get('deleted'):
                    continue
                if capture.get('individual'):
                    identity=fingerprint(key,'native',item['id'])
                else:
                    identity=fingerprint(key,'plan',turn or '',item['id'])
                unique[identity]={'id':identity,'title':item['title'],'status':item['status'],'session_key':key,
                     'project_id':project,'project_label':labels.get(project),'thread_id':thread,
                     'thread_label':root.get('title') or root.get('title_seed') or root.get('task_title'),
                     'session_title':meta.get('title') or meta.get('task_title'),
                     'host_id':host,'provider':execution.get('provider') or meta.get('source'),
                     'owner':meta.get('agent_label') or execution.get('provider'),
                     'updated_at':capture.get('at'),'source':source,'turn_id':turn,'run_id':execution.get('id'),
                     'live':live,'availability':'live' if live else 'recorded',
                     'evidence': 'Provider task checklist marked complete' if item['status']=='done' else None,
                     'execution_status':execution.get('status') if live else None}
        tasks.extend(unique.values())
    plan_counts=_structured_counts(tasks)
    for row in turn_entries:
        key=row.get('session_key')
        if not key or session_key and key!=session_key or _overlaps_plan(row,plan_counts):
            continue
        thread=(index.get(key) or {}).get('root_key') or key
        project=row.get('project_id') or assignments.get(key) or assignments.get(thread)
        tasks.append({**row,'project_id':project,'project_label':row.get('project_label') or labels.get(project)})
    if thread_links:
        for task in tasks:
            link=thread_links.get(task['session_key'])
            if link:
                task['thread_id']=link['thread_id']
                task['thread_label']=link.get('thread_title') or task.get('thread_label')
    tasks.sort(key=lambda row:(_sort_at(row.get('updated_at')),row['id']),reverse=True)
    return {'ok':True,'tasks':tasks,
            'coverage':{'managed_runs':managed,'indexed_sessions':len(native_scopes),
                        'source_scope':'library-runs-and-indexed-native-sessions',
                        'policy':'provider-recorded' if not turn_entries else 'provider-and-turn-evidence','remote':'synced-transcript-mirror'}}


def merge_observations(payload, observed, session, projects, remote_receipts=(), local_threads=(), local_links=None, known_sessions=None):
    host=observed.get('host_id')
    project_map=observed.get('project_map') or {}
    registered={}
    assignments=projects.get('assignments') or {}
    link_pairs=defaultdict(set)
    for key,link in (*((local_links or {}).items()), *observed['links'].items()):
        if not NATIVE_KEY.fullmatch(key):
            continue
        source_project=link.get('project_id') or link.get('project')
        project=project_map.get(source_project,source_project)
        if project and assignments.get(key) in (None,project):
            link_pairs[key].add((project,link['thread_id']))
    accepted_links=defaultdict(set)
    for key,pairs in link_pairs.items():
        if len(pairs)==1:
            accepted_links[next(iter(pairs))].add(key)
    for thread in (*observed['registered_threads'], *local_threads):
        source_project=thread.get('project_id') or thread.get('project')
        project=project_map.get(source_project,source_project)
        key=(project,thread['id'])
        source_host=thread.get('host_id') or 'mac'
        host_ids=sorted({source_host,*registered.get(key,{}).get('host_ids',[])})
        session_keys=sorted(accepted_links[key])
        registered[key]={**thread,'project_id':project,'host_id':source_host,'host_ids':host_ids,
                         'session_keys':session_keys,'session_key':session_keys[0] if len(session_keys)==1 else None,
                         **thread_flags(thread.get('status'))}
    payload['registered_threads']=sorted(registered.values(),key=lambda row:(
        not row['active'],row['historical'],str(row.get('title') or '').casefold()))
    payload['coverage']['remote_sources']=[{'host_id':host,'sources':observed['coverage']}] if host else []
    if not host:
        return payload
    links=observed['links']
    labels={p['id']:p.get('name') for p in projects.get('projects',[])}
    task_rows={row['id']:dict(row) for row in payload['tasks']}
    projects_by_session={row['session_key']:row.get('project_id') for row in task_rows.values()}
    receipts_by_registry_task=defaultdict(list)
    worklog_ids={(row['project_id'],row['task_id']) for row in observed['worklogs']}
    plan_counts=_structured_counts(task_rows.values())
    for receipt in observed['receipts']:
        key=f"{receipt['provider']}-{receipt['session']}"
        project=assignments.get(key) or projects_by_session.get(key) or links.get(key,{}).get('project_id')
        if not project:
            continue
        for item in receipt['items']:
            task_id=_registry_task_id(item['key'])
            if (project,task_id) in worklog_ids:
                receipts_by_registry_task[project,task_id].append((_sort_at(receipt.get('observed_at') or receipt.get('ts')),key))
    status=observed['coverage'].get('transitions',{}).get('state')
    for row in remote_receipts:
        key=row['session_key']
        if session and key!=session:
            continue
        before=task_rows.get(row['id'])
        if before and _sort_at(before.get('updated_at'))>=_sort_at(row.get('updated_at')):
            continue
        if _overlaps_plan(row,plan_counts):
            task_rows.pop(row['id'],None)
            continue
        project=assignments.get(key) or row.get('project_id') or links.get(key,{}).get('project_id')
        if (project,_registry_task_id(row.get('task_key'))) in worklog_ids:
            task_rows.pop(row['id'],None)
            continue
        availability='stale' if status=='stale' else 'recorded'
        task_rows[row['id']]={**row,'host_id':host,'live':False,'availability':availability,
                              'project_id':project,'project_label':labels.get(project) or row.get('project_label')}
    for row in observed['worklogs']:
        project=row['project_id']
        receipts=sorted(receipts_by_registry_task[project,row['task_id']],reverse=True)
        session_keys=list(dict.fromkeys(key for _,key in receipts))
        assigned=row.get('assigned_session_key')
        if assigned and known_sessions is not None and assigned in known_sessions and assigned not in session_keys:
            session_keys.insert(0,assigned)
        source_key=row.get('source_session_key')
        if known_sessions is None or source_key not in known_sessions:
            source_key=None
        if session and session not in session_keys and session != source_key:
            continue
        key=session if session in session_keys else (session_keys[0] if session_keys else None)
        task_rows[row['id']]={**row,'session_key':key,'session_keys':session_keys,'source_session_key':source_key,
                              'project_label':labels.get(project),'updated_at':row.get('updated_at')}
    for row in task_rows.values():
        link=links.get(row.get('session_key'))
        if link and row.get('source')!='project-worklog' and row.get('project_id') in (link['project_id'],None,''):
            row['thread_id']=link['thread_id']
            row['thread_label']=link['thread_title']
            row['thread_status']=link.get('thread_status')
            row['thread_section']=thread_flags(row['thread_status'])['section']
            if not row.get('project_id'):
                row['project_id']=link['project_id']
                row['project_label']=labels.get(link['project_id'])
    payload['tasks']=sorted(task_rows.values(),key=lambda row:(_sort_at(row.get('updated_at')),row['id']),reverse=True)
    return payload


def snapshot_tasks(session=None):
    import broker
    import json_cache
    controller=broker.instance()
    with controller.lock:
        active={rid:ctrl.get('turn_id') for rid,ctrl in controller.active.items() if ctrl.get('turn_open')}
    runs=controller.store.list(summaries=True, task_history=True)
    index=json_cache.latest(broker.DATA/'index.json',{})
    projects=json_cache.latest(broker.DATA/'projects.json',{})
    from remote_task_observer import view
    observed=view()
    try:
        import turn_ledger
    except ModuleNotFoundError as error:
        if error.name!='turn_ledger':
            raise
        turn_entries=[]
        links={}
        remote_receipts=[]
        local_threads=[]
        session_observations=[]
        recorded={}
    else:
        index=turn_ledger.enriched_index(index,broker.DATA)
        turn_entries=turn_ledger.entries(index,runs)
        links=turn_ledger.thread_links()
        local_threads=turn_ledger.registered_threads()
        recorded=turn_ledger.recorded_sessions()
        remote_receipts=turn_ledger.receipt_rows(observed['receipts'],index,observed['host_id'],include_cancelled=True) if observed['receipts'] else []
        session_observations=turn_ledger.observations(index,projects,observed,links,session)
    payload=build(index,projects,runs,session,active,turn_entries,links)
    payload['observed_sessions']=session_observations
    payload['recorded_sessions']=recorded
    return merge_observations(payload,observed,session,projects,remote_receipts,local_threads,links,index), projects


def get_tasks(req, query, body):
    import broker
    session=query.get('session_key')
    if session and (len(session)>220 or not all(c.isalnum() or c in '-_.' for c in session)):
        return {'ok':False,'error':'Invalid session key.'},400
    manager=Management(broker.DATA/'task-management.json')
    linked=bool(session and session in manager.continuation_sessions())
    payload,projects=snapshot_tasks(None if linked else session)
    result=manager.project(payload,projects,session)
    if linked:
        def belongs(row):
            return session in {row.get('session_key'),row.get('source_session_key'),*(row.get('session_keys') or ())}
        result['tasks']=[row for row in result['tasks'] if belongs(row)]
        result['dropped_tasks']=[row for row in result['dropped_tasks'] if belongs(row)]
    return result


def post_tasks(req, query, body):
    import broker
    try:
        payload,projects=snapshot_tasks()
        return Management(broker.DATA/'task-management.json').record(body,payload,projects)
    except Rejected as error:
        return {'ok':False,'error':str(error)},error.status


ROUTES={('GET','/api/tasks'):get_tasks,('POST','/api/tasks'):post_tasks}
