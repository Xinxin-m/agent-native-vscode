"""Read structured task receipts and explicit session-to-research-thread links."""
import csv
from datetime import datetime, timezone
import hashlib
import json
import os
import re
import time
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LOG = ROOT / "data/workspace_tasks.jsonl"
REGISTRY = ROOT.parent / "orchestrator-dashboard/goals/registry"
STALE_AFTER = 300
NATIVE_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", re.I)


def _stamp(path):
    try:
        stat = path.stat()
        return stat.st_ino, stat.st_size, stat.st_mtime_ns
    except FileNotFoundError:
        return ()


@lru_cache(maxsize=4)
def _read(path, stamp):
    if not stamp:
        return ()
    rows = []
    with path.open(encoding="utf-8") as stream:
        if path.suffix == ".tsv":
            return tuple(csv.DictReader(stream, delimiter="\t"))
        for line in stream:
            try:
                record = json.loads(line)
            except ValueError:
                continue
            if isinstance(record, dict):
                rows.append(record)
    return tuple(rows)


def enriched_index(index, data_directory):
    import json_cache
    labels = json_cache.latest(data_directory / "enrich.json", {})
    return {key:{**row, "title":labels[key]["title"]} if isinstance(labels.get(key),dict) and labels[key].get("title") else row
            for key,row in index.items()}


def receipt_rows(records, index, host="mac", include_cancelled=False):
    latest = {}
    seen = set()
    for record in records:
        if record.get("schema") != 1 or record.get("provider") not in {"claude", "codex"}:
            continue
        session = record.get("session")
        if not isinstance(session, str) or not session:
            continue
        event_id = record.get("event_id")
        if not event_id or event_id in seen:
            continue
        seen.add(event_id)
        chat_key = record["provider"] + "-" + session
        meta = index.get(chat_key, {})
        for item in record.get("items") or ():
            if not isinstance(item, dict):
                continue
            key, title, state = item.get("key"), item.get("title"), item.get("status")
            if not key or not title or state not in {"todo", "doing", "blocked", "done", "cancelled"}:
                continue
            identity = hashlib.sha256(json.dumps([chat_key,key]).encode()).hexdigest()[:24]
            at = record.get("observed_at") or record.get("ts") or ""
            if identity in latest and latest[identity]["updated_at"] > at:
                continue
            explicit_title = meta.get("title") or meta.get("task_title")
            latest[identity] = dict(id="observed-"+identity, task_key=key, title=title, status=state,
                source="turn-review", evidence=item.get("evidence"), session_key=chat_key,
                thread_id=meta.get("root_key") or chat_key, thread_label=explicit_title or meta.get("title_seed"),
                session_title=explicit_title,
                host_id=host, provider=record["provider"], owner=meta.get("agent_label") or record["provider"],
                turn_id=record.get("turn_id"), run_id=None, updated_at=at, live=False, availability="recorded")
            for field in ("path", "task_id"):
                if isinstance(item.get(field), str) and item[field]:
                    latest[identity][field] = item[field]
            waiting = item.get("waiting_on")
            scheduled = item.get("scheduled_for")
            basis = item.get("schedule_evidence")
            if state not in {"done","cancelled"}:
                if isinstance(waiting,str) and waiting in {"user","external","agent"}:
                    latest[identity]["waiting_on"] = waiting
                if (isinstance(scheduled,str) and "T" in scheduled and _instant(scheduled) is not None
                        and isinstance(basis,str) and basis.strip()):
                    latest[identity]["scheduled_for"] = scheduled
                    latest[identity]["schedule_evidence"] = basis.strip()[:160]
    return [row for row in latest.values() if include_cancelled or row["status"] != "cancelled"]


def local_receipts():
    path = Path(os.environ.get("LIBRARY_WORKSPACE_TASK_LOG", LOG))
    return _read(path, _stamp(path))


def entries(index, runs):
    return receipt_rows(local_receipts(), index, include_cancelled=True)


def _instant(value):
    if isinstance(value, (float, int)):
        return value
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value)
        except ValueError:
            return None
    if isinstance(value, datetime) and value.tzinfo is not None:
        return value.timestamp()
    return None


def observed_sessions(records_by_host, index, projects, links, now=None):
    """Project hook acknowledgments by host and session. No process liveness is implied."""
    clock = time.time() if now is None else _instant(now)
    if clock is None:
        raise ValueError("Observation clock must include a timezone.")
    assignments = projects.get("assignments") or {}
    names = {row["id"]: row.get("name") for row in projects.get("projects", []) if row.get("id")}
    result = []
    for host, records in records_by_host.items():
        events_by_session = {}
        seen = set()
        for row in records:
            if not isinstance(row, dict) or row.get("schema") != 1:
                continue
            provider, sid, phase, event_id = (row.get(key) for key in ("provider","session","phase","event_id"))
            if provider not in ("claude","codex") or phase not in ("started","answered"):
                continue
            if not isinstance(sid, str) or not NATIVE_ID.fullmatch(sid) or not isinstance(event_id,str) or not event_id:
                continue
            turn = row.get("turn_id")
            if turn is not None and (not isinstance(turn,str) or not turn):
                continue
            at = _instant(row.get("observed_at") or row.get("ts"))
            key = provider + "-" + sid.lower()
            identity = (key,event_id)
            if identity in seen or at is None:
                continue
            seen.add(identity)
            events_by_session.setdefault(key, []).append((at,phase,event_id,turn))
        for key, events in events_by_session.items():
            latest = None
            started_turns = set()
            for at, phase, event_id, turn in sorted(events, key=lambda event:(event[0],event[1]=="answered",event[2])):
                if phase == "started":
                    if turn is not None and turn in started_turns:
                        continue
                    if turn is not None:
                        started_turns.add(turn)
                    latest = (turn,at)
                elif latest and latest[0] == turn:
                    latest = None
            if latest is None:
                continue
            turn, at = latest
            meta = index.get(key) or {}
            root = meta.get("root_key") or key
            thread_meta = index.get(root) or meta
            link = links.get(host,{}).get(key) or {}
            link_project = link.get("project_id") or link.get("project")
            project = assignments.get(key) or assignments.get(root)
            if link_project and project and link_project != project:
                link = {}
            project = project or link_project
            result.append(dict(
                session_key=key, provider=key.split("-",1)[0], host_id=host,
                turn_id=turn, phase="started", status="stale" if clock-at>STALE_AFTER else "reported",
                observed_at=datetime.fromtimestamp(at, timezone.utc).isoformat(),
                project_id=project, project_label=names.get(project),
                thread_id=link.get("thread_id") or root,
                thread_label=link.get("thread_title") or thread_meta.get("title") or thread_meta.get("title_seed") or thread_meta.get("task_title"),
                session_title=meta.get("title") or meta.get("task_title"),
                live=False,
            ))
    return sorted(result,key=lambda row:(_instant(row["observed_at"]),row["host_id"],row["session_key"]),reverse=True)


def observations(index, projects, observed, local_links, session_key=None):
    """Compose the local journal and mirrored observer for an API response."""
    project_map = observed.get("project_map") or {}
    local_scope = {}
    for key, link in local_links.items():
        native_project = link.get("project_id") or link.get("project")
        local_scope[key] = {**link, "project_id": project_map.get(native_project, native_project)}
    records_by_host = {"mac": local_receipts()}
    links_by_host = {"mac": local_scope}
    host = observed.get("host_id")
    if host:
        records_by_host[host] = observed.get("receipts") or ()
        links_by_host[host] = observed.get("links") or {}
    return [row for row in observed_sessions(records_by_host, index, projects, links_by_host)
            if session_key is None or row["session_key"] == session_key]


def thread_links():
    root = Path(os.environ.get("LIBRARY_THREAD_REGISTRY", REGISTRY))
    threads = root / "threads.tsv"
    sessions = root / "sessions.tsv"
    names = {(row["project"].casefold(), row["id"]): row["title"]
             for row in _read(threads, _stamp(threads)) if row.get("id") and row.get("project")}
    links = {}
    # A newer unlinked observation supersedes a previous attribution.
    for row in _read(sessions, _stamp(sessions)):
        session, tool = row.get("session"), row.get("tool")
        if not session or tool not in {"codex", "claude"}:
            continue
        key = tool + "-" + session
        links.pop(key, None)
        tid = row.get("thread")
        project = (row.get("project") or "").casefold()
        if tid and (project, tid) in names:
            links[key] = {"thread_id": tid, "thread_title": names[project, tid], "project": row.get("project")}
    return links


SESSION_REF = re.compile(r"(claude|codex)-(" + NATIVE_ID.pattern + r")\.json", re.I)


def recorded_sessions():
    """{chat key: [(project, thread id), ...]}, one entry per sessions.tsv row or record Sessions-table link."""
    root = Path(os.environ.get("LIBRARY_THREAD_REGISTRY", REGISTRY))
    threads = root / "threads.tsv"
    sessions = root / "sessions.tsv"
    recorded = {}
    for row in _read(sessions, _stamp(sessions)):
        session, tool, tid = row.get("session"), row.get("tool"), row.get("thread")
        if session and tid and tool in {"codex", "claude"}:
            recorded.setdefault(tool + "-" + session, []).append((row.get("project") or "", tid))
    for row in _read(threads, _stamp(threads)):
        path = Path(row.get("path") or "")
        if row.get("id") and path.is_absolute() and path.is_file():
            for key in _record_sessions(path, _stamp(path)):
                recorded.setdefault(key, []).append((row.get("project") or "", row["id"]))
    return recorded


@lru_cache(maxsize=256)
def _record_sessions(path, stamp):
    section = re.search(r"^## Sessions$(.*?)(?=^## |\Z)", path.read_text(errors="replace"), re.M | re.S)
    return tuple(sorted({f"{tool.lower()}-{sid.lower()}" for tool, sid in SESSION_REF.findall(section[1])})) if section else ()


def registered_threads():
    root = Path(os.environ.get("LIBRARY_THREAD_REGISTRY", REGISTRY))
    path = root / "threads.tsv"
    return [{k: row.get(k, "") for k in ("id","project","title","status","stage","next_action","touched_at","keywords")}
            for row in _read(path, _stamp(path)) if row.get("id")]
