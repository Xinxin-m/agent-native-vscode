#!/usr/bin/env python3
"""
server.py — Local API + static frontend for the chat-history dashboard.

Stdlib only. Run:  python3 server.py  (port from data/config.json, default 8744)

Endpoints
  GET  /                      frontend
  GET  /api/state             config + projects + chat metas + views + dirs
  GET  /api/chat?key=K        full cleaned chat (turns + files)
  POST /api/view              {key} increment view counter
  POST /api/projects          {action: create|rename|delete|reorder, ...}
  POST /api/assign            {key, project}  (project=null -> ungrouped)
  POST /api/delete_chat       {key}  permanent: source transcript(s) + cleaned copy
  POST /api/config            {excluded_cwds: [...]}
  POST /api/rescan            refresh local and remote history, enrich, and group
  POST /api/sync              parse-only refresh; include_remote requests a manual scan
  GET  /api/history_refresh  progress for a manual history refresh
  POST /api/send              {key, message, model?, effort?} resume via claude/codex CLI
  POST /api/open              {path} open file in editor
"""
import fcntl, gzip, hashlib, json, mimetypes, os, re, resource, shutil, stat, subprocess, sys, threading, time, urllib.parse, urllib.request
from pathlib import Path
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import clis  # noqa: E402  (the CLIs are invisible to a service's minimal PATH)
from automation import automation_kind, effective_projects
from enrich import conversation_title, display_title
import json_cache
import live_refresh
import projects_store
import notices
import sidebar
import thread_report

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
WEB = os.path.join(HERE, "web")
CHATS = os.path.join(DATA, "chats")

FILES = {
    "index": os.path.join(DATA, "index.json"),
    "enrich": os.path.join(DATA, "enrich.json"),
    "projects": os.path.join(DATA, "projects.json"),
    "flags": os.path.join(DATA, "chat_flags.json"),
    "views": os.path.join(DATA, "views.json"),
    "seen": os.path.join(DATA, "seen.json"),
    "live": os.path.join(DATA, "live.json"),
    "config": os.path.join(DATA, "config.json"),
    "visible_agent_sessions": os.path.join(DATA, "visible_agent_sessions.json"),
}
LOCK = threading.Lock()
SCAN_LOCK = threading.Lock()
_HISTORY_REFRESH_JOBS = OrderedDict()
STATE_LOCK = threading.Lock()  # guards _STATE, the cached /api/state bytes
_STATE = {}
_DELETED = {}  # chats deleted since this server started -> when; one that comes back into the index stays hidden
_DELETING = threading.Lock()  # held while such chats are dropped from the index again
_STATE_HISTORY = OrderedDict()  # Current and four previous chat-row fingerprints.
_CHAT_CACHE = OrderedDict()
_CHAT_LOCK = threading.Lock()
_RESPONSE_LOCK = threading.Lock()
_STATE_ERROR = {}  # last failed build: {"message", "at", "logged"}; cleared by a good build
STATE_RETRY_S = 5


def jload(name, default):
    try:
        return json.load(open(FILES[name]))
    except Exception:
        return default


def saved_index():
    """data/index.json as it is now. Its rows are shared with every reader: never edit them."""
    return json_cache.current(FILES["index"], {})


def jsave(name, obj):
    if name == "projects":
        with projects_store.locked(DATA):
            projects_store.save(DATA, obj)
        return
    tmp = FILES[name] + ".tmp"
    json.dump(obj, open(tmp, "w"), ensure_ascii=False, indent=1)
    os.replace(tmp, FILES[name])


def default_projects():
    return {"projects": [], "assignments": {}}


# ------------------------------------------------- models the composer offers
# Claude aliases resolve to the current model of that tier, so they keep working
# across releases; effort levels are the CLI's own --effort values.
# Exact versions come from the extra models each Claude CLI profile caches from
# the server (`additionalModelOptionsCache` in .claude.json) and from an optional
# model tiers file (config `models_file`); newest first within each family.
CLAUDE_MODEL_CACHES = ("~/.claude.json", "~/.claude-profiles/*/.claude.json")
CLAUDE_ID = re.compile(r"claude-([a-z]+)-(\d+)(?:-(\d+))?$")
_MODEL_SOURCES = {}  # path -> ((mtime_ns, size), extracted value)


def _model_source(path, extract):
    """extract(json) for path, re-read only when the file changes."""
    try:
        st = os.stat(path)
    except OSError:
        return None
    hit = _MODEL_SOURCES.get(path)
    if hit and hit[0] == (st.st_mtime_ns, st.st_size):
        return hit[1]
    try:
        with open(path) as fh:
            value = extract(json.load(fh))
    except Exception:
        value = None
    _MODEL_SOURCES[path] = ((st.st_mtime_ns, st.st_size), value)
    return value


def claude_cached_models():
    """Model values the Claude CLI was offered, from every profile (only that key is read)."""
    import glob
    out = []
    for pattern in CLAUDE_MODEL_CACHES:
        for path in sorted(glob.glob(os.path.expanduser(pattern))):
            for entry in _model_source(path, lambda d: d.get("additionalModelOptionsCache")) or []:
                value = entry.get("value") if isinstance(entry, dict) else None
                if isinstance(value, str) and value not in out:
                    out.append(value)
    return out


def claude_tier_models():
    path = _model_source(FILES["config"], lambda d: d.get("models_file"))
    tiers = _model_source(os.path.expanduser(path), lambda d: d.get("tiers")) if isinstance(path, str) and path else None
    return [str(t.get("claude")) for t in (tiers or {}).values() if isinstance(t, dict) and t.get("claude")]


def claude_models():
    families = {}  # family -> {version tuple: [id, has 1M variant]}
    for value in claude_cached_models() + claude_tier_models():
        base = value[:-4] if value.lower().endswith("[1m]") else value
        m = CLAUDE_ID.match(base)
        if not m:
            continue
        entry = families.setdefault(m[1], {}).setdefault((int(m[2]), int(m[3] or 0)), [base, False])
        entry[1] = entry[1] or base != value
    out = []
    for family, versions in families.items():
        for (major, minor), (base, long) in sorted(versions.items(), reverse=True):
            name = family.title() + " " + str(major) + ("." + str(minor) if CLAUDE_ID.match(base)[3] else "")
            out.append({"id": base, "name": name})
            if long:
                out.append({"id": base + "[1m]", "name": name + " (1M context)"})
    return out + CLAUDE_MODELS


CLAUDE_MODELS = [
    {"id": "", "name": "Session default"},
    {"id": "opus", "name": "Opus (CLI alias)"},
    {"id": "opus[1m]", "name": "Opus (1M context)"},
    {"id": "sonnet", "name": "Sonnet (CLI alias)"},
    {"id": "sonnet[1m]", "name": "Sonnet (1M context)"},
    {"id": "haiku", "name": "Haiku (CLI alias)"},
    {"id": "fable", "name": "Fable (CLI alias)"},
]
CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"]
CODEX_MODELS_CACHE = os.path.expanduser("~/.codex/models_cache.json")
# fallback if the cache is missing; codex rejects an unknown slug outright
CODEX_FALLBACK = [{"id": "", "name": "Session default"}]
CODEX_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"]


def codex_models():
    """Read the models codex itself advertises, with each one's effort levels."""
    out = [{"id": "", "name": "Session default"}]
    try:
        cache = json.load(open(CODEX_MODELS_CACHE))
    except Exception:
        return CODEX_FALLBACK
    for m in cache.get("models") or []:
        if m.get("visibility") == "hide" or not m.get("slug"):
            continue
        out.append({
            "id": m["slug"],
            "name": m.get("display_name") or m["slug"],
            "efforts": [e.get("effort") for e in
                        (m.get("supported_reasoning_levels") or []) if e.get("effort")],
            "default_effort": m.get("default_reasoning_level") or "",
        })
    return out


def compose_options():
    return {
        "claude": {"models": claude_models(), "efforts": CLAUDE_EFFORTS},
        "codex": {"models": codex_models(), "efforts": CODEX_EFFORTS},
    }


# Flagged chats live under the key the star used, so chats starred before 2026-12-03 stay flagged.
FLAGGED = "starred"


def default_flags():
    return {"archived": [], FLAGGED: []}


def sidebar_list(value):
    value = "flagged" if value == "starred" else value
    return value if value in sidebar.LISTS else "recent"


def config_exclusions(cfg):
    values = cfg.get("excluded_cwds", []) if isinstance(cfg, dict) else []
    return [value for value in values if isinstance(value, str) and value.strip()] if isinstance(values, list) else []


def build_state():
    """The /api/state payload without its revision.

    Takes no lock: every input is replaced atomically, and a file that changes
    during the build also changes the signature, so the next call rebuilds."""
    index = saved_index()
    returned = _DELETED.keys() & index.keys()
    if returned:
        index = {k: m for k, m in index.items() if k not in returned}
        if not _DELETING.locked():
            threading.Thread(target=_delete_again, args=(returned,), daemon=True).start()
    enrich = json_cache.current(FILES["enrich"], {})
    flags = jload("flags", default_flags())
    titles = flags.get("titles") or {}
    archived = set(flags.get("archived", []))
    flagged = set(flags.get(FLAGGED, []))
    cfg = jload("config", {})
    cfg = cfg if isinstance(cfg, dict) else {}
    excluded = config_exclusions(cfg)
    visible_agent_sessions = set(jload("visible_agent_sessions", []))
    cfg = dict(cfg, excluded_cwds=excluded, sidebar_list=sidebar_list(cfg.get("sidebar_list")))
    cfg.pop("sidebar_chat_keys", None)  # Ignore the superseded explicit-only preference.
    chats = []
    dirs = {}
    for k, m in index.items():
        cwd = m.get("cwd") or "?"
        dirs[cwd] = dirs.get(cwd, 0) + 1
        explicit = k in visible_agent_sessions
        if not explicit and any(cwd == e or cwd.startswith(e.rstrip("/") + "/")
                                                   for e in excluded):
            continue
        e = enrich.get(k) or {}
        automated = automation_kind(m)
        is_child = any(m.get(field) for field in ("is_child", "parent_key", "parent_agent_id", "parent_session_id"))
        sidebar_visible = not automated and (explicit or not is_child)
        model_latest = (m.get("resume") or {}).get("model") or m.get("model_main", "")
        chats.append({**{x: m[x] for x in
                         ("key", "source", "id", "file", "cwd", "title_seed",
                          "ts_first", "ts_last", "n_user", "n_asst", "n_files",
                          "first_prompt")},
                      # clients fall back to "file", so the list is sent only when it says more
                      **({"files_all": m["files_all"]} if m.get("files_all", [m["file"]]) != [m["file"]] else {}),
                      # v2 fields written by the indexer (see docs/V2-CONTRACTS.md)
                      "node": m.get("node", "mac"),
                      "model_main": m.get("model_main", ""),
                      "model_latest": model_latest,
                      "sidebar_model_label": sidebar.model_label(m.get("source"), model_latest),
                      "models": m.get("models", {}),
                      **{field: m[field] for field in ('account_id', 'execution_host', 'host_id', 'conversation_key', 'source_key', 'last_run_id', 'parent_key', 'root_key', 'parent_agent_id', 'parent_session_id', 'agent_id', 'agent_label', 'agent_path', 'is_child') if field in m},
                      "title": conversation_title(k, m, index, enrich, titles),
                      "description": e.get("description", ""),
                      "keywords": e.get("keywords", []),
                      "topic_hint": e.get("topic_hint", ""),
                      "is_ops": e.get("is_ops", False),
                      "sidebar_visible": sidebar_visible,
                      "automation": bool(automated),
                      "automation_kind": automated,
                      "enriched": "title" in e,
                      "status": m.get("status", "complete"),
                      "last_role": m.get("last_role", ""),
                      "last_assistant_ts": m.get("last_assistant_ts", ""),
                      # clients only compare it for equality
                      "transcript_revision": hashlib.blake2b(json.dumps(m.get("src_sig", [])).encode(), digest_size=8).hexdigest(),
                      "attention_required": bool(m.get("attention_required", False)),
                      "archived": k in archived or bool(automated),
                      "flagged": k in flagged})
    project_state = effective_projects(index, jload("projects", default_projects()))
    from session_lineage import effective_assignments
    project_state["assignments"] = effective_assignments(index, project_state["assignments"])
    from projects import display_state
    from task_management import CURATION, Management
    if CURATION.is_file() and os.path.realpath(DATA) == os.path.realpath(os.path.join(HERE, 'data')):
        # Keep the original folder assignments as provenance while exposing only
        # the workspace's active project identities to Library clients.
        managed = Management(Path(DATA)/'task-management.json').project({}, project_state)
        original = {row['id']: row for row in project_state['projects']}
        ids = {row['id'] for row in managed['managed_projects']}
        aliases = managed['project_aliases']
        stored = project_state['assignments']
        canonical = {key: aliases.get(pid, pid) for key, pid in stored.items() if aliases.get(pid, pid) in ids}
        project_state = {**project_state, 'projects': [{**original.get(row['id'], {}), **row, 'pinned': True}
                         for row in managed['managed_projects']], 'assignments': canonical}
    project_state = display_state(index, project_state, flags, cfg)
    sidebar.annotate(chats, DATA, project_state["assignments"], jload("views", {}))
    return {
        "chats": chats,
        "projects": project_state,
        "chat_flags": flags,
        "views": jload("views", {}),
        "config": {**cfg, "data_dir": DATA},
        "dirs": [{"cwd": c, "n": n,
                  "excluded": any(c == e or c.startswith(e.rstrip("/") + "/")
                                  for e in excluded)}
                 for c, n in sorted(dirs.items(), key=lambda x: -x[1])],
        # Pending means not attempted yet. Failed label attempts are
        # tracked separately so the UI never implies a worker is
        # still running after a timeout.
        "enrich_pending": sum(1 for k in index if k not in enrich),
        "enrich_failed": sum(1 for k in index
                             if "error" in (enrich.get(k) or {})),
        "compose_options": compose_options(),
        # what THIS process can execute, which is what matters for
        # resuming a chat and for a Rescan it launches
        "cli_paths": {n: clis.cli(n) for n in ("claude", "codex")},
    }


def _state_signature():
    from task_management import CURATION
    workspace_inputs = [CURATION, Path(DATA)/'task-management.json', Path(HERE).parent/'orchestrator-dashboard/goals/registry/projects.tsv']
    sig = []
    for path in [FILES[n] for n in ("index", "enrich", "projects", "flags", "views", "seen", "live", "config", "visible_agent_sessions")] + [CODEX_MODELS_CACHE, *workspace_inputs]:
        try:
            st = os.stat(path)
            sig.append((path, st.st_mtime_ns, st.st_size, st.st_ino))
        except OSError:
            sig.append((path, None))
    # The Claude list, not its files: .claude.json changes on every session.
    sig.append(tuple(m["id"] for m in claude_models()))
    return tuple(sig)


def _only_background_changes(old, new):
    """True when just the files that indexing rewrites every few seconds differ, not one she edits."""
    background = {FILES[name] for name in ("index", "enrich", "live")}
    return [row for row in old if row[0] not in background] == [row for row in new if row[0] not in background]


def _serialized_json(payload):
    body = json.dumps(payload, ensure_ascii=False).encode()
    return {"etag": hashlib.sha256(body).hexdigest()[:24], "body": body}


def _chat_signature(path):
    st = os.stat(path)
    if not stat.S_ISREG(st.st_mode):
        raise FileNotFoundError(path)
    return (st.st_mtime_ns, st.st_size, st.st_ino)


def chat_body(key):
    """Reuse serialized chat bytes; title reads never take the mutation LOCK."""
    path = os.path.join(CHATS, os.path.basename(key) + ".json")
    signature = _chat_signature(path)
    flags = json_cache.latest(FILES["flags"], default_flags())
    titles = (flags.get("titles") or {}) if isinstance(flags, dict) else {}
    labels = json_cache.latest(FILES["enrich"], {}) or {}
    index = json_cache.latest(FILES["index"], {}) or {}
    meta = index.get(key) or {}
    indexed_title = conversation_title(key, meta, index, labels, titles)
    flagged = key in (flags.get(FLAGGED) or [] if isinstance(flags, dict) else [])
    version = (signature, indexed_title, flagged)
    with _CHAT_LOCK:
        cached = _CHAT_CACHE.get(path)
        if cached and cached["version"] == version:
            _CHAT_CACHE.move_to_end(path)
            return cached
        with open(path) as handle:
            chat = json.load(handle)
        first = next((t.get("text") for t in chat.get("turns", []) if t.get("role") == "user"), "")
        chat["title"] = conversation_title(key, {**meta, **chat, "first_prompt": first[:300]}, index, labels, titles)
        chat["flagged"] = flagged
        response = {**_serialized_json(chat), "version": version}
        _CHAT_CACHE[path] = response
        _CHAT_CACHE.move_to_end(path)
        # Bound both transcript count and raw byte storage. Lazy gzip adds at
        # most roughly another copy without retaining the parsed transcripts.
        while len(_CHAT_CACHE) > 64 or sum(len(row["body"]) for row in _CHAT_CACHE.values()) > 32 * 1024 * 1024:
            _CHAT_CACHE.popitem(last=False)
        return response


def _json_object(encoded):
    return b"{" + b", ".join(json.dumps(key).encode() + b": " + value for key, value in encoded.items()) + b"}"


def _state_snapshot(payload):
    """Encode each changed chat row once; the full body, the row digests, the deltas and the next build reuse those bytes."""
    known, chats = _STATE.get("chats", {}), {row["key"]: row for row in payload.get("chats", [])}
    same = {key for key, row in chats.items() if known.get(key) == row}
    rows = {key: _STATE["rows"][key] if key in same else json.dumps(row, ensure_ascii=False).encode() for key, row in chats.items()}
    sections = {key: json.dumps(value, ensure_ascii=False).encode() for key, value in payload.items() if key != "chats"}
    rest = _json_object(sections)
    body = b"".join((b'{"chats": [', b", ".join(rows.values()), b"]", b", " if sections else b"", rest[1:]))
    etag = hashlib.sha256(body).hexdigest()[:24]
    digests = {"rows": {key: _STATE["digests"]["rows"][key] if key in same else hashlib.sha256(row).digest() for key, row in rows.items()},
               "sections": {key: hashlib.sha256(value).digest() for key, value in sections.items()}}
    _STATE_HISTORY[etag] = digests
    _STATE_HISTORY.move_to_end(etag)
    while len(_STATE_HISTORY) > 5:
        _STATE_HISTORY.popitem(last=False)
    # "revision" stays the last key, as before
    return {"etag": etag, "body": body[:-1] + b', "revision": "' + etag.encode() + b'"}', "chats": chats, "rows": rows, "sections": sections, "digests": digests}


def _state_response(state, since, changed_sections=False):
    previous = _STATE_HISTORY.get(since) if since else None
    if previous is None:
        return state  # Legacy/full shape, also the recovery path for old tokens.
    responses = state.setdefault("deltas", {})
    if (since, changed_sections) not in responses:
        current = state["digests"]
        head = {"delta": True, "since": since, "revision": state["etag"], "removed": sorted(set(previous["rows"]) - set(current["rows"]))}
        sections = state["sections"]
        if changed_sections:  # the project list alone is over 1 MB and rarely changes with a chat
            head["same"] = [key for key in sections if previous["sections"].get(key) == current["sections"][key]]
            sections = {key: value for key, value in sections.items() if key not in head["same"]}
        changed = b", ".join(row for key, row in state["rows"].items() if previous["rows"].get(key) != current["rows"][key])
        body = b"".join((json.dumps(head, ensure_ascii=False).encode()[:-1], b', "state": ', _json_object(sections), b', "changed": [', changed, b"]}"))
        responses[since, changed_sections] = {"etag": hashlib.sha256(body).hexdigest()[:24], "body": body}
    return responses[since, changed_sections]


def state_body(since=None, changed_sections=False, fresh=False):
    """Serialized /api/state, rebuilt only when one of its input files changed.

    The revision is a hash of the content, so a rewrite that changes nothing a
    client sees (same projects, same index) does not make clients refetch."""
    global _STATE
    arrived = time.monotonic()
    current = _STATE
    if not fresh and current and not _STATE_ERROR and current["started"] > max(_DELETED.values(), default=0) and _only_background_changes(current["sig"], _state_signature()):
        data_revision()  # starts one rebuild; the client sees the new revision when it is ready
        return _state_response(current, since, changed_sections)
    with STATE_LOCK:
        started, sig = time.monotonic(), _state_signature()
        # A build that started after this caller arrived already holds everything the caller
        # wrote, so a queue of callers shares it even when the index has changed again since.
        if _STATE.get("started", 0) < arrived and _STATE.get("sig") != sig:
            if _STATE_ERROR and time.time() - _STATE_ERROR["at"] < STATE_RETRY_S:
                raise RuntimeError(_STATE_ERROR["message"])  # still failing; do not rebuild yet
            try:
                if not _STATE:
                    _STATE_HISTORY.clear()
                snapshot = {"sig": sig, "started": started, **_state_snapshot(build_state())}
            except Exception as exc:
                message = f"{type(exc).__name__}: {exc}"[:300]
                if _STATE_ERROR.get("message") != message:  # log once per distinct error
                    print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} /api/state build failed: {message}", flush=True)
                _STATE_ERROR.update(message=message, at=time.time())
                raise
            _STATE_ERROR.clear()
            _STATE = snapshot  # Publish only after every derived field is ready.
        return _state_response(_STATE, since, changed_sections)


def gzipped_state(state):
    # Each response object owns its compressed representation, including chat
    # and delta responses. A concurrent new state cannot change these bytes.
    with _RESPONSE_LOCK:
        if "gzip" not in state:
            state["gzip"] = gzip.compress(state["body"], 1, mtime=0)
        return state["gzip"]


def data_revision():
    """A cheap token for the browser to learn that library data changed.

    Never waits for a rebuild: a stale cache starts one in the background and
    the next poll sees the new revision once it is ready."""
    state = _STATE
    retry = time.time() - _STATE_ERROR.get("at", 0) >= STATE_RETRY_S
    if not state:
        if retry:
            try:
                return state_body()["etag"]
            except Exception:
                pass
        return ""
    if retry and state["sig"] != _state_signature() and STATE_LOCK.acquire(blocking=False):
        STATE_LOCK.release()
        threading.Thread(target=_rebuild_quietly, daemon=True).start()
    return state["etag"]


def _rebuild_quietly():
    try:
        state_body(fresh=True)
    except Exception:
        pass  # recorded in _STATE_ERROR and logged by state_body


def revision_payload():
    revision = data_revision()
    error = _STATE_ERROR.get("message")
    # Looking up the already imported module must never initialize a broker.
    broker = getattr(sys.modules.get("broker"), "_BROKER", None)
    runs = getattr(getattr(broker, "store", None), "revision", "")
    payload = {"revision": revision, "runs": runs,
               "notice_center": notices.summary(os.path.join(DATA, "notices.json"))}
    if error:
        payload["error"] = error
    return payload


# ---------------------------------------------------------------- actions
def history_refresh_status(job_id):
    with SCAN_LOCK:
        job = _HISTORY_REFRESH_JOBS.get(job_id)
        return dict(job) if job else None


def start_history_refresh(rescan=False):
    """Coalesce concurrent manual requests, promoting a Rescan when requested."""
    with SCAN_LOCK:
        current = next(reversed(_HISTORY_REFRESH_JOBS.values()), None)
        if current and current["running"]:
            current["rescan"] |= rescan
            return {"ok": True, "started": False, "refresh": dict(current)}
        job_id = str(time.monotonic_ns())
        job = {"id": job_id, "running": True, "phase": "local", "rescan": rescan,
               "local_ready": False, "remote_indexed": False, "errors": []}
        _HISTORY_REFRESH_JOBS[job_id] = job
        if len(_HISTORY_REFRESH_JOBS) > 8:
            _HISTORY_REFRESH_JOBS.popitem(last=False)
        result = {"ok": True, "started": True, "refresh": dict(job)}
    threading.Thread(target=do_rescan, args=(job_id,), daemon=True).start()
    return result


def _history_pipeline(reason, mode):
    try:
        subprocess.run([sys.executable, os.path.join(HERE, "pipeline.py"), "--reason", reason,
                        mode, "--wait", "--quiet", "--keep-missing"],
                       cwd=HERE, capture_output=True, timeout=7200, check=True)
        return ""
    except (OSError, subprocess.SubprocessError) as exc:
        print(f"History refresh: {reason}: {exc}", file=sys.stderr)
        return f"{reason} failed. See the refresh log for details."


def do_rescan(job_id):
    job = _HISTORY_REFRESH_JOBS[job_id]
    try:
        local_error = _history_pipeline("manual-local-history", "--parse-only")
        with SCAN_LOCK:
            job.update(phase="remote", local_ready=not local_error,
                       errors=[local_error] if local_error else [])
        remote, remote_errors = {}, []
        try:
            import remote_sync
            remote = remote_sync.sync(run_pipeline=False, wait=True)
            for source in remote.get("sources", []):
                if source.get("last_error"):
                    name = source.get("name") or "Cluster"
                    print(f"History refresh: {name}: {source['last_error']}", file=sys.stderr)
                    remote_errors.append(f"{name}: {source['last_error']}")
        except Exception as exc:
            print(f"History refresh: remote sync failed: {exc}", file=sys.stderr)
            remote_errors.append("Cluster history could not be fetched. See the refresh log for details.")

        remote_changed = remote.get("changed", 0) > 0
        needs_index = remote_changed and remote.get("pipeline") is not True
        full_completed = False
        with SCAN_LOCK:
            job.update(errors=job["errors"] + remote_errors,
                       remote_indexed=remote_changed and not needs_index)
        while True:
            with SCAN_LOCK:
                full_needed = job["rescan"] and not full_completed
                if not full_needed and not needs_index:
                    job.update(phase="done", running=False)
                    return
                job["phase"] = "importing"
            error = (_history_pipeline("rescan", "--uncapped") if full_needed
                     else _history_pipeline("manual-cluster-history", "--parse-only"))
            with SCAN_LOCK:
                if error:
                    job["errors"] = job["errors"] + [error]
                elif remote_changed:
                    job["remote_indexed"] = True
            needs_index = False
            full_completed |= full_needed
    except Exception as exc:
        print(f"History refresh failed: {exc}", file=sys.stderr)
        with SCAN_LOCK:
            job.update(phase="done", running=False,
                       errors=job["errors"] + ["History refresh failed. See the refresh log for details."])


SYNC_EVERY_S = 300
SYNC_LOCK = threading.Lock()
_last_sync = [0.0]


def light_sync(reason):
    """Index changed transcripts without model calls when a client or the server starts.

    Non-blocking and rate-limited. pipeline.py holds the refresh lock; if a refresh is
    already running it leaves a pending marker and that run makes one more pass. Clients
    see the result through /api/revision."""
    with SYNC_LOCK:
        if time.time() - _last_sync[0] < SYNC_EVERY_S:
            return False
        _last_sync[0] = time.time()
    threading.Thread(target=subprocess.run, daemon=True, args=(
        [sys.executable, os.path.join(HERE, "pipeline.py"), "--reason", reason, "--parse-only", "--quiet"],),
        kwargs={"cwd": HERE, "capture_output": True, "timeout": 1800}).start()
    return True


def resume_chat(meta, message, model="", effort=""):
    """Send one message into an existing session via the CLI; returns reply text.
    claude -p --resume appends to the same session file (verified, no fork);
    new_session_id is reported anyway in case a future CLI version forks.

    model/effort are the composer's per-message overrides. Both are checked
    against the lists the composer was built from, so an unknown value is
    dropped rather than handed to the CLI."""
    if str(meta.get("node") or "mac") != "mac":
        return {"ok": False, "error": "This session belongs to another host. Use the host-aware agent workspace."}
    cwd = meta.get("cwd") or os.path.expanduser("~")
    if not os.path.isdir(cwd):
        return {"ok": False, "error": "The original workspace is unavailable; select a valid workspace explicitly."}
    opts = compose_options()[meta["source"]]
    if model and model not in {m["id"] for m in opts["models"] if m["id"]}:
        model = ""
    if effort and effort not in opts["efforts"]:
        effort = ""
    if meta["source"] == "claude":
        cmd = [clis.cli("claude"), "-p", "--resume", meta["id"],
               "--output-format", "json"]
        if model:
            cmd += ["--model", model]
        if effort:
            cmd += ["--effort", effort]
        cmd.append(message)
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=600,
                           cwd=cwd, env=clis.env())
        try:
            d = json.loads(r.stdout)
            return {"ok": True, "reply": d.get("result", ""),
                    "new_session_id": d.get("session_id", "")}
        except Exception:
            if r.returncode == 0 and r.stdout.strip():
                return {"ok": True, "reply": r.stdout.strip(), "new_session_id": ""}
            return {"ok": False, "error": (r.stderr or r.stdout or "no output")[-800:]}
    else:
        import tempfile
        with tempfile.NamedTemporaryFile("r", suffix=".txt", delete=False) as tf:
            out_file = tf.name
        try:
            cmd = [clis.cli("codex"), "exec", "resume", meta["id"], message,
                   "--skip-git-repo-check", "-o", out_file]
            if model:
                cmd += ["-m", model]
            if effort:
                # codex has no effort flag; it is a config override
                cmd += ["-c", f'model_reasoning_effort="{effort}"']
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=600,
                               cwd=cwd, env=clis.env())
            reply = ""
            if os.path.exists(out_file):
                reply = open(out_file, errors="ignore").read().strip()
            if r.returncode == 0 and reply:
                return {"ok": True, "reply": reply, "new_session_id": ""}
            return {"ok": False, "error": (r.stderr or r.stdout or "codex failed")[-800:]}
        finally:
            if os.path.exists(out_file):
                os.unlink(out_file)


def delete_chat(key):
    """Permanently remove a chat: every source transcript copy + cleaned copy + records."""
    with LOCK:
        index = dict(saved_index())
        meta = index.get(key)
        if not meta:
            return {"ok": False, "error": "unknown chat"}
        removed = []
        for p in meta.get("files_all") or [meta["file"]]:
            if os.path.exists(p):
                os.remove(p)
                removed.append(p)
        cpath = os.path.join(CHATS, key + ".json")
        if os.path.exists(cpath):
            os.remove(cpath)
        index.pop(key, None)
        _DELETED[key] = time.monotonic()  # also when a later step here fails: the transcripts are gone
        live_refresh.save_index(FILES["index"], index)
        for name in ("enrich", "views"):
            d = jload(name, {})
            if key in d:
                d.pop(key)
                jsave(name, d)
        with projects_store.locked(DATA):
            proj = jload("projects", default_projects())
            if key in proj["assignments"]:
                proj["assignments"].pop(key)
                projects_store.save(DATA, proj)
        flags = jload("flags", default_flags())
        changed = False
        for name in ("archived", FLAGGED):
            if key in flags.get(name, []):
                flags[name] = [item for item in flags[name] if item != key]
                changed = True
        if (flags.get("titles") or {}).pop(key, None) is not None:
            changed = True
        if changed:
            jsave("flags", flags)
        _DELETED[key] = time.monotonic()
        return {"ok": True, "removed": removed}


def _delete_again(keys):
    """Drop chats an index writer put back because it had read the index before the delete."""
    with _DELETING, open(os.path.join(DATA, "archive-write.lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)  # that writer has finished, and the next one starts from this copy
        with LOCK:
            index = saved_index()
            if keys & index.keys():
                live_refresh.save_index(FILES["index"], {k: m for k, m in index.items() if k not in keys})
    for key in keys:
        Path(CHATS, key + ".json").unlink(missing_ok=True)


def open_in_editor(path):
    if not os.path.exists(path):
        return {"ok": False, "error": "file no longer exists"}
    commands = []
    if shutil.which("code"):
        commands.append(["code", "-g", path])
    if sys.platform == "darwin" and shutil.which("open"):
        commands.append(["open", path])
    if sys.platform != "darwin" and shutil.which("xdg-open"):
        commands.append(["xdg-open", path])
    for cmd in commands:
        try:
            subprocess.run(cmd, capture_output=True, timeout=15, check=True)
            return {"ok": True}
        except Exception:
            continue
    return {"ok": False, "error": "no opener worked"}


# ---------------------------------------------------------------- HTTP
def calendar_day(date):
    """Read one day from the personal dashboard's merged calendar feed."""
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date or ""):
        raise ValueError("Enter a calendar date as YYYY-MM-DD.")
    from datetime import datetime, date as calendar_date, time, timedelta, timezone
    selected = datetime.strptime(date, "%Y-%m-%d").date()

    # The feed compares date prefixes in each event's source timezone. Read a
    # one-day buffer, then project the events that overlap this Mac-local day.
    # This retains meetings crossing midnight without showing adjacent-day
    # events; all-day end dates are exclusive, as in the calendar providers.
    local_start = datetime.combine(selected, time.min).astimezone().astimezone(timezone.utc)
    local_end = datetime.combine(selected + timedelta(days=1), time.min).astimezone().astimezone(timezone.utc)

    def overlaps_day(event):
        start = str(event.get("start") or "")
        end = str(event.get("end") or "")
        if event.get("all_day"):
            try:
                start_date = calendar_date.fromisoformat(start[:10])
                end_date = calendar_date.fromisoformat(end[:10])
                return start_date <= selected < end_date
            except ValueError:
                return False
        try:
            start_at = datetime.fromisoformat(start)
            end_at = datetime.fromisoformat(end)
            if start_at.tzinfo is None:
                start_at = start_at.astimezone()
            if end_at.tzinfo is None:
                end_at = end_at.astimezone()
            return start_at.astimezone(timezone.utc) < local_end and end_at.astimezone(timezone.utc) > local_start
        except ValueError:
            return False

    def fetch(path):
        request = urllib.request.Request(
            "http://127.0.0.1:8786" + path,
            headers={"Accept": "application/json", "Cache-Control": "no-cache"})
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=4) as response:
            raw = response.read(4 * 1024 * 1024 + 1)
        if len(raw) > 4 * 1024 * 1024:
            raise ValueError("Calendar response is too large.")
        return json.loads(raw)

    query = urllib.parse.urlencode({"from": (selected - timedelta(days=1)).isoformat(),
                                    "to": (selected + timedelta(days=1)).isoformat()})
    feed, calendars, status = (fetch("/api/events?" + query),
                               fetch("/api/calendars"),
                               fetch("/api/status"))
    calendar_by_source = {}
    for row in calendars if isinstance(calendars, list) else []:
        calendar_by_source.setdefault(row.get("source_id"), row)
    events = []
    for event in feed.get("events", []):
        if not overlaps_day(event):
            continue
        source_id = str(event.get("source_id") or "")
        source = calendar_by_source.get(source_id, {})
        copies = []
        for copy in event.get("also_on", []):
            copy_source = calendar_by_source.get(copy.get("source_id"), {})
            copies.append({"source_id": str(copy.get("source_id") or ""),
                           "calendar_name": str(copy.get("calendar_name") or copy_source.get("calendar_name") or "")[:120]})
        events.append({
            "uid": str(event.get("uid") or ""),
            "title": str(event.get("title") or "Untitled event")[:300],
            "start": str(event.get("start") or ""),
            "end": str(event.get("end") or ""),
            "all_day": bool(event.get("all_day")),
            "source_id": source_id,
            "source_label": str(source.get("source_label") or source_id)[:80],
            "calendar_name": str(event.get("calendar_name") or "")[:120],
            "location": str(event.get("location") or "")[:300],
            "join_url": (str(event.get("join_url") or "")[:1000]
                         if str(event.get("join_url") or "").startswith("https://") else ""),
            "also_on": copies,
        })
    sources = []
    for source_id, state in (status.get("sources") or {}).items():
        source = calendar_by_source.get(source_id, {})
        sources.append({"id": str(source_id),
                        "label": str(source.get("source_label") or source_id)[:80],
                        "color": str(source.get("color") or "")[:20],
                        "ok": bool(state.get("ok")),
                        "fetched_at": state.get("fetched_at"),
                        "error": "Calendar source unavailable" if state.get("error") else None})
    window = feed.get("window") or {}
    partial = bool(window) and (
        str(window.get("from") or "9999")[:10] > date or
        str(window.get("to") or "0000")[:10] < date)
    return {"events": events, "sources": sources,
            "generated_at": feed.get("generated_at"),
            "partial": partial,
            "window": feed.get("window"),
            "errors": [{"source_id": str(item.get("source_id") or ""),
                        "error": "Calendar source unavailable"}
                       for item in feed.get("errors", [])]}


class Server(ThreadingHTTPServer):
    request_queue_size = 128  # the default of 5 refuses connections during a short stall


# Reads that may wait at once. Each waiting read holds a thread and a socket, and clients
# retry after 20 s, so without a limit one slow lock fills the server. Event streams stay
# open by design, /api/revision never waits, and writes are never refused.
MAX_WAITING_READS = 48
UNLIMITED_READS = {"/api/run/events", "/api/revision"}
_READ_SLOTS = threading.BoundedSemaphore(MAX_WAITING_READS)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _trusted_request(self):
        """Only this loopback origin may drive the user's local agent client."""
        host = self.headers.get("Host", "")
        try:
            target = urllib.parse.urlsplit("http://" + host)
            valid = (target.hostname in ("localhost", "127.0.0.1") and
                     (target.port or 80) == self.server.server_port and
                     not target.username and not target.password and
                     not target.path and not target.query and not target.fragment)
            if hasattr(self.headers, "get_all") and len(self.headers.get_all("Host", [])) != 1:
                valid = False
            origin = self.headers.get("Origin")
            if origin is not None:
                source = urllib.parse.urlsplit(origin)
                valid = valid and (source.scheme == "http" and source.hostname == target.hostname and
                                   (source.port or 80) == self.server.server_port and
                                   not source.username and not source.password and
                                   not source.path and not source.query and not source.fragment)
            valid = valid and self.headers.get("Sec-Fetch-Site", "").lower() != "cross-site"
        except (ValueError, AttributeError):
            valid = False
        if not valid:
            self._json({"ok": False, "error": "request origin is not allowed"}, 403)
        return valid

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_state(self, state):
        etag = '"%s"' % state["etag"]
        sent = [t.strip().removeprefix("W/") for t in self.headers.get("If-None-Match", "").split(",")]
        if etag in sent or "*" in sent:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            return
        accepted = {}
        for item in self.headers.get("Accept-Encoding", "").lower().split(","):
            parts = [part.strip() for part in item.split(";")]
            quality = 1.0
            for option in parts[1:]:
                if option.startswith("q="):
                    try:
                        quality = float(option[2:])
                    except ValueError:
                        quality = 0.0
            accepted[parts[0]] = quality
        body = gzipped_state(state) if accepted.get("gzip", accepted.get("*", 0)) > 0 else state["body"]
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Vary", "Accept-Encoding")
        if body is not state["body"]:
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _static(self, rel):
        path = os.path.realpath(os.path.join(WEB, rel.lstrip("/")))
        if os.path.commonpath([os.path.realpath(WEB), path]) != os.path.realpath(WEB) or not os.path.isfile(path):
            self.send_error(404)
            return
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        with open(path, "rb") as handle:
            body = handle.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        # Local files change on every edit; a heuristic browser cache served
        # stale app.js/usage.js for hours after a restart.
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self._trusted_request():
            return
        if urllib.parse.urlparse(self.path).path in UNLIMITED_READS:
            return self._get()
        if not _READ_SLOTS.acquire(blocking=False):
            thread_report.report(f"{MAX_WAITING_READS} reads waiting")
            return self._json({"ok": False, "code": "server_busy", "error": "The Library server is busy. Try again in a few seconds."}, 503)
        try:
            return self._get()
        finally:
            _READ_SLOTS.release()

    def _get(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        if u.path == "/" or u.path == "/index.html":
            return self._static("index.html")
        if u.path in ("/workbench", "/workbench/"):
            return self._static("workbench/index.html")
        if u.path.startswith("/static/"):
            return self._static(u.path[len("/static/"):])
        if u.path == "/api/state":
            try:
                state = state_body((q.get("since") or [None])[0], q.get("sections") == ["changed"])
            except Exception:
                return self._json({"ok": False, "error": "Library state could not be built: " + _STATE_ERROR.get("message", "unknown error")}, 500)
            return self._send_state(state)
        if u.path == "/api/calendar":
            date = (q.get("date") or [""])[0]
            try:
                return self._json(calendar_day(date))
            except ValueError as error:
                return self._json({"error": str(error)}, 400)
            except (OSError, TimeoutError, json.JSONDecodeError):
                return self._json({"error": "Calendar information is temporarily unavailable."}, 503)
        if u.path == "/api/revision":
            return self._json(revision_payload())
        if u.path == "/api/history_refresh":
            job = history_refresh_status((q.get("id") or [""])[0])
            return self._json({"ok": True, "refresh": job}) if job else self._json(
                {"ok": False, "error": "This history refresh is no longer available."}, 404)
        if u.path == "/api/chat":
            key = (q.get("key") or [""])[0]
            try:
                return self._send_state(chat_body(key))
            except FileNotFoundError:
                return self._json({"error": "not found"}, 404)
            except (OSError, ValueError):
                return self._json({"error": "Chat could not be read"}, 500)
        if self._plugin("GET", u.path, {k: v[0] for k, v in q.items()}, None):
            return
        self.send_error(404)

    def do_HEAD(self):
        if not self._trusted_request():
            return
        parsed = urllib.parse.urlparse(self.path)
        query = {key: values[0] for key, values in urllib.parse.parse_qs(parsed.query).items()}
        if self._plugin("HEAD", parsed.path, query, None):
            return
        self.send_error(404)

    def _plugin(self, method, path, query, body):
        """Dispatch to a route registered by a plugin module (live, accounts,
        stream, usage_history). A handler returns a JSON-able object, an
        (object, status) pair, or None when it wrote the response itself
        (SSE streams do that)."""
        fn = PLUGIN_ROUTES.get((method, path))
        if not fn:
            return False
        try:
            res = fn(self, query, body)
        except Exception as e:  # a plugin bug must not take the server down
            self._json({"ok": False, "error": f"{type(e).__name__}: {e}"}, 500)
            return True
        if res is None:
            return True
        if isinstance(res, tuple):
            self._json(res[0], res[1])
        else:
            self._json(res)
        return True

    def do_POST(self):
        if not self._trusted_request():
            return
        if self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower() != "application/json":
            return self._json({"ok": False, "error": "Content-Type must be application/json"}, 415)
        length = self.headers.get("Content-Length", "")
        if self.headers.get("Transfer-Encoding") or not re.fullmatch(r"[0-9]+", length):
            return self._json({"ok": False, "error": "invalid Content-Length"}, 400)
        if hasattr(self.headers, "get_all") and len(self.headers.get_all("Content-Length", [])) != 1:
            return self._json({"ok": False, "error": "invalid Content-Length"}, 400)
        if len(length) > 20:
            return self._json({"ok": False, "error": "request exceeds 30 MB"}, 413)
        ln = int(length)
        if ln > 30 * 1024 * 1024:
            return self._json({"ok": False, "error": "request exceeds 30 MB"}, 413)
        try:
            body = json.loads(self.rfile.read(ln) or b"{}")
        except Exception:
            return self._json({"ok": False, "error": "bad json"}, 400)
        if not isinstance(body, dict):
            return self._json({"ok": False, "error": "JSON body must be an object"}, 400)
        try:
            return self._post(body)
        except (KeyError, TypeError, ValueError) as exc:
            return self._json({"ok": False, "error": "invalid request: " + str(exc)}, 400)

    def _post(self, body):
        p = self.path

        if p in ("/api/send", "/api/stream"):
            return self._json({"ok": False, "error": "This execution route has retired. Use /api/runs for managed agent execution."}, 410)

        if p == "/api/view":
            if not isinstance(body.get("key"), str) or not body["key"]:
                raise ValueError("key is required")
            with LOCK:
                views = jload("views", {})
                v = views.setdefault(body["key"], {"views": 0, "last": ""})
                v["views"] += 1
                v["last"] = body.get("ts", "")
                jsave("views", views)
            return self._json({"ok": True})

        if p == "/api/projects":
            act = body.get("action")
            if act not in ("create", "rename", "delete", "reorder"):
                raise ValueError("unknown project action")
            if act in ("create", "rename") and (not isinstance(body.get("name"), str) or not body["name"].strip()):
                raise ValueError("project name is required")
            if act in ("rename", "delete") and (not isinstance(body.get("id"), str) or not body["id"]):
                raise ValueError("project id is required")
            if act == "reorder" and (not isinstance(body.get("order"), list) or not all(isinstance(v, str) for v in body["order"])):
                raise ValueError("project order must be a list of ids")
            with LOCK, projects_store.locked(DATA):
                proj = jload("projects", default_projects())
                act = body.get("action")
                if act == "create":
                    keys = body.get("keys", [])
                    if not isinstance(keys, list) or any(not isinstance(key, str) or not key for key in keys) or len(set(keys)) != len(keys):
                        raise ValueError("keys must be a list of unique conversation IDs")
                    index = saved_index()
                    if any(key not in index for key in keys):
                        raise ValueError("conversation not found")
                    pid = re.sub(r"[^a-z0-9]+", "-", body["name"].lower()).strip("-") or "p"
                    base, i = pid, 2
                    while any(x["id"] == pid for x in proj["projects"]):
                        pid = f"{base}-{i}"; i += 1
                    proj["projects"].append({"id": pid, "name": body["name"].strip(), "user_curated": True,
                                             "pinned_bottom": bool(body.get("pinned_bottom"))})
                    from workspace_groups import mark_manual
                    mark_manual(proj, keys)
                    for key in keys:
                        proj.setdefault("assignments", {})[key] = pid
                elif act == "rename":
                    from workspace_groups import preserve_project
                    preserve_project(proj, body["id"])
                    for x in proj["projects"]:
                        if x["id"] == body["id"]:
                            x["name"] = body["name"]
                elif act == "delete":
                    from workspace_groups import preserve_project
                    preserve_project(proj, body["id"])
                    proj["projects"] = [x for x in proj["projects"] if x["id"] != body["id"]]
                    # chats fall back to the ungrouped pool
                    proj["assignments"] = {k: v for k, v in proj["assignments"].items()
                                           if v != body["id"]}
                elif act == "reorder":
                    order = {pid: i for i, pid in enumerate(body["order"])}
                    proj["projects"].sort(key=lambda x: order.get(x["id"], 999))
                projects_store.save(DATA, proj)
            return self._json({"ok": True, **({"id": pid} if act == "create" else {}), "projects": effective_projects(saved_index(), jload("projects", default_projects()))})

        if p == "/api/assign":
            with LOCK, projects_store.locked(DATA):
                proj = jload("projects", default_projects())
                keys = body.get("keys") or [body.get("key")]
                keys = [key for key in keys if isinstance(key, str)]
                if body.get("project") and not any(x["id"] == body["project"] for x in proj["projects"]):
                    raise ValueError("unknown project")
                from workspace_groups import mark_manual
                mark_manual(proj, keys)
                for key in keys:
                    if body.get("project"):
                        proj["assignments"][key] = body["project"]
                    else:
                        proj["assignments"].pop(key, None)
                projects_store.save(DATA, proj)
            return self._json({"ok": True})

        if p == "/api/chat_state":
            action = body.get("action")
            if action == "rename":
                key, title = body.get("key"), body.get("title")
                if not isinstance(key, str) or not isinstance(title, str) or not title.strip() or len(title) > 200 or any(ord(c) < 32 for c in title):
                    return self._json({"ok": False, "error": "Enter a title between 1 and 200 characters"}, 400)
                with LOCK:
                    if key not in saved_index():
                        return self._json({"ok": False, "error": "Conversation not found"}, 404)
                    flags = jload("flags", default_flags())
                    flags["titles"] = dict(flags.get("titles") or {}, **{key: title.strip()})
                    jsave("flags", flags)
                return self._json({"ok": True, "title": title.strip()})
            if action == "reset_title":  # drop the manual rename; the generated title shows again
                key = body.get("key")
                with LOCK:
                    index = saved_index()
                    if not isinstance(key, str) or key not in index:
                        return self._json({"ok": False, "error": "Conversation not found"}, 404)
                    flags = jload("flags", default_flags())
                    titles = dict(flags.get("titles") or {})
                    if titles.pop(key, None) is not None:
                        jsave("flags", dict(flags, titles=titles))
                    m = index[key]
                    title = conversation_title(key, m, index, jload("enrich", {}), titles)
                return self._json({"ok": True, "title": title})
            action = {"star": "flag", "unstar": "unflag"}.get(action, action)  # Library Code builds before 2026-12-03
            if action not in ("archive", "unarchive", "flag", "unflag"):
                return self._json({"ok": False, "error": "unknown chat-state action"}, 400)
            keys = body.get("keys") or [body.get("key")]
            keys = {key for key in keys if isinstance(key, str)}
            with LOCK:
                flags = jload("flags", default_flags())
                archived = set(flags.get("archived", []))
                flagged = set(flags.get(FLAGGED, []))
                target = archived if "archive" in action else flagged
                if action.startswith("un"):
                    target.difference_update(keys)
                else:
                    target.update(keys)
                flags = {**flags, "archived": sorted(archived), FLAGGED: sorted(flagged)}
                jsave("flags", flags)
            return self._json({"ok": True, "chat_flags": flags})

        if p == "/api/delete_chat":
            if not isinstance(body.get("key"), str) or not body["key"]:
                raise ValueError("key is required")
            return self._json(delete_chat(body["key"]))

        if p == "/api/delete_chats":
            keys = body.get("keys") or []
            results = [delete_chat(key) for key in keys if isinstance(key, str)]
            return self._json({"ok": all(item.get("ok") for item in results),
                               "deleted": sum(1 for item in results if item.get("ok")),
                               "results": results})

        if p == "/api/config":
            if "agent_session_parents" in body:
                links = body["agent_session_parents"]
                index = saved_index()
                if not isinstance(links, dict) or any(
                    not isinstance(parent, str) or child == parent or child not in index or parent not in index
                    for child, parent in links.items()
                ):
                    raise ValueError("agent_session_parents must link distinct indexed chats")
            if "excluded_cwds" in body and (not isinstance(body["excluded_cwds"], list) or
                    any(not isinstance(value, str) or not value.strip() for value in body["excluded_cwds"])):
                raise ValueError("excluded_cwds must be a list of nonempty paths")
            with LOCK:
                cfg = jload("config", {})
                cfg = cfg if isinstance(cfg, dict) else {}
                if "excluded_cwds" in body:
                    cfg["excluded_cwds"] = body["excluded_cwds"]
                cfg.pop("sidebar_chat_keys", None)
                if "agent_session_parents" in body:
                    cfg["agent_session_parents"] = {**cfg.get("agent_session_parents", {}), **body["agent_session_parents"]}
                if body.get("freshness_window") in ("live", "1d", "3d", "7d"):
                    cfg["freshness_window"] = body["freshness_window"]
                for key in ("auto_approve_tools", "attention_sound"):  # Settings > Agents
                    if isinstance(body.get(key), bool):
                        cfg[key] = body[key]
                if body.get("sidebar_list") in sidebar.LISTS:  # the list under Projects: recent, flagged, archive, unclassified
                    cfg["sidebar_list"] = body["sidebar_list"]
                if body.get("agent_questions") in ("defer", "ask"):
                    cfg["agent_questions"] = body["agent_questions"]
                compact = body.get("auto_compact")
                if isinstance(compact, dict):
                    if not (isinstance(compact.get("enabled", True), bool) and
                            compact.get("threshold", 0.5) in (0.4, 0.5, 0.6, 0.7) and
                            compact.get("idle_minutes", 0) in (0, 15, 30, 60)):
                        raise ValueError("auto_compact needs enabled, threshold 0.4-0.7 and idle_minutes 0, 15, 30 or 60")
                    old = cfg.get("auto_compact") if isinstance(cfg.get("auto_compact"), dict) else {}
                    cfg["auto_compact"] = {**old, **{k: compact[k] for k in ("enabled", "threshold", "idle_minutes") if k in compact}}
                jsave("config", cfg)
            return self._json({"ok": True})

        if p == "/api/rescan":
            return self._json(start_history_refresh(rescan=True))

        if p == "/api/sync":
            if body.get("include_remote") is True:
                return self._json(start_history_refresh())
            return self._json({"ok": True, "started": light_sync("client-open")})

        if p == "/api/open":
            return self._json(open_in_editor(body.get("path", "")))

        if p == "/api/send":
            index = saved_index()
            meta = index.get(body.get("key", ""))
            if not meta:
                return self._json({"ok": False, "error": "unknown chat"}, 404)
            try:
                res = resume_chat(meta, body.get("message", ""),
                                  str(body.get("model") or ""),
                                  str(body.get("effort") or ""))
            except subprocess.TimeoutExpired:
                res = {"ok": False, "error": "CLI timed out (600s)"}
            if res.get("ok"):
                # persist the continued exchange into the cleaned copy so the UI
                # (and future sessions) see it even before a rescan
                with LOCK:
                    cpath = os.path.join(CHATS, body["key"] + ".json")
                    if os.path.isfile(cpath):
                        chat = json.load(open(cpath))
                        chat["turns"].append({"role": "user",
                                              "text": body.get("message", ""), "ts": ""})
                        chat["turns"].append({"role": "assistant",
                                              "text": res.get("reply", ""), "ts": ""})
                        if res.get("new_session_id"):
                            chat["resumed_as"] = res["new_session_id"]
                        json.dump(chat, open(cpath, "w"), ensure_ascii=False)
            return self._json(res)

        if self._plugin("POST", p, {}, body):
            return
        self.send_error(404)


# ---------------------------------------------------------------- plugins
# Each optional module exposes ROUTES {(method, path): handler} and
# BACKGROUND [(fn, interval_seconds)]. Missing or broken modules are skipped
# so the core library keeps serving. Contracts: docs/V2-CONTRACTS.md.
PLUGIN_MODULES = ("live", "accounts", "stream", "usage_history", "remote_sync", "projects", "hosts", "broker", "session_lineage", "commands", "file_service", "preview_server", "search_api", "open_destinations", "conversation_settings", "settings_insights", "session_reference", "host_models", "project_suggestions", "model_updates", "notifications", "sidebar", "task_ledger", "remote_task_observer", "ui_events")
PLUGIN_ROUTES = {}
PLUGIN_BACKGROUND = []


def load_plugins():
    import importlib
    for name in PLUGIN_MODULES:
        try:
            mod = importlib.import_module(name)
        except Exception as e:
            print(f"plugin {name}: not loaded ({type(e).__name__}: {e})")
            continue
        PLUGIN_ROUTES.update(getattr(mod, "ROUTES", {}))
        PLUGIN_BACKGROUND.extend(getattr(mod, "BACKGROUND", []))


def run_background():
    def loop(fn, every):
        while True:
            try:
                fn()
            except Exception as e:
                print(f"background {fn.__module__}.{fn.__name__}: {type(e).__name__}: {e}")
            time.sleep(every)
    for fn, every in PLUGIN_BACKGROUND:
        threading.Thread(target=loop, args=(fn, every), daemon=True).start()


def main():
    sys.setswitchinterval(0.0005)
    cfg = jload("config", {})
    cfg = cfg if isinstance(cfg, dict) else {}
    port = int(cfg.get("port", 8744))
    # A duplicate launch must fail before any plugin opens the execution store.
    with Server(("127.0.0.1", port), Handler) as srv:
        thread_report.install(os.path.join(DATA, "thread-stacks.log"))
        # launchd allows 256 open files; the server logged "Too many open files" on 2026-12-31
        hard = resource.getrlimit(resource.RLIMIT_NOFILE)[1]
        resource.setrlimit(resource.RLIMIT_NOFILE, (4096 if hard == resource.RLIM_INFINITY else min(4096, hard), hard))
        load_plugins()
        run_background()
        light_sync("server-start")
        print(f"chat dashboard: http://127.0.0.1:{port}")
        srv.serve_forever()


if __name__ == "__main__":
    main()
