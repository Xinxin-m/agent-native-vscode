"""Names the lock behind a pile-up: writes every thread's stack to data/thread-stacks.log, grouped.

Only file names, line numbers and function names are written, never arguments or data.
The server calls report() when too many requests wait. `kill -USR1 <pid>` writes a raw
dump even when Python itself is stuck; only a server that called install() survives that signal.
"""
from collections import Counter
import faulthandler
import os
import signal
import sys
import threading
import time
import traceback

EVERY_S = 60
MAX_BYTES = 2_000_000
_last = [float('-inf')]
_guard = threading.Lock()
_log = None


def install(path):
    global _log
    if os.path.exists(path) and os.path.getsize(path) > MAX_BYTES:
        os.truncate(path, 0)
    _log = open(path, 'a')
    faulthandler.register(signal.SIGUSR1, file=_log, all_threads=True)


def stacks():
    """[('file:line function < caller < ...', threads)], most common first."""
    count = Counter()
    for frame in sys._current_frames().values():
        calls = traceback.StackSummary.extract(traceback.walk_stack(frame), limit=8, lookup_lines=False)
        count[' < '.join(f'{os.path.basename(c.filename)}:{c.lineno} {c.name}' for c in calls)] += 1
    return count.most_common()


def report(reason):
    """At most one report a minute, so a long pile-up cannot fill the disk or slow the server further."""
    with _guard:
        if _log is None or time.monotonic() - _last[0] < EVERY_S or _log.tell() > MAX_BYTES:
            return
        _last[0] = time.monotonic()
    lines = [f'{n:4} {stack}' for stack, n in stacks()]
    _log.write('\n'.join([f'{time.strftime("%Y-%m-%d %H:%M:%S")} {reason}', *lines, '']) + '\n')
    _log.flush()
