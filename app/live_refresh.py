#!/usr/bin/env python3
"""Continuously publish changed local transcripts without paid labels or server restarts."""
import fcntl
import hashlib
import json
import os
import threading
import time

import indexer
from live_library import LiveLibrary


def load(path, default):
    try:
        with open(path) as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return default


def running_keys(path=None):
    """Chat keys of running sessions in the last live inventory (data/live.json)."""
    rows = load(path or os.path.join(indexer.DATA, 'live.json'), {}).get('sessions') or []
    return {r['tool'] + '-' + r['session_id'] for r in rows
            if isinstance(r, dict) and r.get('alive') and r.get('tool') and r.get('session_id')}


def save_index(path, index):
    """One chat per line, so json_cache parses only the chats that changed."""
    tmp = f'{path}.{os.getpid()}.{threading.get_ident()}.tmp'
    with open(tmp, 'w') as handle:
        handle.write('{\n' + ',\n'.join(json.dumps(key) + ': ' + json.dumps(chat, ensure_ascii=False) for key, chat in index.items()) + '\n}')
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(tmp, path)


LIGHT_FIELDS = ('src_sig', 'files_all', 'source_locations') + indexer.EXECUTION_FIELDS


def index_stat():
    try:
        st = os.stat(indexer.INDEX)
    except OSError:
        return None
    return st.st_mtime_ns, st.st_size, st.st_ino


def light_view(index):
    """Only what the transcript scan reads from each saved chat; avoids holding the whole index."""
    return {key: {f: chat[f] for f in LIGHT_FIELDS if f in chat} for key, chat in index.items()}


TICKING = ('src_sig', 'content_sig', 'ts_last', 'usage', 'usage_days', 'usage_buckets', 'models')
TICK_EVERY = 30


def shown(chat, signature):
    """Digest of all a client shows for this chat, without the values that move with every tool call."""
    meta = {field: value for field, value in indexer.meta_of(chat, signature).items() if field not in TICKING}
    meta['resume'] = (meta.get('resume') or {}).get('model')
    return hashlib.sha256(json.dumps([meta, chat['turns'], chat['files_changed']]).encode()).digest()


def publish(library, live_keys=None, last=None):
    """Write the changed chats to the archive and return how many. last is the caller's record of what
    it wrote, {'shown': {}, 'at': 0}: with it, a change that only ticks waits for the next write or TICK_EVERY."""
    cfg = load(indexer.CONFIG, {})
    keys = running_keys() if live_keys is None else live_keys
    # Scan against a light copy of the index that is reloaded only when index.json changes.
    stat = index_stat()
    if stat is None or stat != library.index_stat:
        saved = load(indexer.INDEX, None)
        if saved is None:
            raise RuntimeError('Archive index unreadable; preserving existing data')
        library.index_light, library.index_stat = light_view(saved), stat
    library.refresh(library.index_light, cfg, keys)
    if not library.records:
        return 0
    digests = {key: shown(*record) for key, record in library.records.items()} if last else {}
    if last and digests.items() <= last['shown'].items() and time.monotonic() - last['at'] < TICK_EVERY:
        return 0
    # Serialize archive writes without waiting for the pipeline's paid labeling stages.
    with open(os.path.join(indexer.DATA, 'archive-write.lock'), 'a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0
        saved = load(indexer.INDEX, None)
        if saved is None:
            raise RuntimeError('Archive index unreadable; preserving existing data')
        merged = library.merge(saved)
        changed = {key:chat for key,(chat, _) in library.records.items()
                   if saved.get(key, {}).get('src_sig') != merged[key].get('src_sig')}
        if changed:
            for key, chat in changed.items():
                previous = load(os.path.join(indexer.CHATS, key + '.json'), {})
                indexer.preserve_execution_metadata(chat, previous)
                indexer.bind_running_handoff(chat)
                indexer.mark_quota_handoff_seed(chat)
                indexer.preserve_execution_metadata(merged[key], chat)
                indexer.atomic_json_dump(chat, os.path.join(indexer.CHATS, key + '.json'))
            save_index(indexer.INDEX, merged)
            library.index_light, library.index_stat = light_view(merged), index_stat()
        # The archive now owns these snapshots. Retain signatures, not turn bodies.
        library.records.clear()
        if last:
            last['shown'].update(digests)
            last['at'] = time.monotonic()
        return len(changed)


SUMMARY_EVERY = 600


def main():
    # Only one live worker; it may safely overlap the server and ordinary hooks.
    with open(os.path.join(indexer.DATA, 'live-refresh.lock'), 'a') as lease:
        fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
        library = LiveLibrary(interval=0)
        last = {'shown': {}, 'at': 0}
        refreshed = cycles = 0
        last_summary = time.monotonic()
        last_error = None
        while True:
            started = time.monotonic()
            try:
                count = publish(library, last=last)
                refreshed += count
                cycles += bool(count)
                last_error = None
            except Exception as error:
                message = f'live refresh: {type(error).__name__}: {error}'
                if message != last_error:
                    print(message, flush=True)
                last_error = message
            if refreshed and started - last_summary >= SUMMARY_EVERY:
                print(f'live refreshed {refreshed} chats in {cycles} cycles since last summary', flush=True)
                refreshed = cycles = 0
                last_summary = started
            time.sleep(max(.1, 2-(time.monotonic()-started)))


if __name__ == '__main__':
    main()
