"""Seed project navigation from recorded workspaces, without provider calls."""
import hashlib
import json
import os
from pathlib import PurePosixPath

import projects_store

from automation import effective_projects
from indexer import started_by_agent

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, 'data')


def mark_manual(projects, keys):
    """Remember explicit choices, including choosing the same group or no group."""
    manual = set(projects.get('manual_assignments', []))
    manual.update(keys)
    projects['manual_assignments'] = sorted(manual)
    for key in keys:
        projects.setdefault('workspace_seeds', {}).pop(key, None)


def preserve_project(projects, pid):
    for project in projects.get('projects', []):
        if project['id'] == pid:
            project['user_curated'] = True
    mark_manual(projects, [key for key, value in projects.get('assignments', {}).items() if value == pid])


def refine_workspace_seeds(projects):
    manual = set(projects.get('manual_assignments', []))
    curated = {p['id'] for p in projects.get('projects', []) if p.get('user_curated')}
    for key, pid in projects.pop('workspace_seeds', {}).items():
        if key not in manual and pid not in curated and projects['assignments'].get(key) == pid:
            projects['assignments'].pop(key)


SCRATCH = (os.path.expanduser('~/Documents/Codex'), '/tmp', '/private/tmp', '/private/var/folders', '/var/folders')


def _within(path, root):
    return path == root or path.startswith(root.rstrip('/') + '/')


def _mapped(host, cwd, projects):
    """The project whose workspace mapping holds cwd most specifically, else None."""
    hits = [(len(m['path']), p['id']) for p in projects if not p.get('automation')
            for m in p.get('workspace_mappings') or [] if m.get('host') in host.split('+') and _within(cwd, m['path'])]
    return max(hits)[1] if hits else None


def seed_projects(index, projects):
    result = effective_projects(index, projects)
    assignments = result.setdefault('assignments', {})
    seeds = result.setdefault('workspace_seeds', {})
    by_id = {p['id']: p for p in result['projects']}
    for key, chat in sorted(index.items()):
        if key in assignments or key in result.get('manual_assignments', []) or chat.get('is_child'):
            continue
        cwd = str(chat.get('cwd') or '').strip().replace('\\', '/')
        if not cwd or cwd == '/':
            continue
        cwd = str(PurePosixPath(cwd))
        if any(_within(cwd, root) for root in SCRATCH):
            continue
        # Full path identity keeps same-named folders separate. Provider is
        # deliberately absent: Claude and Codex share a workspace project.
        host = str(chat.get('node') or 'local')
        mapped = _mapped(host, cwd, result['projects'])
        if mapped:
            assignments[key] = mapped
            continue
        pid = 'workspace-' + hashlib.sha256((host + '\0' + cwd).encode()).hexdigest()[:16]
        if pid not in by_id:
            name = PurePosixPath(cwd).name or 'Workspace'
            project = {'id': pid, 'name': name, 'workspace': cwd,
                       'grouping_source': 'workspace', 'workspace_host': host}
            result['projects'].append(project)
            by_id[pid] = project
        assignments[key] = pid
        if not by_id[pid].get('user_curated'):
            seeds[key] = pid
    return effective_projects(index, result)


def _load(data, name, default):
    try:
        with open(os.path.join(data, name + '.json')) as fh:
            return json.load(fh)
    except FileNotFoundError:
        return default


def recorded_folder(transcript):
    """The folder a transcript names, or ''. Its spelling can differ from the one a chat was started with
    (letter case, accents, links), and the refresh groups by this one."""
    try:
        with open(transcript, errors='ignore') as fh:
            for _, line in zip(range(100), fh):
                try:
                    row = json.loads(line)
                    folder = row.get('cwd') or (row.get('payload') or {}).get('cwd')
                except (ValueError, AttributeError):
                    continue
                if isinstance(folder, str) and folder:
                    return folder
    except OSError:
        pass
    return ''


def place(key, data=None, transcript=''):
    """Put one newly saved chat in the project of its folder, as the next refresh would. Every other
    chat, and any choice already made for this one, stays as it is. True when something was saved."""
    data = str(data or DATA)
    # With model labeling on (the same test as in pipeline.py) the model groups chats that have no project yet.
    if _load(data, 'config', {}).get('enable_model_labeling') is not False:
        return False

    def settled(projects):
        return key in projects.get('assignments', {}) or key in projects.get('manual_assignments', [])
    # Later turns of a chat end here or below, without waiting for the lock. Both files are only ever replaced whole.
    if settled(_load(data, 'projects', {})):
        return False
    chat = _load(data, 'index', {}).get(key)
    # The refresh files an agent's own session under the chat that started it, or hides it.
    if not chat or chat.get('is_child') or started_by_agent(chat):
        return False
    chat = {**chat, 'cwd': recorded_folder(transcript) or chat.get('cwd')}
    placed = seed_projects({key: chat}, {'projects': [], 'assignments': {}})
    if key not in placed['assignments']:
        return False  # No folder, or a temporary one.
    with projects_store.locked(data):
        projects = _load(data, 'projects', {'projects': [], 'assignments': {}})
        if settled(projects):
            return False
        placed = seed_projects({key: chat}, {**projects, 'assignments': {}, 'workspace_seeds': {}})
        project = placed['assignments'].get(key)
        if not project:
            return False
        known = {p['id'] for p in projects['projects']}
        projects['projects'].extend(p for p in placed['projects'] if p['id'] not in known)
        projects.setdefault('assignments', {})[key] = project
        if key in placed['workspace_seeds']:
            projects.setdefault('workspace_seeds', {})[key] = project
        projects_store.save(data, projects)
        return True


def main():
    with projects_store.locked(DATA):
        result = seed_projects(_load(DATA, 'index', {}), _load(DATA, 'projects', {'projects': [], 'assignments': {}}))
        projects_store.save(DATA, result)


if __name__ == '__main__':
    main()
