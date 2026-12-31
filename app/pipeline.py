#!/usr/bin/env python3
"""
pipeline.py — the one way to bring the library up to date.

    parse  ->  label  ->  group
    indexer.py  enrich.py  classify.py

Every caller goes through here, so there is a single definition of stage order,
timeouts, and locking: the Claude/Codex session hooks, the dashboard's Rescan
button, and a human at a shell.

  python3 pipeline.py                 # hook mode: index + first labels for a handful of chats
  python3 pipeline.py --daily         # launchd, once a day: index + daily relabel + grouping
  python3 pipeline.py --uncapped      # Rescan: every pending first label, daily relabel forced
  python3 pipeline.py --full          # re-parse every transcript from scratch
  python3 pipeline.py --parse-only    # deterministic stages only, no model calls
  python3 pipeline.py --reason rescan # tag the log line

Concurrency: one refresh at a time, enforced with a lock file. A hook that
arrives while a refresh is running leaves a marker and exits; the running
refresh then makes one more pass, because the indexer may already have read the
transcript that just changed. An explicit request (--wait, used by the Rescan
button) queues instead, so pressing the button always does the work that was
asked for.

Labelling cost: hooks never run the daily relabel and label at most
`first_label_limit` chats per run (one batched call). See enrich.py.

Recursion: the labelling stage shells out to `claude -p`, which itself fires the
session hooks. DASHBOARD_REFRESH_ACTIVE is exported into the stages so those
nested hooks return without doing anything.

Every knob has a config.json key and an environment override, so the hook can
stay a one-liner. Nothing here is specific to one machine or person.

Post-step: `post_refresh_command` (a command line, unset by default) runs once
after the passes, still under the lock, so another tool can rebuild views from the
fresh index. Its exit code is logged and never fails the refresh.

--daily also deletes the event journals of runs finished over 14 days ago
(broker.py --prune-journals); their run.json stays.
"""
import argparse
import datetime
import fcntl
import json
import os
import shlex
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
LOCK_PATH = os.path.join(DATA, "refresh.lock")
LOG_PATH = os.path.join(DATA, "refresh.log")
PENDING_PATH = os.path.join(DATA, "refresh.pending")
MAX_PASSES = 3
LOG_MAX_BYTES = 2_000_000


def config():
    try:
        with open(os.path.join(DATA, "config.json")) as fh:
            return json.load(fh)
    except Exception:
        return {}


def setting(cfg, key, default):
    """config.json value, overridable by DASHBOARD_<KEY> in the environment."""
    env = os.environ.get("DASHBOARD_" + key.upper())
    if env not in (None, ""):
        return env
    value = cfg.get(key)
    return default if value in (None, "") else value


def trim_log():
    """Keep the log from growing without bound; drop the oldest half."""
    try:
        if os.path.getsize(LOG_PATH) <= LOG_MAX_BYTES:
            return
        with open(LOG_PATH, errors="ignore") as fh:
            text = fh.read()
        with open(LOG_PATH + ".tmp", "w") as fh:
            fh.write(text[len(text) // 2:])
        os.replace(LOG_PATH + ".tmp", LOG_PATH)
    except OSError:
        pass


def run_stage(log, script, args, timeout):
    log.write(f"--- {script} {' '.join(args)}\n")
    log.flush()
    env = dict(os.environ, DASHBOARD_REFRESH_ACTIVE="1")
    try:
        result = subprocess.run([sys.executable, os.path.join(HERE, script), *args],
                                cwd=HERE, stdout=log, stderr=subprocess.STDOUT,
                                timeout=timeout, env=env)
        log.write(f"exit={result.returncode}\n")
        return result.returncode == 0
    except subprocess.TimeoutExpired:
        # partial work is kept: every stage writes incrementally and atomically
        log.write(f"timeout after {timeout}s (partial progress kept)\n")
        return False
    except Exception as error:
        log.write(f"error={error!r}\n")
        return False


def refresh(reason="manual", full=False, uncapped=False, parse_only=False, wait=False, keep_missing=False, daily=False):
    """Run the stages in order. Returns True if the library is fully current."""
    os.makedirs(DATA, exist_ok=True)
    cfg = config()
    # Explicit opt-out is the fresh-install default. Missing preserves legacy installations.
    parse_only = parse_only or cfg.get('enable_model_labeling') is False
    trim_log()

    with open(LOCK_PATH, "a+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX if wait else fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            # the running refresh sees this marker and makes another pass
            with open(PENDING_PATH, "w") as fh:
                fh.write(reason)
            return True

        ok = True
        for _ in range(MAX_PASSES):
            try:
                os.remove(PENDING_PATH)
            except FileNotFoundError:
                pass
            ok = _run_pass(cfg, reason, full, uncapped, parse_only, keep_missing, daily)
            try:
                with open(PENDING_PATH) as fh:
                    reason = "queued:" + (fh.read().strip() or "hook")
            except FileNotFoundError:
                break
            full = False
        with open(LOG_PATH, "a") as log:
            post_refresh(cfg, log)
        return ok


def post_refresh(cfg, log):
    command = setting(cfg, "post_refresh_command", "")
    if not command:
        return
    log.write(f"--- post_refresh_command {command}\n")
    log.flush()
    try:
        result = subprocess.run(shlex.split(command), stdout=log, stderr=subprocess.STDOUT,
                                timeout=int(setting(cfg, "post_refresh_timeout", 120)),
                                env=dict(os.environ, DASHBOARD_REFRESH_ACTIVE="1"))
        log.write(f"exit={result.returncode}\n")
    except (OSError, subprocess.TimeoutExpired) as error:
        log.write(f"error={error!r}\n")
    log.flush()


def _run_pass(cfg, reason, full, uncapped, parse_only, keep_missing, daily=False):
    """One parse -> label -> group pass. Caller holds the lock."""
    stamp = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    with open(LOG_PATH, "a") as log:
        log.write(f"\n{stamp} refresh reason={reason}"
                  f"{' full' if full else ''}{' uncapped' if uncapped else ''}{' daily' if daily else ''}"
                  f"{' parse-only' if parse_only else ''}\n")

        index_args = (["--full"] if full else []) + (["--keep-missing"] if keep_missing else [])
        if not run_stage(log, "indexer.py", index_args,
                         int(setting(cfg, "index_timeout", 900))):
            log.write("parse failed; leaving labels and groups alone\n")
            return False
        if parse_only:
            # Delegated transcripts have native labels and inherit their
            # root project, so importing them never creates a model backlog.
            if not run_stage(log, "enrich.py", ["--children-only"],
                             int(setting(cfg, "index_timeout", 900))):
                return False
            if not run_stage(log, "workspace_groups.py", [],
                             int(setting(cfg, "index_timeout", 900))):
                return False
            return run_stage(log, "project_review.py", [], 120)

        # Hooks: first labels only, a handful per run. Daily and Rescan runs add
        # the once-a-day relabel of chats that gained turns, and grouping.
        stage = ["--first"]
        if uncapped:
            stage += ["--daily", "--force"]
        elif daily:
            stage += ["--daily"]
        else:
            stage += ["--limit", str(setting(cfg, "first_label_limit", 6))]
        timeout = int(setting(cfg, "enrich_stage_timeout", 3600 if (uncapped or daily) else 1200))
        enriched = run_stage(log, "enrich.py", stage, timeout)
        if not enriched:
            log.write("labelling incomplete; grouping still runs on what exists\n")

        # classify.py needs a model call per batch: only when asked for (daily,
        # Rescan) or when enough chats wait, never for one chat in a hook.
        grouped = run_stage(log, "classify.py", [] if (uncapped or daily) else ["--min", "10"],
                            int(setting(cfg, "classify_stage_timeout", 1800)))
        reviewed = run_stage(log, "project_review.py", [], 120)
        return enriched and grouped and reviewed



def refresh_daily_with_retry(*, clock=time.time, sleep=time.sleep, day=None, **kwargs):
    """The scheduled job retries unavailable providers, without holding refresh.lock.

    Three same-day retries at the provider backoff boundary; ordinary hooks and
    manual rescans do not acquire this long-lived retry behavior.
    """
    day = day or (lambda: datetime.datetime.fromtimestamp(clock()).date())
    started_day = day()
    for attempt in range(4):
        ok = refresh(**kwargs)
        if ok or not kwargs.get('daily') or attempt == 3:
            return ok
        try:
            with open(os.path.join(DATA, 'enrich_backoff.json')) as fh:
                until = float(json.load(fh).get('until', 0))
        except (OSError, ValueError, TypeError):
            return False
        if until <= clock() or datetime.datetime.fromtimestamp(until).date() != started_day:
            return False
        # A minute at a time permits a same-day/opt-out check after wakeup.
        while clock() < until:
            if day() != started_day or config().get('enable_model_labeling') is False:
                return False
            sleep(min(60, until - clock()))
        if day() != started_day:
            return False
    return False


def main():
    parser = argparse.ArgumentParser(description="Refresh the chat library.")
    parser.add_argument("--reason", default="manual",
                        help="tag for the log line (hook, session-end, rescan...)")
    parser.add_argument("--full", action="store_true", help="re-parse every transcript")
    parser.add_argument("--uncapped", action="store_true", help="all pending first labels plus a forced daily relabel")
    parser.add_argument("--daily", action="store_true", help="also run the once-a-day relabel")
    parser.add_argument("--parse-only", action="store_true", help="no model calls")
    parser.add_argument("--keep-missing", action="store_true", help="retain history whose source is unavailable")
    parser.add_argument("--wait", action="store_true",
                        help="queue behind a running refresh instead of skipping")
    parser.add_argument("--quiet", action="store_true", help="say nothing on stdout")
    args = parser.parse_args()

    ok = refresh_daily_with_retry(reason=args.reason, full=args.full, uncapped=args.uncapped,
                 parse_only=args.parse_only, wait=args.wait, keep_missing=args.keep_missing,
                 daily=args.daily)
    if args.daily:
        with open(LOG_PATH, "a") as log:
            run_stage(log, "broker.py", ["--prune-journals"], 300)
    if not args.quiet:
        print(("library is current" if ok else
               "refresh incomplete -- see data/refresh.log") + f" ({args.reason})")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
