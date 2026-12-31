"""Queue a signed Library Code release for a safe install."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request

import install

sys.path.insert(0, str(install.ROOT.parent / 'chat-dashboard'))

LABEL = 'local.library.code.idle-install'
STATE = install.ROOT / 'output' / 'idle-install'
JOURNALS = install.ROOT.parent / 'chat-dashboard/data/execution/runs'
TERMINAL = {'completed', 'failed', 'interrupted'}


class Busy(install.GuardError):
    pass


def api(path):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open('http://127.0.0.1:8744/api/' + path, timeout=12) as response:
        return json.load(response)


def survives_restart(run):
    """A local run owned by provider_host.py, which a restarted backend reattaches.

    Mirrors the preconditions of broker.Broker._reattach_control; any other
    non-terminal run would be interrupted by a backend restart.
    """
    host = run.get('process_host') or {}
    folder = JOURNALS / str(run.get('id')) / 'host'
    if (run.get('host_id', 'mac') not in ('mac', 'local') or run.get('process_transport') == 'ssh'
            or host.get('dir') != str(folder) or not (folder / 'out.jsonl').is_file()):
        return False
    try:
        if json.loads((folder / 'provider.json').read_text())['pid'] != run.get('process_pid'):
            return False
    except (OSError, ValueError, KeyError, TypeError):
        return False
    from broker import observe_process
    return observe_process(run)['state'] != 'unknown'


def check_runs(rows):
    if not isinstance(rows, list):
        raise Busy('Run inventory unavailable.')
    for row in rows:
        if row.get('status') not in TERMINAL and not survives_restart(row):
            raise Busy(f"Run {row.get('id')} would be interrupted by a backend restart.")
        if row.get('recovery_blocked'):
            if row.get('host_id', 'mac') in ('mac', 'local') and row.get('process_transport') != 'ssh':
                from broker import observe_process
                if observe_process(row)['state'] in ('exited', 'reused'):
                    continue
            raise Busy('Waiting for a previously interrupted provider process to exit.')


def open_runs():
    runs = [json.loads((folder / 'run.json').read_bytes()) for folder in JOURNALS.iterdir()
            if (folder / 'run.json').is_file()]
    return [run for run in runs if run.get('status') not in TERMINAL]


def frontmost_bundle_id():
    script = 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier.js'
    result = subprocess.run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', script],
                            capture_output=True, text=True, timeout=5, check=True)
    return result.stdout.strip()


def require_idle():
    """Nothing a backend restart or a client swap would interrupt is running.

    Agents outside the Library (Claude Desktop, the Codex apps, terminals) are
    unaffected by either; the client's own children are checked by install.py.
    """
    check_runs(api('runs').get('runs'))
    # /api/runs on older backends is limited to the newest 100 records.
    if not JOURNALS.is_dir():
        raise Busy('Run inventory unavailable.')
    runs = open_runs()
    check_runs(runs)
    hosts = {(run.get('process_host') or {}).get('pid') for run in runs}
    server = backend_pid(f'gui/{os.getuid()}/com.chatdashboard.server')
    # Short polls (ssh to SC, ps) may die with the old backend and are simply rerun; a provider may not.
    providers = sorted(pid for pid, row in install.processes().items() if row['parent'] == server and pid not in hosts
                       and Path(row['command']).name in ('claude', 'codex'))
    if providers:
        raise Busy(f'Backend child providers {providers} would be interrupted by a backend restart.')
    if frontmost_bundle_id() == 'local.library.code':
        raise Busy('Waiting for Library Code to leave the foreground before updating.')


def require_closed_client():
    if install.client_processes(install.processes(), install.APP):
        raise Busy('Waiting for Library Code to quit so its workspace can be preserved.')


def atomic_write(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(value)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


def save(path, value):
    atomic_write(path, json.dumps(value, indent=2).encode() + b'\n')


def enable():
    plist = Path.home() / 'Library/LaunchAgents' / (LABEL + '.plist')
    options = {'Label': LABEL, 'ProgramArguments': [sys.executable, str(Path(__file__).resolve()), 'poll'],
               'RunAtLoad': True, 'StartInterval': 60, 'ProcessType': 'Background',
               'StandardErrorPath': str(STATE / 'errors.log')}
    data = plistlib.dumps(options)
    if plist.exists() and plist.read_bytes() != data:
        raise SystemExit('Existing LaunchAgent has different settings: ' + str(plist))
    if not plist.exists():
        atomic_write(plist, data)
    domain = f'gui/{os.getuid()}'
    if subprocess.run(['launchctl', 'print', domain + '/' + LABEL], capture_output=True).returncode:
        subprocess.run(['launchctl', 'bootstrap', domain, str(plist)], check=True)


def backend_hash():
    digest = hashlib.sha256()
    for source in sorted((install.ROOT.parent / 'chat-dashboard').glob('*.py')):
        digest.update(source.name.encode() + b'\0' + source.read_bytes() + b'\0')
    return digest.hexdigest()


def backend_pid(service):
    result = subprocess.run(['/bin/launchctl', 'print', service], check=True,
                            text=True, capture_output=True)
    match = re.search(r'^\s*pid = (\d+)\s*$', result.stdout, re.MULTILINE)
    if not match:
        raise Busy('Waiting for the Library backend.')
    return int(match[1])


def refresh_backend(job, path):
    if backend_hash() != job['backend']:
        raise install.GuardError('Backend source changed after queueing. Review the release again.')
    service = f'gui/{os.getuid()}/com.chatdashboard.server'
    pid = backend_pid(service)
    if 'refresh_requested_pid' not in job:
        require_idle()
        job['refresh_requested_pid'] = pid
        job['open_runs'] = {run['id']: run.get('process_identity') for run in open_runs()}
        save(path, job)
        subprocess.run(['/bin/launchctl', 'kill', 'SIGTERM', service], check=True)
    # KeepAlive starts the replacement. A crash here resumes verification on
    # the next tick without sending another termination signal.
    if backend_pid(service) == job['refresh_requested_pid']:
        raise Busy('Waiting for the updated Library backend to start.')
    for rid, identity in job.get('open_runs', {}).items():
        run = api('run?' + urllib.parse.urlencode({'id': rid, 'after': 10**12}))['run']
        if run.get('recovery_blocked') or run.get('status') == 'interrupted' or (
                run.get('status') not in TERMINAL and run.get('process_identity') != identity):
            raise install.GuardError(f'Hosted run {rid} was not reattached after the backend restart.')
    job['backend_ready'] = True
    save(path, job)


def poll(job, path):
    closed_only = job.get('when_app_closed') and not job.get('backend')
    check_ready = require_closed_client if closed_only else require_idle
    try:
        check_ready()
    except (Busy, OSError, ValueError, TypeError, KeyError, AttributeError, subprocess.SubprocessError) as exc:
        reason = str(exc)
        if job.get('waiting') != reason:
            save(path, dict(job, waiting=reason))
        return
    current = install.bundle_hash(install.APP)
    if current == job['sha256']:
        reason = 'Release is already in place; the check after its swap did not finish.'
        save(STATE / 'last-install.json', dict(job, result={'ok': False, 'installed': True, 'error': reason}))
        raise install.GuardError(reason)
    if current != job['previous']:
        raise install.GuardError('Daily bundle changed since this release was queued.')
    if job.get('backend') and not job.get('backend_ready'):
        refresh_backend(job, path)
        require_idle()
    try:
        result = install.install(Path(job['candidate']), job['sha256'], job['extension'],
                                 restart=not closed_only, before_replace=check_ready, expected_previous=job['previous'])
    except Exception as exc:
        # A check after the swap (window restore, drafts, runs) can fail with the new bundle already in place.
        if install.bundle_hash(install.APP) == job['sha256']:
            save(STATE / 'last-install.json', dict(job, result={'ok': False, 'installed': True, 'error': str(exc)}))
        raise
    save(STATE / 'last-install.json', dict(job, result=result))
    path.unlink()
    result['retired'] = install.retire_obsolete()
    result['receipts'] = install.retire_receipts()
    save(STATE / 'last-install.json', dict(job, result=result))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='mode', required=True)
    commands.add_parser('enable')
    commands.add_parser('poll')
    queue = commands.add_parser('queue')
    queue.add_argument('candidate', type=Path)
    queue.add_argument('sha256')
    queue.add_argument('extension')
    mode = queue.add_mutually_exclusive_group()
    mode.add_argument('--refresh-backend', action='store_true')
    mode.add_argument('--when-app-closed', action='store_true',
                      help='replace only the closed desktop bundle, independent of provider activity')
    args = parser.parse_args()
    STATE.mkdir(exist_ok=True, parents=True, mode=0o700)
    if args.mode == 'enable':
        enable()
        return
    path = STATE / 'pending.json'
    with (STATE / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.mode == 'queue':
            candidate = args.candidate.resolve(strict=True)
            install.validate_candidate(candidate, args.sha256, args.extension)
            previous = install.bundle_hash(install.APP)
            if args.sha256 == previous:
                raise SystemExit('Release already installed.')
            job = {'candidate': str(candidate), 'sha256': args.sha256,
                   'extension': args.extension, 'previous': previous}
            if args.refresh_backend:
                job['backend'] = backend_hash()
            if args.when_app_closed:
                job['when_app_closed'] = True
            save(path, job)
        elif path.exists():
            job = json.loads(path.read_text())
            if job.get('error'):
                return
            try:
                poll(job, path)
            except Busy as exc:
                save(path, dict(job, waiting=str(exc)))
            except install.GuardError as exc:
                # These guards run before closing the client. Preserve the
                # queued release until the open client can be replaced safely.
                reason = str(exc)
                if reason.startswith(('Dirty native editor', 'Client owns external processes', 'Client has no open window')):
                    save(path, dict(job, waiting=reason))
                elif (job.get('when_app_closed') and reason.startswith(('Client is running;', 'Client reopened'))) or reason in (
                    'The daily client must use the verified 19342 debugging endpoint for preservation checks',
                    'Cannot verify the daily client debugging endpoint',
                    'Debugging endpoint does not belong to the selected client process tree',
                ):
                    save(path, dict(job, waiting='Waiting for Library Code to quit so its workspace can be preserved.'))
                else:
                    save(path, dict(job, error=str(exc)))
                    raise
            except Exception as exc:
                save(path, dict(job, error=str(exc)))
                raise


if __name__ == '__main__':
    main()
