"""What Claude is doing, step by step: a short line per tool call, its task list, and work left running.

The recorder reads the same transcript records as the indexer and hangs steps on the turns that
exist, so turn numbers (forks, search, reading position) never move. The routes serve the open chat
straight from its transcript and never write: the archive is only rewritten by its own refresh.
"""
import glob
import hashlib
import json
import os
import re
import subprocess
import threading
import time

import plan_tool

LABEL_MAX = 140
DETAIL_MAX = 20000
# Shown as the task list or handled by the chat itself, never as a step.
PLAN_LISTS = {'mcp__ccd_turn__update_plan', plan_tool.TOOL}  # The Claude app's list, and Library's for its own chats.
PLAN_TOOLS = {'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'} | PLAN_LISTS
HIDDEN = PLAN_TOOLS | {'mcp__ccd_turn__wrap_up', 'mcp__ccd_session__mark_chapter', 'MarkChapter', 'StructuredOutput'}

IRREGULAR = {
    'be': ('was', 'being'), 'begin': ('began', 'beginning'), 'bring': ('brought', 'bringing'), 'build': ('built', 'building'),
    'choose': ('chose', 'choosing'), 'cut': ('cut', 'cutting'), 'do': ('did', 'doing'), 'draw': ('drew', 'drawing'),
    'find': ('found', 'finding'), 'fit': ('fit', 'fitting'), 'get': ('got', 'getting'), 'give': ('gave', 'giving'),
    'hold': ('held', 'holding'), 'keep': ('kept', 'keeping'), 'learn': ('learned', 'learning'), 'leave': ('left', 'leaving'),
    'let': ('let', 'letting'), 'make': ('made', 'making'), 'put': ('put', 'putting'), 'read': ('read', 'reading'),
    'rebuild': ('rebuilt', 'rebuilding'), 'redraw': ('redrew', 'redrawing'), 'rerun': ('reran', 'rerunning'),
    'reset': ('reset', 'resetting'), 'rewrite': ('rewrote', 'rewriting'), 'run': ('ran', 'running'), 'see': ('saw', 'seeing'),
    'send': ('sent', 'sending'), 'set': ('set', 'setting'), 'show': ('showed', 'showing'), 'split': ('split', 'splitting'),
    'take': ('took', 'taking'), 'tell': ('told', 'telling'), 'write': ('wrote', 'writing'),
}
DOUBLED = 'commit drop grep log map plan scan skim snap stop strip swap tag trim wrap'.split()
REGULAR = '''add adjust align analyze append apply archive ask assemble attach audit back benchmark bump calculate call capture
change check clean clear clone close collect combine compare compile compute configure confirm convert copy correct count create
debug define delete deploy describe detect determine diagnose diff disable display download draft dump edit enable enlarge ensure
enumerate estimate evaluate examine execute expand explore export extract fetch filter finish fix follow format gather generate
handle identify implement import include index initialize insert inspect install join kill launch link lint list load locate lock
look mark match measure merge migrate monitor mount move name normalize open order outline parse patch pause poll post prepare
preview print probe profile prune publish pull push query quit rank rebase recheck record recover redo reduce refactor refresh
regenerate register reload repeat wire remove rename render reorder repair replace report reproduce request resize resolve restart restore
resume retry return revert review revise sample save search serve shift shorten shrink sign simulate skip smooth sort stack stage
start stash stitch store submit summarize switch sync tail test tidy tighten time trace track transcribe transform try turn
typecheck uninstall unlock unpack unzip update upgrade upload use validate verify view wait warm watch widen'''.split()


def _tenses():
    out = dict(IRREGULAR)
    for verb in DOUBLED:
        out[verb] = (verb + verb[-1] + 'ed', verb + verb[-1] + 'ing')
    for verb in REGULAR:
        if verb.endswith('e'):
            out[verb] = (verb + 'd', verb[:-1] + 'ing')
        elif verb.endswith('y') and verb[-2] not in 'aeiou':
            out[verb] = (verb[:-1] + 'ied', verb + 'ing')
        else:
            out[verb] = (verb + 'ed', verb + 'ing')
    out.update(redo=('redid', 'redoing'), shrink=('shrank', 'shrinking'), submit=('submitted', 'submitting'),
               quit=('quit', 'quitting'), skip=('skipped', 'skipping'), debug=('debugged', 'debugging'),
               refer=('referred', 'referring'), unzip=('unzipped', 'unzipping'))
    return out


TENSES = _tenses()
TWO_VERBS = re.compile(r'^([A-Za-z]+)( and |, )([a-z]+)(?= )')


def tense(text, index):
    """'Check the routes' as done ('Checked the routes') or running ('Checking the routes').
    A description that does not start with a known verb stays as written."""
    first = re.match(r'[A-Za-z]+(?=[\s,]|$)', text)
    forms = TENSES.get(first[0].lower()) if first else None
    if not forms:
        return text
    word = forms[index]
    pair = TWO_VERBS.match(text)
    if pair and pair[3] in TENSES:
        rest = pair[2] + TENSES[pair[3]][index] + text[pair.end():]
    else:
        rest = text[first.end():]
    return (word[0].upper() if text[0].isupper() else word[0]) + word[1:] + rest


def units(text):
    """Length as JavaScript counts it: an emoji or a math letter is two."""
    return len(text) + sum(1 for c in text if c > '\uffff')


def clip(value, limit=LABEL_MAX):
    text = ' '.join(str(value or '').split())
    return text if len(text) <= limit else text[:limit - 1].rstrip() + '…'


def _file(data):
    return os.path.basename(str(data.get('file_path') or data.get('notebook_path') or data.get('path') or '').rstrip('/'))


def _program(command):
    """The command's program name only: arguments can hold private text."""
    command = re.sub(r'^\s*cd\s+[^&;|"\'`]*(?:&&|;)', '', str(command or ''))
    for word in command.split():
        if re.match(r'\w+=', word):
            if re.search(r'["\'`$\\(]', word):
                return ''  # A quoted value can hold spaces: the next word may be part of a secret.
            continue
        name = os.path.basename(word)
        return name if re.fullmatch(r'[\w.+-]{1,40}', name) else ''
    return ''


def label(name, data):
    """(finished, running) wording for one tool call."""
    data = data if isinstance(data, dict) else {}
    said = clip(data.get('description'))
    if name == 'Bash':
        if said:
            return tense(said, 0), tense(said, 1)
        program = _program(data.get('command'))
        return (f'Ran a “{program}” command', f'Running a “{program}” command') if program else ('Ran a command', 'Running a command')
    if name in ('Agent', 'Task'):
        return (tense(said, 0), tense(said, 1)) if said else ('Ran a subagent', 'Running a subagent')
    if name == 'Workflow':
        script = str(data.get('script') or '')
        found = re.search(r'''description:\s*(['"`])(.+?)\1''', script) or re.search(r'''name:\s*(['"`])(.+?)\1''', script)
        what = clip(found[2] if found else data.get('name') or '')
        return (f'Ran workflow: {what}', f'Running workflow: {what}') if what else ('Ran a workflow', 'Running a workflow')
    where = _file(data)
    for tools, done, doing, fallback in (
            (('Read', 'NotebookRead'), 'Read', 'Reading', 'a file'), (('Write',), 'Wrote', 'Writing', 'a file'),
            (('Edit', 'MultiEdit', 'NotebookEdit'), 'Edited', 'Editing', 'a file')):
        if name in tools:
            return f'{done} {clip(where) or fallback}', f'{doing} {clip(where) or fallback}'
    if name in ('Grep', 'Glob'):
        what = clip(data.get('pattern'), 60)
        return (f'Searched for {what}', f'Searching for {what}') if what else ('Searched files', 'Searching files')
    if name == 'WebSearch':
        what = clip(data.get('query'), 90)
        return (f'Searched the web for {what}', f'Searching the web for {what}') if what else ('Searched the web', 'Searching the web')
    if name == 'WebFetch':
        host = re.sub(r'^https?://([^/?#@]*@)?', '', str(data.get('url') or '')).split('/')[0].split('?')[0]
        return f'Read {clip(host) or "a page"}', f'Reading {clip(host) or "a page"}'
    if name == 'Skill':
        what = clip(data.get('skill'), 60)
        return (f'Used skill {what}', f'Using skill {what}') if what else ('Used a skill', 'Using a skill')
    fixed = {'ToolSearch': ('Loaded tools', 'Loading tools'), 'AskUserQuestion': ('Asked you a question', 'Asking you a question'),
             'SendUserFile': ('Sent a file', 'Sending a file'), 'SendMessage': ('Sent a message', 'Sending a message'),
             'TaskStop': ('Stopped a background task', 'Stopping a background task'), 'KillShell': ('Stopped a background task', 'Stopping a background task'),
             'TaskOutput': ('Checked a background task', 'Checking a background task'), 'BashOutput': ('Checked a background task', 'Checking a background task'),
             'EnterPlanMode': ('Started planning', 'Starting a plan'), 'ExitPlanMode': ('Proposed a plan', 'Proposing a plan')}
    if name in fixed:
        return fixed[name]
    if name == 'Monitor':
        return (f'Set a monitor: {said}', f'Setting a monitor: {said}') if said else ('Set a monitor', 'Setting a monitor')
    parts = str(name).split('__')
    if parts[0] == 'mcp' and len(parts) > 2:
        action = clip(' '.join(parts[2:]).replace('_', ' '), 60)
        server = clip(parts[1].replace('_', ' '), 40)
        # Unnamed connectors carry a generated id, which says nothing to a reader.
        server = '' if re.fullmatch(r'[0-9a-f-]{30,}', parts[1]) else f' ({server})'
        return f'Used {action}{server}', f'Using {action}{server}'
    return f'Used {clip(name, 60)}', f'Using {clip(name, 60)}'


PLAN_STATES = {'pending': 'pending', 'todo': 'pending', 'in_progress': 'in_progress', 'completed': 'completed', 'done': 'completed'}
BACKGROUND_KINDS = {'Bash': 'command', 'Agent': 'agent', 'Task': 'agent', 'Workflow': 'workflow', 'Monitor': 'monitor'}
NOTICE = re.compile(r'<task-notification>(.*?)</task-notification>', re.S)


def _tag(name, text):
    found = re.search(rf'<{name}>\s*(.*?)\s*</{name}>', text, re.S)
    return found[1] if found else ''


def _json(value):
    if isinstance(value, str):
        try:
            return json.loads(value)
        except ValueError:
            return None
    return value


class Recorder:
    """Collects one transcript's steps. Feed it records in file order."""

    def __init__(self):
        self.calls = {}       # tool-use id -> (step, name, input)
        self.background = {}  # task id -> row still running
        self.agents = {}      # agent id -> its label, kept so a resumed agent has a name
        self.agents_done = set()
        self.notices = set()
        self.plan = []
        self.plan_kind = ''
        self.shelved = []     # the list of the request before, in case the user only says to go on
        self.tasks = {}

    # ---- steps
    def call(self, block, at, turns):
        call_id, name = block.get('id'), str(block.get('name') or '')
        # A resumed session repeats earlier records; the first copy keeps its place.
        if not call_id or call_id in self.calls:
            return
        data = block.get('input') if isinstance(block.get('input'), dict) else {}
        step = None
        if name not in HIDDEN and turns:
            done, doing = label(name, data)
            step = {'id': call_id, 'name': name, 'label': done, 'doing': doing, 'ts': at or '', 'at': units(turns[-1]['text'])}
            turns[-1].setdefault('steps', []).append(step)
        self.calls[call_id] = (step, name, data)
        if name == 'TodoWrite':
            self._set_plan(data.get('todos'), 'todos')
        elif name in PLAN_LISTS:
            self._turn_plan(data)

    def result(self, block, detail, at):
        step, name, data = self.calls.get(block.get('tool_use_id'), (None, '', {}))
        if not name:
            return
        detail = detail if isinstance(detail, dict) else {}
        if step and not step.get('end'):
            step['end'] = at or step['ts']
            if block.get('is_error'):
                step['error'] = True
        if name in ('TaskCreate', 'TaskUpdate') and not block.get('is_error'):
            self._task(name, data, detail, block.get('content'))
        started = detail.get('backgroundTaskId') or (detail.get('status') == 'async_launched' or name == 'Monitor') and (
            detail.get('taskId') or detail.get('agentId'))
        if started and not block.get('is_error'):
            row = {'id': str(started), 'kind': BACKGROUND_KINDS.get(name, 'task'), 'since': (step or {}).get('ts') or at or '',
                   'label': (step or {}).get('doing') or clip(name), 'tool_id': block.get('tool_use_id')}
            if name in ('Monitor', 'Workflow'):
                row['label'] = clip(data.get('description')) or re.sub(r'^\S+ (a )?\w+:? ?', '', row['label']) or name
            if detail.get('runId'):
                row['run_id'] = str(detail['runId'])
                if step and name == 'Workflow':
                    step['workflow'] = {'run': row['run_id'], 'task': row['id'], 'name': clip(detail.get('workflowName') or 'workflow', 100)}
            self.background[row['id']] = row
            if row['kind'] == 'agent':
                self.agents[row['id']] = row['label']
        resumed = detail.get('resumedAgentId') or detail.get('revivedAgentId')
        if resumed:
            self.agents_done.discard(str(resumed))
            self.background[str(resumed)] = {'id': str(resumed), 'kind': 'agent', 'since': at or '', 'tool_id': block.get('tool_use_id'),
                                             'label': self.agents.get(str(resumed)) or 'Subagent'}
        elif detail.get('agentId') and not started:
            self.agents_done.add(str(detail['agentId']))
            self.agents.setdefault(str(detail['agentId']), (step or {}).get('label') or 'Subagent')
        if name in ('TaskStop', 'KillShell') and not block.get('is_error'):
            self._end(str(data.get('task_id') or data.get('shell_id') or ''), '', 'killed', at)

    def notify(self, text, at=''):
        for body in NOTICE.findall(text):
            # The same notice is recorded when it is queued and again when it is delivered; by then
            # its agent may have been resumed. A monitor's event has no status: it is still running.
            if _tag('status', body) and body not in self.notices:
                self.notices.add(body)
                self._end(_tag('task-id', body), _tag('tool-use-id', body), _tag('status', body), at)

    def _end(self, task_id, call_id, status='', at=''):
        self.agents_done.add(task_id)
        for key in [k for k, row in self.background.items() if k == task_id or call_id and row['tool_id'] == call_id]:
            row = self.background.pop(key)
            step = self.calls.get(row['tool_id'], (None,))[0]
            if step and step.get('workflow'):
                step['workflow'].update(status=status, end=at or '')

    # ---- task list
    def _set_plan(self, items, kind):
        items = _json(items)
        if not isinstance(items, list):
            return
        rows = [{'content': clip(item.get('content') or item.get('subject'), 300), 'status': PLAN_STATES.get(item.get('status'), 'pending')}
                for item in items if isinstance(item, dict)]
        rows = [row for row in rows if row['content']][:100]
        if items and not rows or kind == 'turn' and not rows:
            return  # Nothing readable: the tool refuses such a call too.
        self.plan, self.plan_kind, self.shelved = rows, kind, []

    def _turn_plan(self, data):
        """A list that is sent whole once and then moved along: a whole list, 'advance' to the next step, or 1-based step numbers."""
        if data.get('items') is not None:
            return self._set_plan(data['items'], 'turn')
        if not self.plan and self.shelved:
            self.plan, self.plan_kind, self.shelved = self.shelved, 'turn', []
        rows = self.plan if self.plan_kind == 'turn' else []

        def mark(number, status):
            if type(number) in (int, float) and 1 <= number <= len(rows):
                rows[int(number) - 1]['status'] = status
        done = _json(data.get('done'))
        for number in done if isinstance(done, list) else []:
            mark(number, 'completed')
        if data.get('advance'):
            for row in rows:
                if row['status'] == 'in_progress':
                    row['status'] = 'completed'
            following = next((row for row in rows if row['status'] == 'pending'), None)
            if following:
                following['status'] = 'in_progress'
        mark(_json(data.get('start')), 'in_progress')

    def _task(self, name, data, detail, content):
        if self.plan_kind != 'tasks':
            self.plan, self.plan_kind, self.tasks = [], 'tasks', {}
        if name == 'TaskCreate':
            made = detail.get('task') if isinstance(detail.get('task'), dict) else {}
            receipt = content if isinstance(content, str) else ' '.join(
                b.get('text', '') for b in content or [] if isinstance(b, dict) and isinstance(b.get('text'), str))
            found = re.search(r'Task #(\w+)', receipt)
            task_id = str(made.get('id') or (found[1] if found else ''))
            if task_id and data.get('subject'):
                self.tasks[task_id] = {'content': clip(data['subject'], 300), 'status': 'pending'}
        else:
            task_id = str(data.get('taskId') or '')
            row = self.tasks.get(task_id)
            if row and data.get('status') == 'deleted':
                del self.tasks[task_id]
            elif row:
                row['status'] = PLAN_STATES.get(data.get('status'), row['status'])
                row['content'] = clip(data.get('subject'), 300) or row['content']
        self.plan = list(self.tasks.values())

    def prompt(self):
        """A new message from the user: the app's list belongs to one request; a finished list is done with."""
        if self.plan_kind == 'turn':
            self.shelved = self.plan
        if self.plan_kind == 'turn' or all(row['status'] == 'completed' for row in self.plan):
            self.plan, self.plan_kind, self.tasks = [], '', {}

    def finish(self, status):
        """Chat fields for the end of the file. status is the parser's: 'complete' once a reply ended the turn."""
        still = {row['tool_id'] for row in self.background.values()}
        for step, _, _ in self.calls.values():
            if step and step.get('end') and step['id'] not in still:
                step.pop('doing', None)
        plan = [dict(row) for row in self.plan]
        if status == 'complete' and self.plan_kind == 'turn' and not self.background:
            for row in plan:
                if row['status'] == 'in_progress':
                    row['status'] = 'completed'
        out = {}
        if plan:
            out['plan'] = plan
        done = sorted(self.agents_done & set(self.agents))
        if done:
            out['agents_done'] = done
        if self.background:
            out['background'] = [dict(row) for row in self.background.values()]
        return out


# ---------------------------------------------------------------- the open chat, live
KEY = re.compile(r'claude-([0-9a-zA-Z-]{8,80}?)(?:-agent-([0-9a-zA-Z_-]{1,80}))?')
_lock = threading.Lock()
_reading = {}    # key -> lock, so one long chat never holds up another
_cache = {}      # key -> {'signature', 'chat', 'size', 'cost', 'at'}
_archive = {'stat': None, 'index': {}}
_started = {}    # (pid, recorded start) -> still that process
CACHED = 6


def _load(path, default):
    try:
        with open(path) as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return default


def transcripts(key):
    """This Mac's transcript files of a Claude chat. Chats on other computers are only mirrored, so not live."""
    import indexer
    found = KEY.fullmatch(key or '')
    if not found:
        return []
    session, agent = found.groups()
    paths = set()
    for node, root, _, _ in indexer.source_roots(indexer.load_config()):
        if node != 'mac' or not root:
            continue
        inside = (f'*/{session}/subagents/agent-{agent}.jsonl' if agent else f'*/{session}.jsonl')
        paths.update(glob.glob(os.path.join(root, inside)))
    return sorted(paths)


def saved(key):
    """The chat's row in the archive, or {}. The index is read again only when it changed."""
    import indexer
    try:
        found = os.stat(indexer.INDEX)
    except OSError:
        return {}
    stat = (indexer.INDEX, found.st_mtime_ns, found.st_size)
    if _archive['stat'] != stat:
        _archive.update(index=_load(indexer.INDEX, {}) or {}, stat=stat)
    return _archive['index'].get(key) or {}


HANDED_OFF = '\n</context>\n\nCurrent user request:\n'
ATTACHED = '\n\nAttached local files (read these paths using file tools):\n'


def _as_sent(chat):
    """The broker wraps some messages for the agent: a continued chat starts with the whole earlier
    conversation, and attached files are listed below the text. Show what was sent."""
    from quota_failover import CONTINUE
    for i, turn in enumerate(chat['turns']):
        text = turn.get('text') or ''
        if turn.get('role') != 'user' or turn.get('internal_handoff_seed'):
            continue
        if i == 0 and text.startswith('Continue work handed off from ') and HANDED_OFF in text:
            text = text.rpartition(HANDED_OFF)[2].strip()
            if text == CONTINUE:  # Library asked, not the user; the archive marks it only once the run ends.
                turn['internal_handoff_seed'] = True
                continue
        files = []
        while ATTACHED in text:  # The list ends at a blank line: messages sent one after another share a turn.
            before, _, rest = text.partition(ATTACHED)
            listed, gap, after = rest.partition('\n\n')
            files += [line.partition(': ') for line in listed.split('\n')]
            text = before + gap + after
        if files:
            turn['attachments'] = (turn.get('attachments') or []) + [{'name': name, 'path': path} for name, _, path in files if path]
        if text != turn.get('text'):
            turn['text'] = text
            for step in turn.get('steps') or []:
                step['at'] = units(text)


def read(key):
    """The chat parsed from its transcript as it is now, re-read only when the file changed."""
    import indexer
    paths = transcripts(key)
    if not paths:
        return None
    with _lock:
        if len(_reading) > 200:
            _reading.clear()
        reading = _reading.setdefault(key, threading.Lock())
    with reading:
        held = _cache.get(key)
        now = time.monotonic()
        # A very long chat takes up to half a second to read: never spend more than a tenth of the time on it.
        if held and now - held['at'] < held['cost'] * 10:
            return held
        signature = hashlib.sha256(json.dumps(indexer.src_sig(paths)).encode()).hexdigest()[:20]
        if not held or held['signature'] != signature:
            sizes = {path: os.path.getsize(path) for path in paths if os.path.exists(path)}
            chat = indexer.parse_unit(key, 'claude', {'mac': paths}, {})
            if chat:
                indexer.preserve_execution_metadata(chat, saved(key))
                indexer.mark_quota_handoff_seed(chat)
                _as_sent(chat)
            held = {'chat': chat, 'signature': signature, 'size': sizes.get(chat['file'], 0) if chat else 0,
                    'cost': time.monotonic() - now, 'at': now}
        held = dict(held, at=now)
        with _lock:
            _cache.pop(key, None)
            _cache[key] = held
            while len(_cache) > CACHED:
                _cache.pop(next(iter(_cache)))
        return held


def _same_process(pid, recorded):
    if (pid, recorded) not in _started:
        import live
        try:
            shown = subprocess.run(['ps', '-o', 'lstart=', '-p', str(pid)], capture_output=True, text=True, timeout=5,
                                   env={**os.environ, 'LC_ALL': 'C'}).stdout
        except (OSError, subprocess.SubprocessError):
            return True
        if len(_started) > 200:
            _started.clear()
        _started[(pid, recorded)] = bool(shown.strip()) and live._same_start(recorded, ' '.join(shown.split()))
    return _started[(pid, recorded)]


def process(session):
    """The running Claude process that owns a session, from the status files Claude keeps, or None.
    Accounts can share one transcript folder while each keeps its own status files."""
    import indexer
    homes = {os.path.dirname(os.path.realpath(root)) for node, root, _, _ in indexer.source_roots(indexer.load_config())
             if node == 'mac' and root}
    for profile in indexer.configured_profiles():
        folder = os.path.expanduser(profile.get('config_dir') or '')
        if profile.get('tool') == 'claude' and os.path.isabs(folder):
            homes.add(os.path.realpath(folder))
    found = []
    for name in (name for home in sorted(homes) for name in glob.glob(os.path.join(home, 'sessions', '*.json'))):
        row = _load(name, None)
        if not isinstance(row, dict) or row.get('sessionId') != session or type(row.get('pid')) is not int:
            continue
        try:
            os.kill(row['pid'], 0)
        except ProcessLookupError:
            continue
        except OSError:
            pass
        if _same_process(row['pid'], row.get('procStart')):
            found.append(row)
    return next((row for row in found if row.get('status') == 'busy'), found[0] if found else None)


RUN = re.compile(r'wf_[0-9a-zA-Z-]{4,60}')
AGENT_STATES = {'done': 'done', 'error': 'failed', 'start': 'running', 'progress': 'running'}
_files = {}  # (path, reader) -> (stat, what was read from it), for files that rarely or never change


def _kept(path, reader):
    """reader(path), run again only when the file changed. None when there is no such file."""
    try:
        found = os.stat(path)
    except OSError:
        return None
    stat = (found.st_mtime_ns, found.st_size)
    held = _files.get((path, reader))
    if not held or held[0] != stat:
        if len(_files) > 2000:
            _files.clear()
        held = _files[(path, reader)] = (stat, reader(path))
    return held[1]


def _workflow_folder(path, run_id):
    """Where a run keeps its agents, under the main chat's folder also when a subagent started it."""
    folder = os.path.dirname(os.path.dirname(path)) if os.path.basename(os.path.dirname(path)) == 'subagents' else path[:-6]
    return folder if RUN.fullmatch(run_id or '') else ''


def _journal(path):
    """[agent id, label, phase, returned] in starting order. A run in progress has a line per start and per return."""
    agents = {}
    with open(path, errors='ignore') as handle:
        for line in handle:
            try:
                row = json.loads(line)
            except ValueError:
                continue
            agent = str(row.get('agentId') or '')
            if row.get('type') == 'started' and agent:
                agents[agent] = [agent, clip(row.get('label') or 'agent', 80), clip(row.get('phase'), 60), False]
            elif row.get('type') == 'result' and agent in agents:
                agents[agent][3] = True
    return list(agents.values())


def _born(path):
    """When a file was made, in milliseconds, or 0 where the system does not keep that."""
    return int(getattr(os.stat(path), 'st_birthtime', 0) * 1000)


def _first_moment(path):
    """When an agent began. Its first records can be copies of older ones, so their times say nothing."""
    born = _born(path)
    if born:
        return born
    first = 0
    with open(path, errors='ignore') as handle:
        for line in handle:
            try:
                row = json.loads(line)
            except ValueError:
                continue
            first = first or _ms(row.get('timestamp'))
            if row.get('type') == 'assistant':
                return _ms(row.get('timestamp')) or first
    return first


def _gave_up(path):
    """Whether an agent's last words are an API error. Nothing else records a failed agent before its run ends."""
    with open(path, 'rb') as handle:
        handle.seek(max(0, os.path.getsize(path) - 65536))
        lines = handle.read().decode('utf-8', 'ignore').split('\n')
    for line in reversed(lines):
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if isinstance(row, dict) and row.get('type') in ('assistant', 'user'):
            return bool(row.get('isApiErrorMessage'))
    return False


def _report(path):
    """The file a run leaves when it ends, however it ended."""
    data = _load(path, None)
    if not isinstance(data, dict):
        return None
    agents = []
    for row in data.get('workflowProgress') or []:
        if not isinstance(row, dict) or row.get('type') != 'workflow_agent':
            continue
        state = AGENT_STATES.get(row.get('state'), 'queued') if row.get('startedAt') or row.get('state') == 'done' else 'queued'
        state = 'stopped' if state in ('running', 'queued') else state  # Nothing runs once the run ended.
        shown = {'label': clip(row.get('label') or 'agent', 80), 'phase': clip(row.get('phaseTitle'), 60), 'state': state}
        if isinstance(row.get('durationMs'), (int, float)):
            shown['ms'] = int(row['durationMs'])
        agents.append(shown)
    return {'task': str(data.get('taskId') or ''), 'status': str(data.get('status') or ''), 'agents': agents,
            'ms': int(data['durationMs']) if isinstance(data.get('durationMs'), (int, float)) else None}


def workflow_card(path, step, running, later=0):
    """What a chat shows of one workflow: its name, how it stands, its time, and each agent's state.
    later: when the same run was launched again, in milliseconds."""
    run = step['workflow']
    folder = _workflow_folder(path, run.get('run'))
    if not folder:
        return None
    # The result of the call marks the launch: before it the call may have waited for permission.
    called, launched, ended = _ms(step.get('ts')), step.get('end') or step.get('ts') or '', _ms(run.get('end')) or later
    card = {'name': run.get('name') or 'workflow', 'since': launched}
    report = _kept(os.path.join(folder, 'workflows', run['run'] + '.json'), _report)
    # A resumed run keeps its id and overwrites the file, so the file belongs to the launch whose task it names.
    if report and report['task'] == run.get('task'):
        state = {'completed': 'done', 'failed': 'failed'}.get(report['status'], 'stopped')
        return {**card, 'state': state, 'agents': report['agents'], **({'ms': report['ms']} if report['ms'] is not None else {})}
    here, agents = os.path.join(folder, 'subagents', 'workflows', run['run']), []
    for agent, label_, phase, returned in _kept(os.path.join(here, 'journal.jsonl'), _journal) or []:
        file = os.path.join(here, f'agent-{agent}.jsonl') if re.fullmatch(r'[0-9a-zA-Z_-]{1,80}', agent) else ''
        try:
            last = int(os.stat(file).st_mtime * 1000)
        except OSError:
            last = 0
        first = _kept(file, _first_moment) or 0
        # An agent belongs to the launch it started in. A resumed run also takes over the ones that had returned.
        if later and first >= later or first and first < called and not (returned and last < called):
            continue
        done = returned and not (later and last >= later)
        failed = not done and _kept(file, _gave_up) and (not running or time.time() * 1000 - last > 30000)
        shown = {'label': label_, 'phase': phase, 'state': 'done' if done else 'failed' if failed else 'running' if running else 'stopped'}
        if first and shown['state'] == 'running':
            shown['since'] = first
        elif first and last >= first:
            shown['ms'] = last - first
        agents.append(shown)
    state = 'running' if running else {'completed': 'done', 'failed': 'failed'}.get(run.get('status'), 'stopped')
    return {**card, 'state': state, 'agents': agents, **({'ms': ended - _ms(launched)} if ended and launched and not running else {})}


def workflows(chat, running, recent=None):
    """Cards by tool-use id. running: the calls whose workflow still runs. recent: leave out runs that ended
    before then, which the caller already has."""
    launches = [step for turn in chat['turns'] for step in turn.get('steps') or [] if step.get('workflow')]
    out, later = {}, {}
    for step in reversed(launches):
        run = step['workflow'].get('run')
        again, later[run] = later.get(run, 0), _ms(step.get('ts'))
        ended = _epoch(step['workflow'].get('end'))
        if recent and ended and ended < recent and step['id'] not in running:
            continue
        card = workflow_card(chat['file'], step, step['id'] in running, again)
        if card:
            out[step['id']] = card
    return out


def _epoch(value):
    import calendar
    try:
        return calendar.timegm(time.strptime(str(value)[:19], '%Y-%m-%dT%H:%M:%S'))
    except ValueError:
        return 0


def _ms(value):
    fraction = re.match(r'[^.]*\.(\d{1,3})', str(value or ''))
    return _epoch(value) * 1000 + int(fraction[1].ljust(3, '0')) if fraction else _epoch(value) * 1000


def _since(row, run_since):
    """When the process began, in seconds: unfinished work recorded before that ended with an earlier one."""
    began = (row or {}).get('startedAt')
    return began / 1000 if isinstance(began, (int, float)) and began else _epoch(run_since) if run_since else 0


def background(chat, row, run_since):
    """Work still running. A task ends with the process that started it, even when nothing recorded that."""
    if not row and not run_since:
        return []
    since, out = _since(row, run_since), []
    for task in chat.get('background') or []:
        if since and _epoch(task['since']) < since - 5:
            continue
        shown = {k: task[k] for k in ('id', 'kind', 'label', 'since', 'tool_id')}
        out.append(shown)
    return out


def _agent_working(session, agent, chat, row):
    """A subagent has no process of its own. Its transcript says whether it ended; its parent whether it
    still waits for it, in the foreground or the background."""
    if not row or chat.get('status') != 'working':
        return False
    meta = _load(chat['file'][:-6] + '.meta.json', {}) or {}
    above = meta.get('parentAgentId')  # Set when another subagent started it.
    parent = (read('claude-' + session + (f'-agent-{above}' if above else '')) or {}).get('chat') or {}
    if any(task['id'] == agent for task in background(parent, row, None)):
        return True
    call_id = meta.get('toolUseId')
    since = _since(row, None)
    return any(step['id'] == call_id and not step.get('end') and _epoch(step['ts']) >= since - 5
               for turn in parent.get('turns') or [] for step in turn.get('steps') or [])


def steps(params):
    """The open chat: every turn at first, then with revision the turns from `have` on, the first that can still change."""
    key = params.get('key') or ''
    held = read(key)
    chat = held and held['chat']
    if not chat:
        return {'ok': True, 'supported': False}
    archived = saved(key)
    if set(str(archived.get('node') or 'mac').split('+')) != {'mac'} and (archived.get('ts_last') or '') > chat['ts_last']:
        return {'ok': True, 'supported': False}  # It went on on another computer, whose copy is newer.
    session, agent = KEY.fullmatch(key).groups()
    row, run_since = process(session), params.get('run_since')
    state = str((row or {}).get('status') or '')
    if agent:
        working, waiting = _agent_working(session, agent, chat, row), False
    else:
        working = state == 'busy' or bool(row) and not state and chat.get('status') == 'working'
        waiting = state == 'waiting'
    base = hashlib.sha256(chat['file'].encode()).hexdigest()[:8]
    revision = f"{base}:{held['size']}:{held['signature']}"
    out = {'ok': True, 'supported': True, 'revision': revision, 'alive': bool(row), 'working': working, 'waiting': waiting,
           'started': int(_since(row, run_since) * 1000), 'background': background(chat, row, run_since),
           'busy_since': (row or {}).get('statusUpdatedAt') if working and not agent else None}
    running = {task['tool_id'] for task in out['background'] if task['kind'] == 'workflow'}
    known = params.get('revision') or ''
    # The transcript says nothing while a workflow's agents come and go, so its cards are read every time.
    cards = workflows(chat, running, time.time() - 60 if known == revision else None)
    for task in out['background']:
        agents = (cards.get(task['tool_id']) or {}).get('agents')
        if agents:
            task['agents'] = {'done': sum(a['state'] == 'done' for a in agents), 'total': len(agents),
                              'running': [a['label'] for a in agents if a['state'] == 'running'][:12]}
    out['workflows'] = cards
    if known == revision:
        return {**out, 'unchanged': True}
    first, before = 0, known.split(':')
    # A transcript only grows. Another file, or a shorter one, is read from the start.
    if len(before) == 3 and before[0] == base and before[1].isdigit() and int(before[1]) <= held['size'] and str(params.get('have')).isdigit():
        first = min(int(params['have']), len(chat['turns']))
    return {**out, 'from': first, 'turns': chat['turns'][first:], 'plan': chat.get('plan') or []}


def detail(params):
    """One step's input and result, read when it is opened. Text only, cut to a readable size."""
    call_id = params.get('id') or ''
    paths = transcripts(params.get('key'))
    if not paths:
        import indexer
        if not KEY.fullmatch(params.get('key') or ''):
            return {'ok': False, 'error': 'This chat has no steps.'}, 404
        paths = (_load(os.path.join(indexer.CHATS, params['key'] + '.json'), {}) or {}).get('files_all') or []
    if not re.fullmatch(r'[\w-]{6,120}', call_id):
        return {'ok': False, 'error': 'Unknown step.'}, 404
    asked, answered = None, None
    for path in paths:
        try:
            handle = open(path, errors='ignore')
        except OSError:
            continue
        with handle:
            for line in handle:
                if call_id not in line:
                    continue
                try:
                    content = (json.loads(line).get('message') or {}).get('content')
                except (ValueError, AttributeError):
                    continue
                for block in content if isinstance(content, list) else []:
                    if not isinstance(block, dict):
                        continue
                    if block.get('type') == 'tool_use' and block.get('id') == call_id:
                        asked = asked or block
                    elif block.get('type') == 'tool_result' and block.get('tool_use_id') == call_id:
                        answered = answered or block
        if asked:
            break
    if not asked:
        return {'ok': False, 'error': 'This step is no longer in the transcript.'}, 404
    data = asked.get('input') if isinstance(asked.get('input'), dict) else {}
    only = next(iter(data.values())) if len(data) == 1 else data.get('command')
    shown = only if isinstance(only, str) else json.dumps(data, indent=1, ensure_ascii=False)
    result = (answered or {}).get('content')
    if isinstance(result, list):
        result = '\n'.join(b['text'] if isinstance(b.get('text'), str) else f"[{b.get('type') or 'content'}]" for b in result if isinstance(b, dict))
    return {'ok': True, 'name': asked.get('name'), 'input': _cut(shown), 'result': _cut(result) if answered else None,
            'error': bool((answered or {}).get('is_error'))}


def _cut(value):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False) if value is not None else ''
    return text if len(text) <= DETAIL_MAX else text[:DETAIL_MAX] + f'\n… {len(text) - DETAIL_MAX:,} more characters'


ROUTES = {('GET', '/api/steps'): lambda handler, query, body: steps(query),
          ('GET', '/api/steps/detail'): lambda handler, query, body: detail(query)}
