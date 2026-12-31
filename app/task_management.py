"""Human task decisions and thread edits shared by the primary API and upgrade bridge."""
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
import csv
import fcntl
import json
import os
from pathlib import Path
import re
import tempfile
from urllib.parse import unquote, urlsplit
from uuid import uuid4

CURATION = Path(__file__).resolve().parent / "data/task_thread_curation.json"
DAILY_PLAN = CURATION.with_name('daily-plan.json')
DAILY_ACTIONS = {'daily_add', 'daily_check', 'daily_carry'}
NATIVE_KEY = re.compile(r'(?:claude|codex)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:-agent-[0-9a-f]+)?', re.I)
TASK_ACTIONS = {'complete': 'completed', 'drop': 'dropped', 'undo': None, 'reopen': None}
TASK_CONTINUE = 'task_continue'
UNFILED_ID, UNFILED_TITLE = 'one-off-requests', 'One-off requests'
FINISHED_CHAT_AFTER = timedelta(hours=24)
# Words too common in request titles to say which thread a chat belongs to.
TOPIC_STOP = frozenset(('a about add all an and are as at be before by chat chats check code command fix for from how in into is it its '
    'make my new no not of on one or out page per plan project remove report request review rules run show task tasks test that the '
    'thread threads to up update use view what when why with work workspace').split())
THREAD_ACTIONS = {'thread_create', 'thread_rename', 'thread_move', 'thread_archive', 'thread_restore', 'thread_cancel', 'thread_merge', 'thread_revive', 'thread_merge_many', 'project_place'}


class Rejected(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def read_json(path, missing):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return missing


@contextmanager
def locked(path):
    with path.with_suffix('.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def write_json(path, value):
    fd, temp = tempfile.mkstemp(prefix='.'+path.stem+'-', dir=path.parent)
    try:
        with os.fdopen(fd, 'w') as out:
            json.dump(value, out, ensure_ascii=False, separators=(',', ':'))
            out.flush()
            os.fsync(out.fileno())
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def day(value):
    if isinstance(value,str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}',value):
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError:
            pass
    raise Rejected('Enter a valid calendar date.')


def topic_words(text):
    return [word[:-1] if len(word) > 3 and word.endswith('s') and not word.endswith('ss') else word
            for word in re.findall(r'[a-z0-9]+', str(text or '').casefold())]


def topic_index(rows):
    """(key, declared keywords, distinctive words) per thread. A word shared by three or more threads picks none."""
    index = []
    for key, row in rows:
        phrases = [topic_words(phrase) for phrase in str(row.get('keywords') or '').split(',')]
        words = {word for phrase in [*phrases, topic_words(row.get('title'))] for word in phrase
                 if word not in TOPIC_STOP and len(word) > 2}
        keywords = {' '+' '.join(phrase)+' ' for phrase in phrases
                    if len(phrase) > 1 or (phrase and phrase[0] not in TOPIC_STOP)}
        index.append((key, keywords, words))
    seen = {}
    for _, _, words in index:
        for word in words:
            seen[word] = seen.get(word, 0) + 1
    return [(key, phrases, {word for word in words if seen[word] < 3}) for key, phrases, words in index]


def topic_thread(text, index, project):
    """The one thread this text is clearly about (a keyword phrase or two distinctive words), else None."""
    words = topic_words(text)
    joined, present = ' '+' '.join(words)+' ', set(words)
    scores = []
    for key, keywords, vocabulary in index:
        hits = [keyword for keyword in keywords if keyword in joined]
        word_hits = len(vocabulary & present)
        if word_hits > 1 or any(len(keyword.split()) > 1 for keyword in hits):
            scores.append(((2*len(hits)+word_hits, key[0] == project), key))
    scores.sort(reverse=True)
    if not scores or (len(scores) > 1 and scores[0][0] == scores[1][0]):
        return None
    return scores[0][1]


def close_finished_chats(rows, observed, now=None):
    """One-off chats that have ended: their unfinished rows are done items, unless one waits on her or is blocked."""
    rows = list(rows)
    cutoff = (now or datetime.now(timezone.utc)) - FINISHED_CHAT_AFTER
    running = {row.get('session_key') for row in observed if row.get('status') == 'reported'}
    running.update(row.get('session_key') for row in rows if row.get('live') is True)
    last = {}
    for row in rows:
        key = row.get('session_key')
        last[key] = max(last.get(key, cutoff-timedelta(days=3650)), _task_timestamp(row.get('updated_at')))
    for row in rows:
        key = row.get('session_key')
        if (row.get('thread_id') == UNFILED_ID and row.get('status') in {'todo','doing'} and row.get('triage') is None
                and row.get('waiting_on') != 'user' and not future_schedule(row.get('scheduled_for'))
                and key not in running and last[key] < cutoff):
            row.update(status='done', chat_ended=True, evidence='Chat ended; result not verified')
            row.pop('activity', None)


def folder_aliases(projects, allowed, aliases, registry):
    """Resolve folder-derived project IDs through their registered host and root."""
    if not registry.is_file():
        return aliases
    with registry.open() as stream:
        records = {row['name']: row for row in csv.DictReader(stream, delimiter='\t')}
    candidates = {}
    for key, row in records.items():
        owner = key
        visited = set()
        while owner in records and owner not in allowed and owner not in visited:
            visited.add(owner)
            owner = records[owner].get('parent')
        if owner not in allowed or records.get(owner, {}).get('kind') == 'group':
            continue
        for field in ('root', 'aliases', 'sc_root', 'private_root'):
            for root in row.get(field, '').split('|'):
                if root.startswith('/'):
                    host = 'mac' if root.startswith('/Users/') else 'sc'
                    candidates.setdefault((host, str(Path(root))), set()).add(owner)
    resolved = dict(aliases)
    for row in projects:
        key, folder = row['id'], row.get('workspace')
        if key in allowed or key in resolved or not folder or not folder.startswith('/'):
            continue
        host = row.get('workspace_host') or ('mac' if folder.startswith('/Users/') else 'sc')
        path = Path(folder)
        for root in (path, *path.parents):
            matches = candidates.get((host, str(root)))
            if matches:
                if len(matches) == 1:
                    resolved[key] = next(iter(matches))
                break
    return resolved


class Management:
    def __init__(self, state_path, curation_path=None, daily_path=None):
        self.path = state_path
        self.daily_path = daily_path if daily_path is not None else DAILY_PLAN
        self.curation_path = curation_path if curation_path is not None else CURATION

    def events(self):
        return read_json(self.path, [])

    def continuation_sessions(self):
        sessions = set()
        for entry in self.events():
            for event in entry.get('steps', [entry]):
                if event.get('action') != TASK_CONTINUE:
                    continue
                for field in ('task', 'continuation_task'):
                    row = event.get(field) or {}
                    sessions.update(key for key in (
                        *(row.get('session_keys') or ()), row.get('session_key'), row.get('source_session_key'))
                        if isinstance(key, str) and NATIVE_KEY.fullmatch(key))
        return sessions

    def lock(self):
        return locked(self.path)

    def save(self, events):
        write_json(self.path, events)

    def daily_plan(self):
        plan = read_json(self.daily_path, {'items':[]})
        if not isinstance(plan, dict) or not isinstance(plan.get('items'), list):
            raise Rejected('The daily checklist could not be read.', 409)
        if any(not isinstance(row,dict) or not isinstance(row.get('id'),str) for row in plan['items']):
            raise Rejected('The daily checklist contains an invalid item.',409)
        return plan

    def record_daily(self, action, body, current=None):
        item_id = identifier(body.get('item_id'))
        prepared = None
        if action == 'daily_add':
            project_id = canonical_request_project(current, body.get('project_id'))
            if project_id not in {row['id'] for row in current['managed_projects']}:
                raise Rejected('Choose an existing project.',404)
            prepared = {'id':item_id,'date':day(body.get('date')),'title':title(body),
                        'project_id':project_id,'status':'open'}
            for field in ('notes','session_key','url','path','thread_id'):
                value = body.get(field)
                if value is None or value == '':
                    continue
                if not isinstance(value,str) or len(value)>2048 or any(ord(ch)<32 and ch not in '\n\t' for ch in value):
                    raise Rejected('Invalid checklist '+field.replace('_',' ')+'.')
                value = value.strip()
                if field == 'session_key' and not NATIVE_KEY.fullmatch(value):
                    raise Rejected('Choose an exact session.')
                if field == 'url':
                    try:
                        url = urlsplit(value)
                        allowed = url.scheme in {'http','https'} and url.hostname and not url.username and not url.password
                    except ValueError:
                        allowed = False
                    mail = re.fullmatch(r'message://<[^<>/@\s?#\\]+@[^<>/@\s?#\\]+>',unquote(value),re.I)
                    if not allowed and not mail:
                        raise Rejected('Enter a web link or an exact Apple Mail message link.')
                if field == 'path' and not Path(value).is_absolute():
                    raise Rejected('Enter an absolute local file path.')
                if field == 'thread_id' and not any(row['id']==value and row['project_id']==project_id for row in current['registered_threads']):
                    raise Rejected('Choose a thread in this project.')
                if value:
                    prepared[field] = value
        self.daily_path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
        with locked(self.daily_path):
            plan = self.daily_plan()
            items = plan['items']
            row = next((item for item in items if item['id']==item_id),None)
            if action == 'daily_add':
                if row is not None and row != prepared:
                    raise Rejected('Checklist item already exists.',409)
                if row is None:
                    row = prepared
                    items.append(row)
                    write_json(self.daily_path, plan)
            elif row is None:
                raise Rejected('Checklist item is unavailable.',404)
            elif action == 'daily_check':
                done = body.get('done')
                if not isinstance(done,bool):
                    raise Rejected('Choose completed or open.')
                status = 'done' if done else 'open'
                if status != row['status']:
                    row['status'] = status
                    write_json(self.daily_path, plan)
            else:
                source = day(body.get('from_date'))
                destination = day(body.get('date'))
                if destination <= source or row['status'] != 'open':
                    raise Rejected('Only unfinished items can move to a later day.',409)
                if row['date'] != destination:
                    if row['date'] != source:
                        raise Rejected('This item already moved. Refresh before carrying it again.',409)
                    row['date'] = destination
                    write_json(self.daily_path, plan)
        return {'ok':True,'item':row}

    def project(self, payload, projects, session=None, events=None):
        config = read_json(self.curation_path, None)
        curated = config is not None
        config = config or {}
        allowed = config.get('project_ids', [])
        project_aliases = config.get('project_aliases', {})
        if curated and self.curation_path == CURATION:
            registry = Path(__file__).resolve().parent.parent/'orchestrator-dashboard/goals/registry/projects.tsv'
            project_aliases = folder_aliases(projects.get('projects', []), allowed, project_aliases, registry)
        project_labels = {**{row['id']: row.get('name') for row in projects.get('projects', [])},
                          **config.get('project_labels', {})}
        project_labels = {key: (value[:1].upper() + value[1:] if isinstance(value, str) else value) for key, value in project_labels.items()}
        project_order = allowed if curated else list(project_labels)
        aliases = config.get('aliases', {})

        def canonical_project(value):
            return project_aliases.get(value, value)

        def canonical_thread(project, thread):
            alias = aliases.get(f"{project}/{thread}", aliases.get(thread, thread))
            if isinstance(alias, dict):
                return canonical_project(alias.get('project_id') or project), alias.get('thread_id') or thread
            return canonical_project(project), alias

        threads = {}
        links = {}
        configured_links = {}
        managed = set()
        for row in payload.get('registered_threads', ()):
            source = row.get('project_id')
            key = canonical_thread(source,row['id'])
            project_id, target = key
            current = threads.get(key, {})
            if source == project_id and row['id'] == target:
                threads[key] = {**current, **row, 'id':target, 'project_id':project_id}
            else:
                threads[key] = {**row, **current, 'id':target, 'project_id':project_id}
            parent = row.get('parent_id')
            if parent is not None and threads[key].get('parent_id') == parent:
                parent_project, parent_id = canonical_thread(source,parent)
                threads[key]['parent_id'] = parent_id if parent_project == project_id and parent_id != target else None
            if threads[key].get('section') == 'active' and project_id in allowed:
                managed.add(key)
            for key_value in row.get('session_keys', ()):
                if NATIVE_KEY.fullmatch(key_value):
                    links.setdefault(key_value.lower(), set()).add(key)
        for row in config.get('threads', ()):
            key = (row['project_id'], row['id'])
            if key[0] not in allowed:
                continue
            threads[key] = {**threads.get(key, {}), **row}
            managed.add(key)
            for session_key in row.get('session_keys', ()):
                if NATIVE_KEY.fullmatch(session_key):
                    configured_links.setdefault(session_key.lower(), set()).add(key)
        for session_key, target in config.get('session_aliases', {}).items():
            if (not NATIVE_KEY.fullmatch(session_key) or not isinstance(target,dict)
                    or not isinstance(target.get('thread_id'),str)):
                continue
            key = canonical_thread(target.get('project_id'),target['thread_id'])
            if key in threads:
                configured_links.setdefault(session_key.lower(),set()).add(key)
        links.update(configured_links)
        pinned = set(configured_links)

        decisions = {}
        continuations = {}
        redirects = {}
        merged_threads = []
        cancelled_tasks = {}
        cancelled_sessions = set()
        cancelled_origins = set()
        project_parents = {key: parent for key, parent in config.get('project_parents', {}).items()
                           if key in project_order and parent in project_order and key != parent}
        project_ordering = {}
        thread_ordering = {}
        log = self.events() if events is None else events
        for event in (step for entry in log for step in entry.get('steps', [entry])):
            if event.get('action') == TASK_CONTINUE:
                source = event.get('continuation_task_id')
                canonical = event.get('task_id')
                if isinstance(source, str) and isinstance(canonical, str):
                    continuations[source] = canonical
                continue
            if 'project' in event:
                row = event['project']
                project_parents[row['id']] = row['parent_id']
                if 'order' in row:
                    project_ordering[row['parent_id']] = row['order']
                continue
            if 'thread_order' in event:
                order = event['thread_order']
                thread_ordering[(order['project_id'], order['parent_id'])] = order['ids']
            if 'task' in event:
                decisions[event['task']['id']] = event
            else:
                row = event['thread']
                key = (row['project_id'], row['id'])
                previous = tuple(event['previous_key']) if event.get('previous_key') else key
                prior = threads.pop(previous, {})
                managed.discard(previous)
                merging = event['action'] == 'thread_merge'
                baseline = threads.get(key,{}) if merging else prior
                threads[key] = {**baseline, **row}
                managed.add(key)
                for session_key in row.get('session_keys', ()):
                    links[session_key.lower()] = {key}
                    pinned.add(session_key.lower())
                if event['action'] == 'thread_cancel':
                    cancelled_tasks.update((task_id, event['at']) for task_id in event.get('cancelled_task_ids', ()))
                if merging:
                    source = {**prior, **event['merged_thread'], 'merged_at':event['at']}
                    if source.get('effective_cancelled'):
                        cancelled_origins.add(previous)
                        cancelled_sessions.update(source['session_keys'])
                    merged_threads.append(source)
                if previous != key:
                    for old, new in [
                        (previous, key), *((child, (key[0], child[1])) for child in descendants(threads, previous))
                    ]:
                        for origin, destination in list(redirects.items()):
                            if destination == old:
                                if origin == new:
                                    redirects.pop(origin)
                                else:
                                    redirects[origin] = new
                        redirects[old] = new
                        if old != previous:
                            child = threads.pop(old)
                            if merging and child.get('parent_id') == previous[1]:
                                child['parent_id'] = key[1]
                            if merging and source.get('effective_cancelled'):
                                child['cancelled'] = True
                            threads[new] = {**child, 'project_id':new[0]}
                            if old in managed:
                                managed.remove(old)
                                managed.add(new)
                        for pairs in links.values():
                            if old in pairs:
                                pairs.remove(old)
                                pairs.add(new)

        def inherited_flag(key, flag):
            seen = set()
            while key in threads and key not in seen:
                seen.add(key)
                row = threads[key]
                if row.get(flag):
                    return True
                key = (row['project_id'], row.get('parent_id'))
            return False

        exact = {session:next(iter(values)) for session,values in links.items() if len(values) == 1}
        by_id = {}
        for key, row in threads.items():
            by_id.setdefault(key[1], []).append(key)

        def is_open(key):
            row = threads[key]
            return row.get('section') == 'active' and not row.get('archived') and not row.get('cancelled')

        recorded = {}
        for session_key, pairs in (payload.get('recorded_sessions') or {}).items():
            for project, thread_id in pairs:
                key = canonical_thread(project, thread_id)
                if key not in threads and len(by_id.get(key[1], ())) == 1:
                    key = by_id[key[1]][0]
                if key in threads:
                    counts = recorded.setdefault(session_key.lower(), {})
                    counts[key] = counts.get(key, 0) + 1
        topics = topic_index((key, row) for key, row in threads.items()
                             if key[0] in allowed and is_open(key) and row.get('source') != 'session-evidence')

        def home(row, scope, origin):
            """The thread a chat's row belongs under: her own link, the recorded session, then a clear topic match."""
            if scope in pinned and scope in exact:
                return exact[scope]
            project = canonical_project(row.get('project_id'))
            # A filing in another project than the chat's own is not trusted: a topic match must say so too.
            filed = recorded.get(scope, {})
            counts = {key: n for key, n in filed.items() if not project or key[0] == project}
            live = {key: n for key, n in counts.items() if is_open(key)}
            sole = None
            if len(filed) < 2:
                sole = origin if origin in threads else exact.get(scope) or next(iter(counts), None)
                if sole and is_open(sole):
                    return sole
            matched = (topic_thread(row.get('session_title'), topics, project)
                       or topic_thread(row.get('title'), topics, project))
            if matched:
                return matched
            if live:
                top = max(filed.values())
                best = [key for key, n in filed.items() if n == top]
                if len(best) == 1 and best[0] in live:
                    return best[0]
            # Recorded only on finished threads: it stays with the finished one, not among open one-offs.
            return sole or (max(counts, key=counts.get) if counts and not live else None)

        placed = {}
        if curated:
            threshold = datetime.now(timezone.utc) - timedelta(days=7)
            for row in [*payload.get('observed_sessions', ()), *payload.get('tasks', ())]:
                session_key = row.get('session_key')
                if not isinstance(session_key, str) or not NATIVE_KEY.fullmatch(session_key):
                    continue
                session_key = session_key.lower()
                project_id = canonical_project(row.get('project_id'))
                if row.get('status') == 'reported':
                    fresh = True
                else:
                    manual = decisions.get(row.get('id'), {}).get('action')
                    fresh = manual not in {'drop', 'complete'} and (
                        row.get('live') is True or row.get('status') in {'todo','doing','blocked'}
                        and recent(row.get('updated_at'), threshold))
                if not fresh or not substantive_title(row.get('session_title')):
                    continue
                key = home(row, session_key, canonical_thread(row.get('project_id'), row.get('thread_id')))
                if key is None:
                    if project_id not in allowed or session_key in links:
                        continue
                    # A chat is one request, never a thread: what matches nothing shares one row per project.
                    key = (project_id, UNFILED_ID)
                    threads.setdefault(key, {'id':UNFILED_ID, 'project_id':project_id, 'title':UNFILED_TITLE,
                                             'section':'active', 'source':'session-evidence', 'collapsed':True})
                if key in threads and threads[key].get('section') == 'active':
                    managed.add(key)
                    placed.setdefault(session_key, set()).add(key)
        for session_key, key in exact.items():
            placed.setdefault(session_key, set()).add(key)
        by_thread = {}
        for session_key, keys in placed.items():
            for key in keys:
                by_thread.setdefault(key, []).append(session_key)
        for key, row in threads.items():
            row['managed'] = key in managed or not curated
            row['parent_id'] = row.get('parent_id')
            row['effective_cancelled'] = inherited_flag(key,'cancelled')
            row['effective_archived'] = inherited_flag(key,'archived') or row['effective_cancelled']
            row['cancelled'] = bool(row.get('cancelled'))
            row['archived'] = bool(row.get('archived'))
            row['base_section'] = row.get('section') or 'other'
            row['section'] = 'historical' if row['effective_archived'] else row['base_section']
            row['active'] = row['section'] == 'active'
            row['historical'] = row['section'] == 'historical'
            session_keys = sorted(by_thread.get(key, ()))
            row['session_keys'] = session_keys
            row['session_key'] = session_keys[0] if len(session_keys) == 1 else None

        task_rows = {row['id']: dict(row) for row in payload.get('tasks', ())}
        # A linked task can be projected into either source chat, but only when that
        # chat is one of the two verified session identities recorded at link time.
        for event in (step for entry in log for step in entry.get('steps', [entry])):
            if event.get('action') != TASK_CONTINUE:
                continue
            for field in ('task', 'continuation_task'):
                original = event.get(field)
                if not isinstance(original, dict):
                    continue
                if not session or session in {original.get('session_key'), original.get('source_session_key'), *(original.get('session_keys') or ())}:
                    task_rows.setdefault(original.get('id'), dict(original))
        dropped = []
        for task_id, event in decisions.items():
            triage = TASK_ACTIONS[event['action']]
            reopened = event['action'] == 'reopen'
            if triage is None and not reopened:
                continue
            original = event['task']
            if task_id not in task_rows and (not session or session in {
                original.get('session_key'), original.get('source_session_key'), *(original.get('session_keys') or ())
            }):
                task_rows[task_id] = dict(original)
            if task_id not in task_rows:
                continue
            row = task_rows[task_id]
            if reopened:
                row.pop('triage', None)
                row.pop('triaged_at', None)
                if not newer(row.get('updated_at'), event['at']):
                    row.update(status='todo', updated_at=event['at'], live=False, evidence='Reopened in Command Center')
                    for field in ('activity','waiting_on','scheduled_for','dependency'):
                        row.pop(field, None)
                continue
            if event.get('stale') and newer(row.get('updated_at'), event['at']):
                continue
            row.update(triage=triage, triaged_at=event['at'])
            if (row.get('status') != 'done' and not (triage == 'dropped' and row.get('status') == 'cancelled')) or not row.get('evidence'):
                row['evidence'] = event.get('evidence') or ('Dropped in Command Center' if triage == 'dropped' else 'Marked complete in Command Center')
            if triage == 'dropped':
                dropped.append(task_rows.pop(task_id))
            else:
                row['status'] = 'done'

        # Collapse only explicitly linked IDs. Receipts stay source-owned; the
        # canonical projection takes the newest observed row and unions provenance.
        groups = {}
        for source, canonical in continuations.items():
            groups.setdefault(canonical, set()).update((canonical, source))
        for canonical, members in groups.items():
            rows = [task_rows.pop(key) for key in members if key in task_rows]
            removed = [row for row in dropped if row.get('id') in members]
            dropped = [row for row in dropped if row.get('id') not in members]
            rows.extend(removed)
            if not rows:
                continue
            rows.sort(key=lambda row: (_task_timestamp(row.get('updated_at')), row.get('id') == canonical))
            merged = dict(rows[-1])
            merged['id'] = canonical
            merged['session_keys'] = sorted({key for row in rows for key in (
                *(row.get('session_keys') or ()), row.get('session_key'), row.get('source_session_key'))
                if isinstance(key, str) and NATIVE_KEY.fullmatch(key)})
            merged['session_key'] = session if session in merged['session_keys'] else (
                merged['session_keys'][0] if len(merged['session_keys']) == 1 else None)
            merged.pop('source_session_key', None)
            human = max((decisions[key] for key in members if key in decisions),
                        key=lambda event: _task_timestamp(event.get('at')), default=None)
            if human and human.get('action') in {'complete', 'drop'}:
                triage = TASK_ACTIONS[human['action']]
                merged.update(triage=triage, triaged_at=human['at'], status='done' if triage == 'completed' else 'todo')
                if not merged.get('evidence') or merged.get('evidence') in {'Marked complete in Command Center', 'Dropped in Command Center'}:
                    merged['evidence'] = 'Marked complete in Command Center' if triage == 'completed' else 'Dropped in Command Center'
            if merged.get('triage') == 'dropped':
                dropped.append(merged)
            else:
                task_rows[canonical] = merged
        for row in [*task_rows.values(), *dropped, *payload.get('observed_sessions', ())]:
            source = row.get('project_id')
            original_thread = row.get('thread_id')
            origin = canonical_thread(source,original_thread)
            project_id, _ = origin
            session_key = row.get('session_key')
            scope = session_key.lower() if isinstance(session_key,str) else None
            key = (home(row, scope, origin) if curated and scope else exact.get(scope)) or origin
            seen = set()
            while key in redirects and key not in seen:
                seen.add(key)
                key = redirects[key]
            thread = threads.get(key)
            if thread is None and curated and canonical_project(source) in allowed and scope:
                row.update(thread_id=UNFILED_ID, thread_label=UNFILED_TITLE)
            if thread is not None:
                project_id = thread['project_id']
                row.update(thread_id=thread['id'], thread_label=thread['title'], thread_section=thread['section'])
                if origin in redirects and origin != key:
                    row.update(source_thread_id=original_thread, source_project_id=source)
            last_cancel = cancelled_tasks.get(row.get('id'))
            decision = decisions.get(row.get('id'), {})
            recorded_cancel = last_cancel and not (decision.get('action') == 'reopen' and newer(decision['at'], last_cancel))
            cancelled = (recorded_cancel or scope in cancelled_sessions or origin in cancelled_origins
                         or thread is not None and thread['effective_cancelled'])
            if (row.get('id') and row.get('triage') is None and cancelled
                    and (recorded_cancel or row.get('status') not in {'done','cancelled'})):
                row.update(status='cancelled',cancelled_by_thread=True,
                           closed_at=last_cancel or (thread or {}).get('closed_at'), evidence='Thread cancelled in Command Center')
                row.pop('activity',None)
            if project_id:
                row.update(project_id=project_id, project_label=project_labels.get(project_id) or row.get('project_label'))
            if row.get('triage') is None and row.get('status') not in {'done','cancelled'}:
                if row.get('waiting_on') == 'user' or row.get('status') in {'waiting_for_input','awaiting_user'} or row.get('execution_status') == 'waiting_for_input':
                    row['activity'] = 'awaiting_user'
                elif row.get('stalled') is True and row.get('live') is True:
                    row['activity'] = 'stalled'
                elif future_schedule(row.get('scheduled_for')):
                    row['activity'] = 'scheduled'
        retire_superseded(task_rows.values())
        if curated:
            close_finished_chats(task_rows.values(), payload.get('observed_sessions', ()))
        stale = stale_sessions(task_rows.values(), payload.get('observed_sessions', ()))
        thread_rows = sorted(threads.values(), key=lambda row: (
            not row['active'], row['historical'], row['id'] == UNFILED_ID,
            placement_rank(thread_ordering.get((row['project_id'],row['parent_id']), ()),row['id']) or 10**9,
            str(row.get('title') or '').casefold(), row['id']))
        project_activity = {}
        for row in [*thread_rows, *task_rows.values()]:
            project = row.get('project_id')
            for field in ('updated_at','touched_at','last_activity','last_discussed','last_artifact_change'):
                value = row.get(field)
                if isinstance(value,str) and value > project_activity.get(project,''):
                    project_activity[project] = value
        project_rows = [{'id':key, 'name':project_labels.get(key) or key,
                         'updated_at':project_activity.get(key),
                         'parent_id':project_parents.get(key),
                         'position':placement_rank(project_ordering.get(project_parents.get(key), ()),key)}
                        for key in project_order]
        project_rows.sort(key=lambda row: row['updated_at'] or '',reverse=True)
        project_rows.sort(key=lambda row: row['position'] or 10**9)
        daily = {}
        if events is None and session is None and 'tasks' in payload:
            try:
                daily['daily_plan'] = self.daily_plan()
            except (Rejected, ValueError, OSError):
                daily['daily_error'] = 'Daily checklist unavailable.'
        payload = {key: value for key, value in payload.items() if key != 'recorded_sessions'}
        return {**payload, **daily, 'tasks': list(task_rows.values()), 'dropped_tasks': dropped,
                'registered_threads': thread_rows, 'stale_sessions': stale,
                'active_threads': [row for row in thread_rows if row['managed'] and row['active']
                                   and (not curated or row['project_id'] in allowed)],
                'managed_projects': project_rows,
                'project_parents': {key: parent for key,parent in project_parents.items() if parent},
                'merged_threads': merged_threads,
                'project_aliases': project_aliases,
                'management': {'tasks': True, 'threads': True, 'continuations': True,
                               'curated': curated, 'hierarchy': True, 'daily': True}}

    def record(self, body, snapshot, projects):
        if not isinstance(body, dict):
            raise Rejected('Expected a JSON object.')
        action = body.get('action')
        if isinstance(action,str) and action in DAILY_ACTIONS:
            try:
                current = self.project(snapshot, projects, events=self.events()) if action=='daily_add' else None
                return self.record_daily(action, body, current)
            except (json.JSONDecodeError, OSError) as error:
                raise Rejected('Daily checklist unavailable.',409) from error
        if not isinstance(action, str) or action not in TASK_ACTIONS.keys() | THREAD_ACTIONS | {TASK_CONTINUE, 'close_stale'}:
            raise Rejected('Unknown task or thread action.')
        supplied = body.get('mutation_id')
        mutation_id = identifier(supplied) if supplied is not None else uuid4().hex
        request = {key: value for key, value in body.items() if key != 'mutation_id'}
        with self.lock():
            events = self.events()
            prior = next((event for event in events if event['id'] == mutation_id), None)
            if prior:
                if prior['request'] != request:
                    raise Rejected('Mutation identity already used.', 409)
                return prior['result']
            current = self.project(snapshot, projects, events=events)
            event = {'id':mutation_id, 'at':datetime.now(timezone.utc).isoformat(),
                     'actor':'human', 'action':action, 'request':request}
            if action == TASK_CONTINUE:
                canonical_id = identifier(body.get('task_id'))
                continuation_id = identifier(body.get('continuation_task_id'))
                if canonical_id == continuation_id:
                    raise Rejected('Choose two different task IDs.')
                mapping = {}
                for old in events:
                    for step in old.get('steps', [old]):
                        if step.get('action') == TASK_CONTINUE:
                            mapping[step['continuation_task_id']] = step['task_id']
                if continuation_id in mapping or continuation_id in mapping.values() or canonical_id in mapping:
                    raise Rejected('This task ID is already linked. Use its canonical task ID.', 409)
                rows = {row['id']: row for row in [*current['tasks'], *current['dropped_tasks']]}
                canonical = rows.get(canonical_id)
                continuation = rows.get(continuation_id)
                if canonical is None or continuation is None:
                    raise Rejected('Both exact task IDs must be currently available.', 404)
                left_project, right_project = canonical.get('project_id'), continuation.get('project_id')
                left_thread, right_thread = canonical.get('thread_id'), continuation.get('thread_id')
                if not left_project or left_project != right_project or not left_thread or left_thread != right_thread:
                    raise Rejected('Tasks must have the same existing project and canonical thread.', 409)
                event.update(task_id=canonical_id, continuation_task_id=continuation_id,
                             task=canonical, continuation_task=continuation)
                result = {'ok':True, 'task':{'id':canonical_id, 'linked_task_id':continuation_id}}
            elif action in TASK_ACTIONS:
                task_id = identifier(body.get('task_id'))
                row = next((r for r in [*current['tasks'], *current['dropped_tasks']] if r['id'] == task_id), None)
                if row is None:
                    raise Rejected('Task is no longer available.', 404)
                event['task'] = row
                result = {'ok':True, 'task':{'id':task_id, 'triage':TASK_ACTIONS[action]}}
            elif action == 'close_stale':
                session_key = body.get('session_key')
                entry = next((row for row in current['stale_sessions'] if row['session_key'] == session_key), None)
                if entry is None:
                    raise Rejected('This session has no stale tasks.', 404)
                rows = {row['id']: row for row in current['tasks']}
                evidence = 'Closed as stale: session idle since ' + entry['idle_since'][:10]
                event['steps'] = [{'action':'drop', 'at':event['at'], 'task':rows[task_id], 'evidence':evidence, 'stale':True}
                                  for task_id in entry['task_ids']]
                result = {'ok':True, 'closed':entry['task_ids']}
            elif action == 'project_place':
                event['project'] = self.place_project(body, current)
                result = {'ok':True, 'project':event['project']}
            elif action == 'thread_merge_many':
                steps = self.merge_many(body, snapshot, projects, current, events)
                event['steps'] = steps
                result = {'ok':True, 'thread':steps[-1]['thread'],
                          'merged_threads':[step['merged_thread'] for step in steps]}
            else:
                row, previous = self.edit_thread(action, body, current)
                event.update(thread=row, previous_key=previous)
                result = {'ok':True, 'thread':row}
                if action == 'thread_merge':
                    event['merged_thread'] = merge_source(current, row, previous)
                    result['merged_thread'] = event['merged_thread']
                if action == 'thread_move' and 'before_thread_id' in body:
                    siblings = [r['id'] for r in current['active_threads']
                                if r['project_id'] == row['project_id'] and r['parent_id'] == row['parent_id']]
                    event['thread_order'] = {'project_id':row['project_id'],'parent_id':row['parent_id'],
                        'ids':place_before(siblings, row['id'], body['before_thread_id'])}
                if action == 'thread_cancel':
                    threads = {(r['project_id'],r['id']):r for r in current['registered_threads']}
                    branch = {previous,*descendants(threads,previous)}
                    event['cancelled_task_ids'] = [r['id'] for r in current['tasks'] if
                        (r.get('project_id'),r.get('thread_id')) in branch and r.get('status') not in {'done','cancelled'}]
            event['result'] = result
            self.save([*events, event])
            return result

    @staticmethod
    def place_project(body, current):
        project = canonical_request_project(current, body.get('project_id'))
        rows = {row['id']:row for row in current['managed_projects']}
        if project not in rows:
            raise Rejected('Unknown project.',404)
        parent = body.get('parent_id', rows[project]['parent_id'])
        if parent is not None:
            parent = canonical_request_project(current, parent)
            if parent not in rows:
                raise Rejected('Unknown parent project.',404)
        seen = {project}
        ancestor = parent
        while ancestor is not None:
            if ancestor in seen:
                raise Rejected('A project cannot be its own ancestor.')
            seen.add(ancestor)
            ancestor = rows.get(ancestor, {}).get('parent_id')
        result = {'id':project,'parent_id':parent}
        if 'before_project_id' in body:
            anchor = body['before_project_id']
            if anchor is not None:
                anchor = canonical_request_project(current, anchor)
            siblings = [key for key,row in rows.items() if row['parent_id'] == parent]
            result['order'] = place_before(siblings, project, anchor)
        return result

    def merge_many(self, body, snapshot, projects, current, events):
        sources = body.get('sources')
        if not isinstance(sources, list) or not 1 <= len(sources) <= 32 or any(not isinstance(row,dict) for row in sources):
            raise Rejected('Select one to 32 source threads.')
        keys = [(canonical_request_project(current, row.get('project_id')), identifier(row.get('thread_id')))
                for row in sources]
        if len(set(keys)) != len(keys):
            raise Rejected('Select distinct source threads.')
        threads = {(row['project_id'], row['id']):row for row in current['registered_threads']}
        selected = set(keys)
        keys.sort(key=lambda key: sum(key in descendants(threads, parent) for parent in selected), reverse=True)
        steps = []
        for project, thread in keys:
            row, previous = self.edit_thread('thread_merge', {**body,'thread_id':thread,'from_project_id':project}, current)
            steps.append({'action':'thread_merge','thread':row,'previous_key':previous,
                          'at':datetime.now(timezone.utc).isoformat(),'merged_thread':merge_source(current,row,previous)})
            current = self.project(snapshot, projects, events=[*events, *steps])
        return steps

    @staticmethod
    def edit_thread(action, body, current):
        threads = {(row['project_id'], row['id']):row for row in current['registered_threads']}
        project_ids = {p['id'] for p in current['managed_projects']}
        if action == 'thread_create':
            project = canonical_request_project(current, body.get('project_id'))
            row = {'id':'thread-'+uuid4().hex, 'project_id':project, 'title':title(body), 'section':'active'}
            previous = None
        else:
            thread_id = identifier(body.get('thread_id'))
            source_project = body.get('from_project_id')
            if source_project is not None:
                source_project = canonical_request_project(current,source_project)
            matches = [key for key in threads if key[1] == thread_id and (not source_project or key[0] == source_project)]
            if len(matches) != 1:
                raise Rejected('Thread identity is missing or ambiguous.', 409 if matches else 404)
            previous = matches[0]
            before = threads[previous]
            row = {key:before[key] for key in ('id','project_id','title','parent_id','archived','cancelled','status','merged_from','closed_at') if key in before}
            row['section'] = thread_base_section(before)
            row['session_keys'] = before['session_keys']
            project = row['project_id']
        if action == 'thread_merge':
            destination = canonical_request_project(current,body.get('project_id'))
            target = (destination,identifier(body.get('target_thread_id')))
            if destination not in project_ids or target not in threads:
                raise Rejected('Merge target does not exist in an allowed project.',404)
            children = list(descendants(threads,previous))
            if target == previous or target in children:
                raise Rejected('A thread cannot merge into itself or its descendant.')
            if destination != project and any((destination,key[1]) in threads for key in children):
                raise Rejected('A descendant already exists in the destination.',409)
            target_row = threads[target]
            merged = [{key:before[key] for key in ('id','project_id','title')},*before.get('merged_from',())]
            return {**target_row,'section':thread_base_section(target_row),
                    'session_keys':sorted(set(target_row['session_keys']) | set(before['session_keys'])),
                    'merged_from':[*target_row.get('merged_from',()),*merged]}, previous
        if action == 'thread_cancel':
            row.update(cancelled=True,status='cancelled',section='historical', closed_at=datetime.now(timezone.utc).isoformat())
        if action == 'thread_revive':
            row.update(archived=False,cancelled=False,status='active',section='active',closed_at=None)
        if action == 'thread_rename':
            row['title'] = title(body)
        if action in {'thread_archive', 'thread_restore'}:
            row['archived'] = action == 'thread_archive'
            row['closed_at'] = datetime.now(timezone.utc).isoformat() if row['archived'] else None
        if action in {'thread_move', 'thread_create'}:
            if action == 'thread_move':
                project = canonical_request_project(current,body['project_id']) if 'project_id' in body else project
            if project not in project_ids:
                raise Rejected('Unknown destination project.', 404)
            parent = body.get('parent_id', row.get('parent_id') if row['project_id'] == project else None)
            if parent is not None:
                parent = identifier(parent)
                if (project, parent) not in threads:
                    raise Rejected('Parent must be in the destination project.')
            seen = {row['id']}
            ancestor = parent
            while ancestor is not None:
                if ancestor in seen:
                    raise Rejected('A thread cannot be its own ancestor.')
                seen.add(ancestor)
                ancestor = threads.get((project, ancestor), {}).get('parent_id')
            if previous and previous[0] != project:
                moving = [previous, *descendants(threads, previous)]
                if any((project, key[1]) in threads for key in moving):
                    raise Rejected('A thread with that identity already exists in the destination.', 409)
            row.update(parent_id=parent, project_id=project)
        return row, previous


def newer(value, earlier):
    if not isinstance(value,str) or not isinstance(earlier,str):
        return False
    return _task_timestamp(value) > _task_timestamp(earlier)


def _task_timestamp(value):
    if not isinstance(value, str):
        return datetime.min.replace(tzinfo=timezone.utc)
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
        return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
    except ValueError:
        return datetime.min.replace(tzinfo=timezone.utc)


OPEN_TASK = {'todo', 'doing', 'blocked'}
STALE_SESSION_AFTER = timedelta(days=3)
REGISTRY_TASK = re.compile(r'T-\d+', re.I)


def _work_identity(row):
    """A registry task id, with the file path when the row names one; a bare path; or None."""
    path = row.get('path') if isinstance(row.get('path'), str) and row.get('path') else None
    task = next((str(value).upper() for value in (row.get('task_key'), row.get('task_id'))
                 if isinstance(value, str) and REGISTRY_TASK.fullmatch(value)), None)
    if task:
        return ('task', task, path)
    return ('path', path) if path else None


def _same_line_of_work(open_row, done):
    """A path alone is a coarse identity, so it counts only inside one session or one thread."""
    if _work_identity(open_row)[0] == 'task':
        return True
    return open_row.get('session_key') == done['session_key'] or (
        open_row.get('thread_id') is not None and open_row.get('thread_id') == done.get('thread_id'))


def retire_superseded(rows):
    """Close an open row when later work in the same project finished the same registry task (and file), or the same
    file in the same session or thread.

    Title similarity never closes a row.
    """
    rows = list(rows)
    finished = {}
    for row in rows:
        ident = _work_identity(row)
        if row.get('status') == 'done' and row.get('project_id') and row.get('session_key') and ident:
            finished.setdefault((row['project_id'], ident), []).append(row)
    for row in rows:
        ident = _work_identity(row)
        if row.get('status') not in OPEN_TASK or row.get('triage') is not None or not ident:
            continue
        later = [done for done in finished.get((row.get('project_id'), ident), ())
                 if _same_line_of_work(row, done) and _task_timestamp(done.get('updated_at')) > _task_timestamp(row.get('updated_at'))]
        if later:
            done = max(later, key=lambda done: _task_timestamp(done.get('updated_at')))
            row.update(status='done', superseded_by={'session_key':done['session_key'], 'task_id':done['id']},
                       evidence='Finished in session ' + (done.get('session_title') or done['session_key']))
            row.pop('activity', None)


def stale_sessions(rows, observed, now=None):
    """Sessions idle three days with no live run: their doing rows, one entry per session, for History's "Close all stale"."""
    cutoff = (now or datetime.now(timezone.utc)) - STALE_SESSION_AFTER
    rows = list(rows)
    last, live = {}, set()
    for row in (*rows, *observed):
        key = row.get('session_key')
        stamp = _task_timestamp(row.get('updated_at') or row.get('observed_at'))
        if key not in last or stamp > last[key]:
            last[key] = stamp
        if row.get('live') is True:
            live.add(key)
    groups = {}
    for row in rows:
        key = row.get('session_key')
        if (key and key not in live and last[key] < cutoff and row.get('status') == 'doing'
                and row.get('triage') is None and not future_schedule(row.get('scheduled_for'))):
            groups.setdefault(key, []).append(row)
    result = []
    for key, members in groups.items():
        for row in members:
            row['session_stale'] = True
        first = members[0]
        result.append({'session_key':key, 'session_title':first.get('session_title'), 'project_id':first.get('project_id'),
                       'project_label':first.get('project_label'), 'idle_since':last[key].isoformat(),
                       'task_ids':sorted(row['id'] for row in members)})
    return sorted(result, key=lambda entry: entry['idle_since'], reverse=True)


def place_before(siblings, item, anchor):
    if anchor is not None:
        anchor = identifier(anchor)
        if anchor == item or anchor not in siblings:
            raise Rejected('Placement target must be a different sibling.',409)
    siblings = [key for key in siblings if key != item]
    siblings.insert(siblings.index(anchor) if anchor is not None else len(siblings), item)
    return siblings


def placement_rank(siblings, item):
    return 1 + siblings.index(item) if item in siblings else None


def merge_source(current, target, previous):
    source = next(thread for thread in current['registered_threads']
                  if (thread['project_id'],thread['id']) == previous)
    return {**source,'target_thread_id':target['id'],'target_project_id':target['project_id']}


def future_schedule(value):
    if not isinstance(value,str):
        return False
    try:
        due = datetime.fromisoformat(value.replace('Z','+00:00'))
    except ValueError:
        return False
    return due.tzinfo is not None and due > datetime.now(timezone.utc)


def recent(value, threshold):
    if not isinstance(value, str):
        return False
    try:
        stamp = datetime.fromisoformat(value.replace('Z','+00:00'))
    except ValueError:
        return False
    return stamp.tzinfo is not None and threshold <= stamp <= datetime.now(timezone.utc) + timedelta(minutes=5)


def substantive_title(value):
    if not isinstance(value, str):
        return False
    title = ' '.join(value.casefold().split()).strip(' .!?')
    return len(title) >= 8 and len(title.split()) >= 2 and not re.match(
        r'^(?:hey|hi|hello|hey there|test|testing|new chat|untitled|conversation|resume|continue|thanks)(?:\b|$)', title)


def descendants(threads, root):
    project, _ = root
    pending = [root]
    seen = {root}
    while pending:
        _, parent = pending.pop()
        for key, row in list(threads.items()):
            if key[0] == project and key not in seen and row.get('parent_id') == parent:
                seen.add(key)
                pending.append(key)
                yield key


def thread_base_section(row):
    return row.get('base_section') or row.get('section') or 'other'


def canonical_request_project(current,value):
    key = identifier(value)
    return current.get('project_aliases', {}).get(key,key)


def identifier(value):
    if not isinstance(value, str) or not value or len(value) > 240 or value != value.strip() or not value.isprintable():
        raise Rejected('Invalid identity.')
    return value


def title(body):
    value = body.get('title')
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > 200 or not value.strip().isprintable():
        raise Rejected('Enter a thread title between 1 and 200 characters.')
    return value.strip()
