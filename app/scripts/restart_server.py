"""Restart com.chatdashboard.server without breaking a running chat.

    python3 scripts/restart_server.py [--timeout HOURS] [--remove PATH ...] [--log FILE]

Wait for runs a restart would interrupt (remote, direct-child or unverifiable providers) to finish before restarting the server and the attention
watcher. Verify that previously blocked hosted runs reattach or finish.
--remove deletes files right before the restart (each is logged to
DELETED_<date>.md beside --log).
"""
import argparse
import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import time
import urllib.parse
import urllib.request
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parent / 'library-code-oss' / 'integration'))
from idle_install import survives_restart  # noqa: E402  one owner of the hosted-run rule
RUNS = ROOT / 'data' / 'execution' / 'runs'
SERVER = f'gui/{os.getuid()}/com.chatdashboard.server'
ATTENTION = f'gui/{os.getuid()}/com.chatdashboard.attention'
TERMINAL = {'completed', 'failed', 'interrupted'}
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def log(message):
    print(f'{datetime.datetime.now().astimezone():%Y-%m-%d %H:%M:%S %Z} {message}', flush=True)


def service_pid(service):
    result = subprocess.run(['/bin/launchctl', 'print', service], capture_output=True, text=True)
    match = re.search(r'^\s*pid = (\d+)\s*$', result.stdout, re.MULTILINE)
    return int(match[1]) if result.returncode == 0 and match else None


def api(path):
    with OPENER.open('http://127.0.0.1:8744' + path, timeout=8) as response:
        return json.load(response)


def active_runs():
    """Every non-terminal run, from run.json (status changes are written at once)."""
    runs = []
    for path in RUNS.glob('*/run.json'):
        run = json.loads(path.read_text())
        if run.get('status') not in TERMINAL:
            runs.append(run)
    return runs


def open_runs():
    # The API includes in-memory states. Check the complete journal inventory
    # as well because /api/runs returns only the newest 100 rows.
    rows = api('/api/runs')['runs']
    if not isinstance(rows, list):
        raise ValueError('Invalid Library run inventory')
    return {r['id']: r for r in (*rows, *active_runs()) if r['status'] not in TERMINAL}


def restart_blockers():
    """Open runs a restart would interrupt; provider-hosted local runs are reattached."""
    return {rid: r for rid, r in open_runs().items() if not survives_restart(r)}


def alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def describe(run):
    host = 'hosted' if run.get('process_host') else 'direct child'
    return (f"{run['id']} {run.get('provider')} session {run.get('session_id') or '-'} {run['status']}/{run.get('phase')} "
            f"pid {run.get('process_pid')} ({host})")


def verify_reattachment(before):
    query = urllib.parse.urlencode({'id': before['id'], 'after': before.get('last_seq') or 0})
    deadline = time.monotonic() + 30
    while True:
        result = api('/api/run?' + query)
        after = result['run']
        attached = (not after.get('recovery_blocked')
                    and after.get('process_identity') == before.get('process_identity')
                    and any(e.get('event') == 'reattached' for e in result['events']))
        if attached or after.get('recovery_blocked') or time.monotonic() >= deadline:
            return after, attached
        time.sleep(.5)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--timeout', type=float, default=24, help='hours to wait for active runs to finish')
    parser.add_argument('--remove', action='append', default=[], help='file to delete right before the restart')
    parser.add_argument('--log', default='', help='deploy log path; DELETED_<date>.md is written beside it')
    args = parser.parse_args()

    old_pid = service_pid(SERVER)
    if not old_pid:
        raise SystemExit('Could not read the current server PID from launchd')
    log(f'Server PID {old_pid}. Waiting until no Library run is active.')
    deadline = time.monotonic() + args.timeout * 3600
    shown = None
    while True:
        if service_pid(SERVER) != old_pid:
            raise SystemExit('The server was restarted by someone else; nothing done.')
        blockers = restart_blockers()
        if not blockers:
            break
        ids = sorted(blockers)
        if ids != shown:
            log('Waiting for: ' + '; '.join(describe(r) for r in blockers.values()))
            shown = ids
        if time.monotonic() > deadline:
            raise SystemExit('Time limit reached with active runs. Server was not restarted.')
        time.sleep(2)

    hosted = [r for r in api('/api/runs')['runs'] if r.get('process_host') and r.get('recovery_blocked')]
    hosted += [r for r in open_runs().values() if r['id'] not in {h['id'] for h in hosted}]
    for path in map(Path, args.remove):
        if path.exists():
            path.unlink()
            stamp = datetime.date.today().isoformat()
            ledger = Path(args.log).parent / f'DELETED_{stamp}.md' if args.log else None
            if ledger:
                with ledger.open('a') as handle:
                    handle.write(f'- {datetime.datetime.now().astimezone():%H:%M %Z} deleted `{path}` (approved in the pending deploy list)\n')
            log(f'Deleted {path}')
    if restart_blockers():
        raise SystemExit('New Library activity appeared before restart. Server was not restarted.')
    started = time.time()
    subprocess.run(['/bin/launchctl', 'kickstart', '-k', SERVER], check=True)
    for _ in range(120):
        try:
            if service_pid(SERVER) not in (None, old_pid) and isinstance(api('/api/runs').get('runs'), list):
                break
        except (OSError, ValueError):
            pass
        time.sleep(.5)
    else:
        raise SystemExit('Server restarted but /api/runs did not answer within 60 s')
    new_pid = service_pid(SERVER)
    log(f'Server restarted: PID {old_pid} -> {new_pid}, API answering after {time.time() - started:.1f} s.')
    old_attention = service_pid(ATTENTION)
    subprocess.run(['/bin/launchctl', 'kickstart', '-k', ATTENTION], check=True)
    for _ in range(40):
        if service_pid(ATTENTION) not in (None, old_attention):
            break
        time.sleep(.25)
    log(f'Attention watcher restarted: PID {old_attention} -> {service_pid(ATTENTION)}.')

    failures = []
    for before in hosted:
        after, attached = verify_reattachment(before)
        if not attached:
            failures.append(before['id'])
        log(f"Hosted run {before['id']}: before {before['status']}/{before.get('phase')}, after {after['status']}/{after.get('phase')}, "
            f"provider pid {before.get('process_pid')} alive {alive(before['process_pid'])}, "
            f"{'reattached' if attached else 'NOT reattached: ' + str(after.get('error'))}")
    if not hosted:
        log('No blocked hosted run needed reattachment.')
    if failures:
        raise SystemExit('Reattachment could not be verified for: ' + ', '.join(failures))


if __name__ == '__main__':
    main()
