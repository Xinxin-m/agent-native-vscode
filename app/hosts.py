#!/usr/bin/env python3
"""Read-only host registry and explicit, bounded authenticated SSH probes.

Optional data/hosts.json shape (operator-owned, never written by this module):
{"hosts":[{"id":"second-mac","label":"Second Mac","transport":"ssh",
 "configured":true,"execution_alias":"other-mac","read_alias":"other-mac",
 "connector_path":"~/.local/lib/chat-library/host_connector.py",
 "expected_machine_id":"hash returned by a verified first probe"}]}

Second-Mac setup: enable Tailscale on both Macs manually, confirm the second
Mac's device name in the private tailnet, enable its macOS Remote Login for the
user, create/test an SSH alias using a dedicated key and verify its host key,
copy host_connector.py there, create its connector.json with host_id second-mac
and host-local account directories, add the record above, then explicitly
POST /api/hosts/probe {"id":"second-mac"}. Never sync credential files.
A cluster is a remote_sources entry in data/config.json, for example
{"name":"cluster","label":"Cluster","kind":"slurm","host":"cluster-dtn",
 "live_host":"cluster-compute","node_pattern":"node-\\d+","login_aliases":["cluster"]}:
host is its data-transfer alias, live_host an allocated compute node whose
hostname must match node_pattern, and login_aliases never execute. No scheduler
polling, allocation creation, SSH key enrollment or network changes. A requested
Slurm probe can refresh its compute-node route once after a transient SSH failure.
"""
import json
import os
import re
import subprocess
import threading
import time
from concurrent.futures import Future
from automation import automation_kind
import json_cache

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, 'data')
_LOCK = threading.Lock()
_PROBES = {}
_PROBING = {}
_ACCOUNT_STATUS = {}
_ACCOUNT_PROBING = {}
PROBE_FRESH_S = 120
PROBE_TIMEOUT_S = 20


def _read(path, default):
    try:
        with open(path) as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return default


def _index():
    """Shared parsed index, refreshed in the background; read-only."""
    return json_cache.latest(os.path.join(DATA, 'index.json'), {})


def _config():
    return _read(os.path.join(DATA, 'config.json'), {})


def _saved_hosts():
    return _read(os.path.join(DATA, 'hosts.json'), {}).get('hosts') or []


_WORKSPACES = [None, {}]  # (index object, {host: top folders}); the index copy is shared and unchanging


def _workspaces(index):
    if _WORKSPACES[0] is not index:
        counts = {}
        for meta in index.values():
            path = meta.get('cwd') or ''
            if meta.get('is_child') or automation_kind(meta) or not path.startswith('/') or path.startswith(('/tmp', '/private/tmp')):
                continue
            for host in str(meta.get('node') or 'mac').split('+'):
                host_counts = counts.setdefault(host, {})
                host_counts[path] = host_counts.get(path, 0) + 1
        _WORKSPACES[:] = [index, {host: sorted(c, key=lambda path: (-c[path], path))[:30] for host, c in counts.items()}]
    return _WORKSPACES[1]


def host_records():
    records = [{'id': 'mac', 'label': 'This Mac', 'transport': 'local', 'configured': True,
                'state': 'online', 'can_execute': True, 'stop_remote': False}]
    cfg = _config()
    for source in cfg.get('remote_sources') or []:
        name = source.get('name')
        if not name or name == 'mac':
            continue
        records.append({'id': name, 'label': source.get('label') or name,
                        'transport': 'ssh', 'configured': bool(source.get('live_host')),
                        'read_alias': source.get('read_alias') or source.get('host'),
                        'execution_alias': source.get('live_host'),
                        'connector_path': '~/.local/lib/chat-library/host_connector.py',
                        'kind': source.get('kind') or 'ssh', 'node_pattern': source.get('node_pattern') or '',
                        'login_aliases': source.get('login_aliases') or []})
    records.append({'id': 'second-mac', 'label': 'Second Mac', 'transport': 'ssh', 'configured': False,
                    'execution_alias': '', 'read_alias': '', 'connector_path': '~/.local/lib/chat-library/host_connector.py'})
    byid = {r['id']: r for r in records}
    for saved in _saved_hosts():
        if isinstance(saved, dict) and saved.get('id') and saved['id'] != 'mac':
            byid[saved['id']] = dict(byid.get(saved['id'], {}), **saved)
    now = time.time()
    for record in byid.values():
        if record.get('transport') == 'local':
            continue
        with _LOCK:
            observation = dict(_PROBES.get(record['id']) or {})
        record.update(state='unconfigured' if not record.get('configured') else 'unknown', can_execute=False, stop_remote=False)
        if observation:
            record.update(observation)
            if now - observation.get('observed_at', 0) > PROBE_FRESH_S:
                record.update(state='stale', can_execute=False)
        if not record.get('configured'):
            record.update(state='unconfigured', can_execute=False)
    folders_by_host = _workspaces(_index())
    for record in byid.values():
        folders = folders_by_host.get(record['id'], [])
        record['can_browse_files'] = record.get('transport') == 'local' or bool(record.get('read_alias'))
        record['workspaces'] = folders
        record['default_cwd'] = record.get('default_cwd') or (folders[0] if folders else os.path.expanduser('~') if record['id']=='mac' else '')
    return list(byid.values())


def get_host(host_id):
    if not isinstance(host_id, str):
        raise ValueError('Choose an execution host')
    host = next((h for h in host_records() if h.get('id') == host_id), None)
    if not host:
        raise ValueError('Unknown execution host')
    return host


def probe_host(host_id):
    """Share one bounded probe per host across overlapping requests."""
    host = get_host(host_id)
    if host.get('transport') == 'local':
        return dict(host, observed_at=time.time())
    if not host.get('configured'):
        raise ValueError('Configure the SSH host and install its connector first')
    import host_connector
    timeout = host_connector.ssh_timeout(host, PROBE_TIMEOUT_S)
    with _LOCK:
        pending = _PROBING.get(host_id)
        if pending is None:
            _PROBING[host_id] = active = Future()
    if pending is not None:
        try:
            return dict(host, **pending.result(timeout=timeout + 2))
        except TimeoutError:
            return dict(host, state='offline', can_execute=False, error='SSH host check timed out.')

    try:
        state = _probe_inventory(host, timeout)
    except BaseException as exc:
        with _LOCK:
            del _PROBING[host_id]
            active.set_exception(exc)
        raise
    with _LOCK:
        _merge_account_status(host_id, state)
        _PROBES[host_id] = state
        del _PROBING[host_id]
        active.set_result(state)
    return dict(host, **state)


def _ssh_probe_error(stderr, host):
    # SSH and its proxy can report private usernames, paths and endpoints.
    # Match known failure classes and only return fixed messages.
    detail = (stderr or '').lower()
    if host.get('kind') == 'slurm':
        if 'no running slurm job named' in detail:
            return 'There is no running Slurm allocation for this execution host.'
        if 'pam_slurm_adopt' in detail or 'outside a slurm job cgroup' in detail:
            return 'The selected compute node is no longer in your Slurm allocation.'
    if 'host key verification failed' in detail or 'no trusted host key' in detail or 'remote host identification has changed' in detail:
        return 'SSH could not verify the execution host key.'
    if 'permission denied (' in detail or 'too many authentication failures' in detail:
        return 'SSH authentication failed for this execution host.'
    if 'connection refused' in detail:
        return 'The SC SSH route refused the connection. Retry to check the current allocation.' if host.get('kind') == 'slurm' else 'The execution host refused its SSH connection.'
    if 'timed out' in detail or 'operation timeout' in detail:
        return 'The SSH connection to the execution host timed out.'
    if any(reason in detail for reason in ('connection reset', 'connection closed by', 'broken pipe')):
        return 'The SSH connection to the execution host was reset.'
    if any(reason in detail for reason in ('no route to host', 'network is unreachable', 'host is down',
                                           'could not resolve hostname')):
        return 'The execution host did not answer over the network.'
    if "can't open file" in detail and 'no such file or directory' in detail:
        return 'The Library connector is missing on the execution host.'
    return 'SSH connector unavailable. Check its installation, SSH alias and host key.'


def _probe_inventory(host, timeout):
    import host_connector
    host_id = host['id']
    started = time.monotonic()
    try:
        argv = host_connector.ssh_command(host, 'inventory')
        result = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout)
        detail = (result.stderr or '').lower()
        transient = ('timed out', 'operation timeout', 'connection refused', 'connection reset by peer',
                     'connection closed by remote host', 'kex_exchange_identification: read: connection reset')
        permanent = ('permission denied (', 'too many authentication failures', 'host key',
                     'remote host identification has changed', 'no running slurm job named', 'pam_slurm_adopt')
        if (host.get('kind') == 'slurm' and result.returncode == 255 and
                any(reason in detail for reason in transient) and not any(reason in detail for reason in permanent)):
            # Refresh the lookup once within the shared probe. Send waits for the
            # verified result and can then dispatch its original draft normally.
            remaining = started + timeout - time.monotonic()
            if remaining > NODE_LOOKUP_TIMEOUT_S + 1:
                refresh_node(host)
            remaining = started + timeout - time.monotonic()
            if remaining > 1:
                result = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, text=True,
                                        timeout=remaining)
        if result.returncode:
            raise ValueError(_ssh_probe_error(result.stderr, host))
        if len(result.stdout) > 2_000_000:
            raise ValueError('Connector inventory exceeds the response limit')
        remote = json.loads(result.stdout)
        if remote.get('protocol') != host_connector.PROTOCOL or remote.get('host_id') != host_id or not remote.get('machine_id'):
            raise ValueError('Connector identity or protocol does not match this host')
        if host.get('expected_machine_id') and remote['machine_id'] != host['expected_machine_id']:
            raise ValueError('Connector machine identity changed')
        pattern = host.get('node_pattern')
        if host.get('kind') == 'slurm' and (not remote.get('job_id') or pattern and not re.fullmatch(pattern, str(remote.get('hostname') or ''))):
            raise ValueError('Cluster connector is not inside an allocated compute node')
        observed_at = time.time()
        sessions = []
        for row in remote.get('sessions') or []:
            row = dict(row, node=host_id, observed_at=observed_at)
            if 'stop' not in remote.get('capabilities', []) or not row.get('identity'):
                row.update(stop_allowed=False, stop_reason=row.get('stop_reason') or "This host's connector cannot stop sessions; stop it on the host.")
            sessions.append(row)
        state = dict(state='online', can_execute='run' in remote.get('capabilities', []), observed_at=observed_at,
                     machine_id=remote['machine_id'], hostname=remote.get('hostname'), job_id=remote.get('job_id'),
                     accounts=[{k: a.get(k) for k in ('id', 'tool', 'label', 'email', 'plan', 'logged_in', 'eligible', 'disabled', 'models', 'usage')} for a in remote.get('accounts', [])],
                     active_accounts=remote.get('active_accounts') or {}, commands=remote.get('commands') or {},
                     capabilities=remote.get('capabilities') or [], sessions=sessions, error='', last_ok=observed_at)
    except (ValueError, OSError, TypeError, AttributeError, subprocess.TimeoutExpired) as exc:
        with _LOCK:
            previous = dict(_PROBES.get(host_id) or {})
        state = {k: previous[k] for k in ('sessions', 'accounts', 'last_ok', 'machine_id', 'hostname', 'job_id') if k in previous}
        if isinstance(exc, subprocess.TimeoutExpired):
            error = 'SSH host check timed out.'
        elif isinstance(exc, OSError):
            error = 'The SSH client could not run the host check.'
        else:
            error = str(exc)[:240]
        state.update(state='offline' if isinstance(exc, (OSError, subprocess.TimeoutExpired)) else 'error',
                     can_execute=False, observed_at=time.time(), error=error)
    state['seconds'] = round(time.monotonic() - started, 2)
    return state


def session_control(host_id, operation, session, policy=None):
    if operation not in ('stop', 'stop-status'):
        raise ValueError('Unsupported session control')
    import host_connector
    host = get_host(host_id)
    request = dict(session.get('execution_identity') or {}, session=session)
    if policy is not None:
        request['policy'] = policy
    argv = host_connector.ssh_command(host, operation, request)
    result = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=20)
    if result.returncode:
        raise ValueError((result.stderr.strip() or 'Remote control failed')[-400:])
    if len(result.stdout) > 32768:
        raise ValueError('Remote control response exceeds limit')
    response = json.loads(result.stdout)
    if response.get('state') not in ('stop_requested', 'stopped'):
        raise ValueError('Remote control response is invalid')
    return response


def get_hosts(req, query, body):
    return {'hosts': host_records(), 'probe_fresh_s': PROBE_FRESH_S,
            'setup': {'second-mac': ['Enable Tailscale on both Macs and verify the second device in your private tailnet.',
                       'Enable Remote Login on the second Mac; create and test a dedicated SSH alias and verify its host key.',
                       'Install host_connector.py and its private connector.json on the second Mac; credentials remain there.',
                       'Add the second-mac record to data/hosts.json, then explicitly probe the host.']}}


def post_probe(req, query, body):
    origin = req.headers.get('Origin', '') if req is not None else ''
    host = req.headers.get('Host', '') if req is not None else ''
    if origin and origin not in ('http://' + host, 'https://' + host):
        return {'error': 'Cross-origin host probe rejected'}, 403
    try:
        host_id = (body or {}).get('id')
        if (body or {}).get('reconnect') is True:
            refresh_node(get_host(host_id))
        return {'host': probe_host(host_id)}
    except ValueError as exc:
        return {'error': str(exc)}, 400


NODE_LOOKUP = os.environ.get('LIBRARY_SLURM_NODE_LOOKUP', '')
NODE_LOOKUP_TIMEOUT_S = 8


def refresh_node(host):
    """Reconnect: a cluster's cached compute node can be stale after its allocation moved; one live lookup."""
    if host.get('kind') != 'slurm' or not NODE_LOOKUP or not os.access(NODE_LOOKUP, os.X_OK):
        return
    try:
        subprocess.run([NODE_LOOKUP, '--refresh'], stdin=subprocess.DEVNULL, capture_output=True,
                       timeout=NODE_LOOKUP_TIMEOUT_S)
    except (OSError, subprocess.TimeoutExpired):
        pass  # the probe that follows reports the connection state


def _merge_account_status(host_id, state):
    cached = _ACCOUNT_STATUS.get(host_id)
    if not cached or state.get('machine_id') != cached[0] or state.get('job_id') != cached[1]:
        _ACCOUNT_STATUS.pop(host_id, None)
        return
    if time.monotonic() - cached[2] > 900:
        _ACCOUNT_STATUS.pop(host_id, None)
        return
    status = cached[3]
    state['accounts'] = [dict(a, **status.get((a['tool'], a['id']), {})) for a in state.get('accounts', [])]


def _account_command(host, operation, **fields):
    import host_connector
    identity = dict(host_id=host['id'], machine_id=host['machine_id'], job_id=host.get('job_id'))
    result = subprocess.run(host_connector.ssh_command(host, operation, dict(identity, **fields)),
                            stdin=subprocess.DEVNULL, capture_output=True, text=True,
                            timeout=host_connector.ssh_timeout(host, 70 if fields.get('include_usage') else 25))
    if result.returncode or len(result.stdout) > 65536:
        raise ValueError('The connector could not complete the account request. Check the connection and try again.')
    response = json.loads(result.stdout)
    if any(response.get(key) != value for key, value in identity.items()):
        raise ValueError('The execution host changed. Check the connection and try again.')
    return response


def refresh_host_account_quotas(host, force=False):
    """At most one account metadata refresh per cluster at a time."""
    host_id = host['id']
    with _LOCK:
        lock = _ACCOUNT_PROBING.setdefault(host_id, threading.Lock())
    with lock:
        current = get_host(host_id)
        if not current.get('can_execute') or 'account-quota' not in (current.get('capabilities') or []):
            if force:
                raise ValueError('Update the cluster connector or recheck the connection first.')
            return current
        with _LOCK:
            cached = _ACCOUNT_STATUS.get(host_id)
        if not force and cached and cached[:2] == (current['machine_id'], current.get('job_id')) and time.monotonic() - cached[2] < 300:
            return current
        result = _account_command(current, 'account-status', include_usage=True)
        status = {}
        for a in result['accounts']:
            if a.get('tool') not in ('claude', 'codex') or not isinstance(a.get('id'), str):
                continue
            login = a.get('logged_in')
            row = {'logged_in': login if isinstance(login, bool) else None, 'usage': {}}
            if isinstance(a.get('email'), str) and login is True:
                row['email'] = a['email'][:200]
            usage = a.get('usage')
            if isinstance(usage, dict) and login is True and usage.get('fetched_at') and isinstance(usage.get('windows'), list):
                row['usage'] = {k: usage[k] for k in ('logged_in', 'fetched_at', 'windows') if k in usage}
            status[(a['tool'], a['id'])] = row
        with _LOCK:
            observed = _PROBES.get(host_id) or {}
            if any(observed.get(k) != current.get(k) for k in ('machine_id', 'job_id')):
                raise ValueError('The execution host changed. Check the connection and try again.')
            _ACCOUNT_STATUS[host_id] = (current['machine_id'], current.get('job_id'), time.monotonic(), status)
            _merge_account_status(host_id, observed)
        return get_host(host_id)


def ensure_account_quotas(host, provider):
    profiles = [a for a in host.get('accounts', []) if a.get('tool') == provider
                and not a.get('disabled') and a.get('eligible') is not False]
    if len(profiles) < 2 or 'account-quota' not in (host.get('capabilities') or []):
        return host
    try:
        return refresh_host_account_quotas(host)
    except (OSError, ValueError, TypeError, KeyError, subprocess.TimeoutExpired):
        # Launch can still use a configured profile when the quota service cannot report headroom.
        return get_host(host['id'])


def post_host_accounts(req, query, body):
    import accounts
    import host_connector
    origin = req.headers.get('Origin', '') if req is not None else ''
    domain = req.headers.get('Host', '') if req is not None else ''
    if origin and origin not in ('http://' + domain, 'https://' + domain):
        return {'error': 'Cross-origin account request rejected'}, 403
    try:
        if not isinstance(body, dict):
            raise ValueError('Expected an account request')
        host = get_host(body.get('id'))
        host_id, action = host['id'], body.get('action')
        if host.get('transport') != 'ssh' or not host.get('configured'):
            raise ValueError('Choose a configured cluster host')
        account_id, login_id = body.get('account_id'), body.get('login_id')
        if action in ('login-status', 'login-code', 'login-cancel'):
            if not isinstance(account_id, str) or not host_connector.PROFILE.fullmatch(account_id) or not isinstance(login_id, str):
                raise ValueError('Choose an active sign-in')
            key = host_id + ':' + account_id
            with accounts._login_lock:
                session = accounts._login_sessions.get(login_id)
                if not session or session['id'] != key:
                    raise ValueError('This sign-in has expired. Start it again.')
                if action == 'login-status':
                    return {'done': session['done'].is_set(), 'signed_in': session['done'].is_set() and session['result'] == 0}
                if action == 'login-cancel':
                    accounts._login_sessions.pop(login_id, None)
                    session['cancelled'] = True
                elif session.get('tool') != 'claude':
                    raise ValueError('This sign-in is completed in your browser')
            if action == 'login-cancel':
                accounts._stop_remote_login(session['process'])
                return {'cancelled': True}
            return accounts.submit_login_code(key, login_id, body.get('code'))

        if not host.get('can_execute'):
            host = probe_host(host_id)
        if not host.get('can_execute') or not host.get('machine_id'):
            raise ValueError(host.get('error') or 'Cluster unavailable. Check the connection and allocation.')
        if action == 'login':
            provider = body.get('provider')
            if not isinstance(account_id, str) or not host_connector.PROFILE.fullmatch(account_id):
                raise ValueError('Choose a configured account')
            import broker
            if any(run.get('host_id') == host_id and run.get('account_id') == account_id
                   and run.get('status') in ('running', 'starting', 'queued', 'pending')
                   for run in broker.instance().store.list(summaries=True)):
                raise ValueError('This account has an active Library chat. Sign in after its turn finishes.')
            return accounts.start_remote_login(host_id, account_id, provider)
        if 'account-management' not in (host.get('capabilities') or []):
            raise ValueError('Update the cluster connector to check and add accounts here.')
        if action == 'add':
            result = _account_command(host, 'account-add', tool=body.get('provider'), label=body.get('label'))
            return {'account_id': result['account_id']}
        if action == 'refresh':
            if 'account-quota' in (host.get('capabilities') or []):
                current = refresh_host_account_quotas(host, force=True)
                return {'ok': True, 'checked': len(current.get('accounts', []))}
            result = _account_command(host, 'account-status')
            with _LOCK:
                current = _PROBES.get(host_id) or {}
                if any(current.get(k) != host.get(k) for k in ('machine_id', 'job_id')):
                    raise ValueError('The execution host changed. Check the connection and try again.')
                status = {(a['tool'], a['id']):{k:a[k] for k in ('logged_in','email') if k in a}
                          for a in result['accounts']}
                _ACCOUNT_STATUS[host_id] = (host['machine_id'], host.get('job_id'), time.monotonic(), status)
                _merge_account_status(host_id, current)
            return {'ok': True, 'checked': len(status)}
        raise ValueError('Unsupported account action')
    except subprocess.TimeoutExpired:
        return {'error': 'Cluster account check timed out. Try again.'}, 504
    except (KeyError, ValueError, TypeError, RuntimeError, OSError) as exc:
        return {'error': str(exc)}, 400


ROUTES = {('GET', '/api/hosts'): get_hosts, ('POST', '/api/hosts/probe'): post_probe,
          ('POST', '/api/hosts/accounts'): post_host_accounts}
BACKGROUND = []
