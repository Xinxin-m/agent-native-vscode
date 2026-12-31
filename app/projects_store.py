"""The one writer of data/projects.json: a lock shared by threads and processes, a snapshot, an atomic replace."""
import contextlib
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import tempfile
import threading
import uuid

LOCK = threading.RLock()
KEEP_SNAPSHOTS = 30
# Cited as taxonomy delivery evidence in docs/USER-REQUIREMENTS.md.
PINNED = {'20261115T100033.937233Z-e608338c.json'}


@contextlib.contextmanager
def locked(data):
    """Hold the in-process lock and an flock on data/projects.lock (scripts such as classify.py are other processes)."""
    with LOCK, open(Path(data) / 'projects.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def save(data, updated):
    """Snapshot the current file, then replace it with `updated`. Call inside `locked`."""
    data = Path(data)
    path = data / 'projects.json'
    snapshots = data / 'project-snapshots'
    snapshots.mkdir(exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ')
    snapshot = snapshots / (stamp + '-' + uuid.uuid4().hex[:8] + '.json')
    if path.exists():
        # Exact original bytes, including fields unknown to this module.
        with snapshot.open('xb') as out:
            out.write(path.read_bytes())
            out.flush(); os.fsync(out.fileno())
    fd, temp = tempfile.mkstemp(prefix='.projects-', suffix='.tmp', dir=data)
    try:
        with os.fdopen(fd, 'w') as out:
            json.dump(updated, out, ensure_ascii=False, indent=1)
            out.flush(); os.fsync(out.fileno())
        os.replace(temp, path)
    finally:
        if os.path.exists(temp): os.unlink(temp)
    prune_snapshots(data)
    return snapshot.name


def prune_snapshots(data, keep=KEEP_SNAPSHOTS, dry_run=False):
    """Delete all but the newest `keep` snapshots (names sort by time) and the pinned ones."""
    snapshots = sorted(p for p in (Path(data) / 'project-snapshots').glob('[0-9]*Z-*.json') if p.name not in PINNED)
    old = snapshots[:max(0, len(snapshots) - keep)]
    if not dry_run:
        for path in old:
            path.unlink()
    return old


if __name__ == '__main__':
    import sys
    dry = '--dry-run' in sys.argv
    data = Path(__file__).resolve().parent / 'data'
    with locked(data):
        old = prune_snapshots(data, dry_run=dry)
        size = sum(p.stat().st_size for p in old) if dry else None
    for path in old:
        print(('would delete ' if dry else 'deleted ') + path.name)
    print(f'{len(old)} snapshots' + (f', {size / 1e9:.2f} GB' if dry else ''))
