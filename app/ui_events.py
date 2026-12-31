"""Usage and failure events from the two browser clients (web/ui-capture.js).

Lines go to the file Library Code's extension host also appends to. Only text that
appears in a client's own source may name a control; GET hands the browser that list.
"""
import datetime
import json
import os
import re
from functools import lru_cache
from pathlib import Path

HERE = Path(__file__).resolve().parent
TYPES = {"click", "slash", "seen", "pane_error", "pane_blank", "stall", "self_reload", "alive", "link", "view"}
HOWS = {"click", "shortcut", "right-click", "palette", "menu", "modified-click", "double-click"}
LINKS = {"folder", "file", "web", "chat", "other"}
DESTS = {"pane", "app-browser", "default-browser", "folder-menu", "system-app"}
# The same list as in web/ui-capture.js and Library Code's usage.cjs; its usage.test.cjs compares the three.
EXTS = frozenset("""html htm pdf md mdx txt log csv tsv json jsonl yaml yml toml xml parquet xlsx xls docx doc pptx ppt tex bib py
ipynb r jl js cjs mjs jsx ts tsx css sh sql c cpp h rs go java png jpg jpeg gif webp svg heic mp4 mov mp3 wav
zip gz tar""".split())
KEYS = re.compile(r"key:(?:(?:Cmd|Ctrl|Alt|Shift)\+)+(?:[A-Z0-9]|Enter|Arrow(?:Up|Down|Left|Right)|Comma|Period|Slash|Backslash|Minus|Equal|Bracket(?:Left|Right))")
NAME = re.compile(r"[\w .:*+&()'>…,?!#-]{1,80}")
SHORT = re.compile(r"[A-Za-z][A-Za-z0-9:-]{0,39}")
SIG = re.compile(r"[\w.:#-]{1,120}")
LITERAL = re.compile(r"""(["'`])((?:(?!\1|\$\{|\\).){1,60})\1""")
HEAD = re.compile(r"`([A-Z][^`$\\]{3,40} )\$\{")
TEXT = re.compile(r">\s*([^<>{}\n]{1,60}?)\s*[<{]")


SEEN = set()


@lru_cache(maxsize=1)
def labels():
    files = [HERE / "web" / "index.html", *(HERE / "web").glob("*.js"), *(HERE / "workbench" / "src").rglob("*.ts*")]
    words, heads = set(), set()
    for path in files:
        if not path.is_file() or ".test." in path.name or "fixture" in path.name:
            continue
        source = path.read_text(encoding="utf-8", errors="replace")
        for _, value in LITERAL.findall(source):
            words.add(value.strip())
            words.update(token for token in value.split() if re.fullmatch(r"[a-z][a-z0-9-]*", token))
        words.update(TEXT.findall(source))
        heads.update(HEAD.findall(source))
    return {"words": sorted(words), "heads": sorted(heads)}


# What a browser page may name. labels() takes every string in the client source; a name
# the client builds at run time, so that no source file spells it out, goes in ADDED;
# an element without a label of its own is named by its tag.
ADDED = frozenset("custom a button summary select input label div li tr td th ol ul nav aside header footer section h1 h2 h3".split())
# The row kinds of web/ui-capture.js, which names a control inside one "<kind>:<name>".
ROWS = frozenset("""chat-row project-row file-row account-row cc-card cc-history-row cc-daily-item cc-graph-node-card ncard ndaily
session-task-card chat-output-row chat-action-row chat-tool-item model-mix-row chat-slash-picker project-picker-row
side-agent-row resource-item recent-row lv-row lv-host-card graph-card chat-title-row ch-hrow usage-card""".split())


def known_control(control):
    """True for the shapes the capture script builds, with every part taken from client source."""
    if not NAME.fullmatch(control):
        return False
    if KEYS.fullmatch(control):
        return True
    source = labels()
    words = {*source["words"], *ROWS, *ADDED}
    heads = {head.strip() + " *" for head in source["heads"]}
    kind, colon, rest = control.partition(":")
    name = rest if colon and kind in ROWS else control
    if name in words or name in heads:
        return True
    # structural names: "tag.class" or "parent-class>tag"
    parts = re.split(r"[.>]", name)
    return len(parts) > 1 and all(part in words for part in parts)


def events_dir():
    if os.environ.get("LIBRARY_UI_EVENTS_DIR"):
        return Path(os.environ["LIBRARY_UI_EVENTS_DIR"])
    # A copied or exported backend has no sibling project and records nothing.
    project = HERE.parent / "library-code-oss"
    return project / "output" / "ui-events" if project.is_dir() else None


def clean(event, client, build, window):
    if not isinstance(event, dict) or event.get("type") not in TYPES:
        return None
    ts = str(event.get("ts", ""))
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT[\d:.]+Z", ts):
        ts = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    surface = str(event.get("surface", ""))
    line = {"ts": ts, "client": client, "build": build, "window": window, "type": event["type"],
            "surface": surface if SHORT.fullmatch(surface) else "other"}
    if "control" in event:
        control = str(event["control"])
        line["control"] = control if known_control(control) else "unnamed"
    if event.get("how") in HOWS:
        line["how"] = event["how"]
    if line["type"] == "link":
        if event.get("link") not in LINKS or event.get("dest") not in DESTS:
            return None
        line.update(link=event["link"], dest=event["dest"])
        if line["link"] == "file":
            line["ext"] = event.get("ext") if event.get("ext") in EXTS else "other"
    n, ms, sig = event.get("n"), event.get("ms"), event.get("sig")
    line["n"] = n if type(n) is int and 0 < n < 100000 else 1
    if type(ms) in (int, float) and 0 <= ms < 1e7:
        line["ms"] = round(ms)
    elif line["type"] == "stall":
        return None
    if isinstance(sig, str) and SIG.fullmatch(sig):
        line["sig"] = sig
    return line


def append(body):
    folder, client = events_dir(), body.get("client")
    events = body.get("events")
    if folder is None or client not in ("workbench", "library") or not isinstance(events, list):
        return 0
    build, window = str(body.get("build") or "web"), str(body.get("window") or "")
    build = build if SIG.fullmatch(build) else "web"
    window = window if re.fullmatch(r"[a-z0-9]{1,16}", window) else "web"
    months = {}
    for line in filter(None, (clean(event, client, build, window) for event in events[:500])):
        if line["type"] == "seen":
            key = (line["ts"][:10], client, line["surface"], line.get("control"))
            if key in SEEN:
                continue
            SEEN.add(key)
        months.setdefault(line["ts"][:7], []).append(json.dumps(line, separators=(",", ":"), ensure_ascii=False) + "\n")
    try:
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        for month, lines in months.items():
            descriptor = os.open(folder / f"{month}.jsonl", os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
            try:
                os.write(descriptor, "".join(lines).encode())
            finally:
                os.close(descriptor)
    except OSError:
        return 0
    return sum(map(len, months.values()))


ROUTES = {
    ("GET", "/api/ui-events"): lambda handler, query, body: labels(),
    ("POST", "/api/ui-events"): lambda handler, query, body: {"ok": True, "written": append(body)},
}
