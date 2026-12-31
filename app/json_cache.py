"""Parsed data files for request handlers, refreshed off the request path.

index.json is rewritten every few seconds while any chat is active, and parsing
its 34 MB in one call stops every thread of the server for half a second.
So each changed file is parsed once for all callers, and only the chats whose
text changed are parsed again; the others stay the same objects.
latest() returns the newest parsed copy at once and re-reads a changed file in a
background thread; only the first read of a file waits. current() waits for the
file as it is now. Values are shared between callers: never mutate them.
"""
import json
import os
import threading

_FILES = {}  # path -> (stamp, value, rows)
_READING = {}  # path -> lock held while that file is read
_REFRESHING = set()
_LOCK = threading.Lock()

# How the writers of a {key: {...}} file separate its rows: one row per line, or indent=1.
# A JSON string never holds a raw newline, so the separators cannot occur inside a row.
LAYOUTS = ((b'{\n"', b'}\n}', b',\n', 2, 2, b''),
           (b'{\n "', b'\n }\n}', b'\n },\n ', 3, 5, b'}'))


def _stamp(path):
    try:
        st = os.stat(path)
        return (st.st_mtime_ns, st.st_size, st.st_ino)
    except OSError:
        return None


def _parse(raw, known):
    """raw's value and its rows by their text, reusing the rows already known by the same text."""
    for start, end, between, head, tail, close in LAYOUTS:
        if raw.startswith(start) and raw.endswith(end):
            rows = {text: known.get(text) or json.loads(b'{' + text + close + b'}')
                    for text in raw[head:-tail].split(between)}
            return {key: value for row in rows.values() for key, value in row.items()}, rows
    return json.loads(raw), {}


def _read(path):
    stamp = _stamp(path)  # taken first, so a write during the parse is seen as a change
    with open(path, 'rb') as fh:
        raw = fh.read()
    value, rows = _parse(raw, _FILES[path][2] if path in _FILES else {})
    _FILES[path] = (stamp, value, rows)
    return value


def current(path, default):
    """The file as it is now; callers that arrive during a read share it. An unreadable file gives the last good copy."""
    path = str(path)
    with _READING.setdefault(path, threading.Lock()):
        entry = _FILES.get(path)
        if entry and entry[0] == _stamp(path):
            return entry[1]
        try:
            return _read(path)
        except (OSError, ValueError):
            return entry[1] if entry else default


def _refresh(path):
    try:
        current(path, None)
    finally:
        with _LOCK:
            _REFRESHING.discard(path)


def with_key(path, key):
    """latest(), except that a key it lacks is looked for in the file as it is now."""
    value = latest(path, {})
    return current(path, value) if key and key not in value else value


def latest(path, default):
    path = str(path)
    entry = _FILES.get(path)
    if entry is None:
        return current(path, default)
    if entry[0] != _stamp(path):
        with _LOCK:
            start = path not in _REFRESHING
            _REFRESHING.add(path)
        if start:
            threading.Thread(target=_refresh, args=(path,), daemon=True).start()
    return entry[1]
