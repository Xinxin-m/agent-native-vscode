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
    return snapshot.name
