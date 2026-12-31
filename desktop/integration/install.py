#!/usr/bin/env python3
"""Guarded client-only installer for a pre-signed immutable Library Code candidate.

With no flags or --check, inspect the installed bundle without changing it.
Installation requires --install, a whole-bundle SHA-256, and the expected embedded
extension source hash. Create and sign the candidate as a separate reviewed
release step, then compute its identity with --candidate-hash; this installer never
signs bundles, rewrites integrity metadata, or mixes in a staged extension.
A running client also requires --restart and must pass preservation guards.
--variant official installs Library Code Official (built by build.py --variant official)
beside the daily app, with its own bundle id, profile and extensions folder.
"""
from pathlib import Path
import argparse
import base64
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
APP = Path.home() / 'Applications/Library Code.app'
PACKAGE = ROOT / 'VSCode-darwin-arm64/Library Code.app'
RELEASES = ROOT / 'output/releases'
PENDING = ROOT / 'output/idle-install/pending.json'
LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'
NODE = ROOT / 'output/toolchain/node-v24.22.1-darwin-arm64/bin/node'
if not NODE.is_file():
    NODE = Path(shutil.which('node') or 'node')
sys.path.insert(0, str(Path(__file__).resolve().parent))
import variants

class GuardError(RuntimeError):
    pass

def resources(bundle):
    return bundle / 'Contents/Resources/app'

def digest(file):
    h = hashlib.sha256()
    with file.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024*1024), b''):
            h.update(chunk)
    return base64.b64encode(h.digest()).decode().rstrip('=')

def bundle_hash(bundle):
    """Stable identity of paths, modes, file contents and symlink targets."""
    bundle = Path(bundle)
    if not bundle.is_dir() or bundle.is_symlink():
        raise GuardError('Candidate bundle is not a real directory')
    h = hashlib.sha256()
    def walk(directory):
        for entry in sorted(directory.iterdir(), key=lambda p:p.name):
            rel = entry.relative_to(bundle).as_posix().encode()
            info = entry.lstat()
            mode = info.st_mode & 0o7777
            if entry.is_symlink():
                tag, value = b'L', os.readlink(entry).encode()
            elif entry.is_dir():
                tag, value = b'D', b''
            elif entry.is_file():
                tag = b'F'
                file_hash = hashlib.sha256()
                with entry.open('rb') as stream:
                    for chunk in iter(lambda:stream.read(1024*1024), b''):
                        file_hash.update(chunk)
                value = file_hash.digest()
            else:
                raise GuardError('Unsupported bundle entry: '+str(entry))
            for field in (tag, rel, str(mode).encode(), value):
                h.update(len(field).to_bytes(8,'big')); h.update(field)
            if tag == b'D': walk(entry)
    walk(bundle)
    return h.hexdigest()

def bad_checksums(bundle):
    base = resources(bundle)
    product = json.loads((base / 'product.json').read_text())
    checksums = product.get('checksums')
    if not isinstance(checksums,dict) or not checksums:
        raise GuardError('Bundle has no product checksums')
    bad=[]
    for rel,want in checksums.items():
        relative=Path(rel)
        if relative.is_absolute() or '..' in relative.parts:
            raise GuardError('Invalid checksum path')
        if digest(base/'out'/relative) != str(want).rstrip('='): bad.append(rel)
    return bad

def run(argv):
    return subprocess.run([str(x) for x in argv],cwd=ROOT,check=True,capture_output=True,text=True).stdout

def close_daily_client():
    # The endpoint ownership and client PID are checked immediately before this
    # call. CDP may disconnect as Browser.close completes; no process is killed.
    script = "const {connect}=require('./integration/qa/webviews.cjs');(async()=>{const c=await connect(19342);const s=await c.browser.newBrowserCDPSession();await s.send('Browser.close').catch(e=>{if(!/closed|disconnected/i.test(e.message))throw e});await c.browser.close().catch(e=>{if(!/closed|disconnected/i.test(e.message))throw e})})().catch(e=>{console.error(e);process.exitCode=1})"
    run([NODE,'-e',script])

def verify_signature(bundle):
    try: run(['codesign','--verify','--deep','--strict',bundle])
    except (OSError,subprocess.CalledProcessError) as exc:
        raise GuardError('Bundle signature invalid; prepare and sign the immutable candidate separately') from exc

def validate_candidate(candidate, expected_hash, expected_extension):
    if bundle_hash(candidate) != expected_hash:
        raise GuardError('Candidate identity does not match the reviewed whole-bundle hash')
    bad = bad_checksums(candidate)
    if bad: raise GuardError('Candidate product checksum mismatch: '+', '.join(bad))
    verify_signature(candidate)
    info = json.loads((resources(candidate)/'extensions/library-code/build-info.json').read_text())
    if info.get('sourceHash') != expected_extension:
        raise GuardError('Embedded extension does not match the reviewed source hash')
    return info

def processes():
    lines=run(['ps','-axo','pid=,ppid=,lstart=,comm=']).splitlines()
    result={}
    for line in lines:
        fields=line.strip().split(None,7)
        if len(fields)==8:
            result[int(fields[0])]={'parent':int(fields[1]),'started':' '.join(fields[2:7]),'command':fields[7]}
    return result

def client_processes(rows, app):
    executable=str(app/'Contents/MacOS/Library Code')
    return [pid for pid,row in rows.items() if row['command']==executable]

def check_children(pid, rows, app):
    descendants={pid}
    while True:
        new={p for p,r in rows.items() if r['parent'] in descendants}-descendants
        if not new: break
        descendants |= new
    outside=[p for p in descendants-{pid} if not rows[p]['command'].startswith(str(app)+'/')]
    if outside: raise GuardError('Client owns external processes; preserve them and do not close the client')
    return {p:(rows[p]['started'],rows[p]['command']) for p in descendants}

def check_debug_endpoint(identity):
    try:
        listeners={int(line) for line in run(['lsof','-nP','-t','-iTCP:19342','-sTCP:LISTEN']).splitlines() if line.strip()}
    except (OSError,ValueError,subprocess.SubprocessError) as exc:
        raise GuardError('Cannot verify the daily client debugging endpoint') from exc
    if len(listeners)!=1 or not listeners.issubset(identity):
        raise GuardError('Debugging endpoint does not belong to the selected client process tree')

def check_snapshot(snapshot):
    windows=snapshot.get('windows')
    if not isinstance(windows,list) or not windows or 'activeRuns' not in snapshot or 'views' not in snapshot \
            or not all(isinstance(w.get('groups'),list) and w['groups'] for w in windows):
        raise GuardError('Client preservation snapshot is incomplete')
    if any(tab.get('dirty') for w in windows for group in w['groups'] for tab in group.get('tabs',[])):
        raise GuardError('Dirty native editor is open; preserve it before closing the client')

def window_key(window):
    """The window's workspace id (None for an empty window) and the tabs of each editor group."""
    def tab_key(tab):
        name=tab.get('name')
        # Code-OSS can omit the editor-group hint in otherwise identical tab labels.
        if name is not None:
            name=re.sub(r', Editor Group \d+$','',name)
        return name,bool(tab.get('dirty'))

    tabs=tuple(tuple(map(tab_key,group.get('tabs',[]))) for group in window['groups'])
    return window.get('workspace'),tabs

def lost_windows(before, after):
    """Windows from before the swap that no window has after it (extra windows are not a loss)."""
    remaining=[window_key(w) for w in after.get('windows',[])]
    lost=[]
    for key in map(window_key,before['windows']):
        if key in remaining: remaining.remove(key)
        else: lost.append(key)
    return lost

def snapshot(receipt, name):
    target=receipt/(name+'.json')
    run([NODE,ROOT/'integration/qa/delivery-state.cjs',target])
    return json.loads(target.read_text())

def client_snapshot(receipt, name):
    """The open client's state before a close; a client with no window has nothing to restore and must wait."""
    try:
        state=snapshot(receipt,name)
    except subprocess.CalledProcessError as exc:
        if 'No Library workbench window is open' in (exc.stderr or ''):
            raise GuardError('Client has no open window; waiting for one so its workspace can be checked') from exc
        raise
    check_snapshot(state)
    return state

def wait_restored(receipt, before, attempts=60):
    """Wait until every window from before is back with its tabs; retain each private sample.

    Webviews of hidden tabs and closed sidebars load only when shown, so their count is no restore signal;
    drafts are checked from storage by draft-preservation.py.
    """
    missing='no window could be read'
    for attempt in range(attempts):
        try:
            after=snapshot(receipt,f'after-{attempt:03d}')
            lost=lost_windows(before,after)
            if not lost:
                return after
            missing=f'{len(lost)} window(s) with {sum(len(group) for _,tabs in lost for group in tabs)} tabs not back'
        except (subprocess.SubprocessError,OSError,ValueError,KeyError,TypeError):
            pass
        time.sleep(.5)
    raise GuardError(f'Client reopened; restoration verification is pending: {missing}. Inspect {receipt}')

def backend_run(rid):
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    query=urllib.parse.urlencode({'id':rid,'after':10**12})
    with opener.open('http://127.0.0.1:8744/api/run?'+query,timeout=12) as response:
        return json.load(response)['run']

def check_runs_kept(before, after, receipt=''):
    """Broker runs belong to the backend, so a client swap leaves each one running on the same process or finished."""
    new={r['id']:r for r in after['activeRuns']}
    for old in before['activeRuns']:
        now=new.get(old['id']) or backend_run(old['id'])
        status=now.get('status')
        moved=status not in {'completed','failed'} and (now.get('process_pid'),now.get('process_identity'))!=(old.get('process_pid'),old.get('process_identity'))
        if moved or status=='interrupted' or now.get('recovery_blocked'):
            raise GuardError(f"Provider run {old['id']} changed or was interrupted; inspect private receipt {receipt}")

def draft_capture(receipt, mode):
    output=run([sys.executable,ROOT/'integration/qa/draft-preservation.py',mode,receipt/'drafts.json'])
    return json.loads(output)

def check_report(app=APP):
    try:
        bad=bad_checksums(app); verify_signature(app)
        return {'ok':not bad,'checksums':'ok' if not bad else bad,'signature':'ok','client_pids':client_processes(processes(),app)}
    except (OSError,ValueError,KeyError,GuardError,subprocess.SubprocessError) as exc:
        return {'ok':False,'error':str(exc)}

def build_id(bundle):
    info = resources(bundle) / 'extensions/library-code/build-info.json'
    return json.loads(info.read_text()).get('id') if info.is_file() else None

def obsolete_bundles(releases=RELEASES, rollbacks=APP.parent, pending=PENDING):
    """App bundles superseded once an install is verified (2026-12-13: "delete all the obsolete versions").

    Kept: release bundles of an installed build, the pending candidate, and the newest rollback previous.app.
    Only .app directories are listed, never receipts, drafts, logs or screenshots, and never through a symlink.
    """
    installed = {build_id(app) for app in (variants.paths(v)['app'] for v in variants.VARIANTS) if app.is_dir()} - {None}
    keep = {Path(json.loads(pending.read_text())['candidate']).resolve()} if pending.exists() else set()
    found = [bundle for pattern in ('*/Library Code.app', '*/package/Library Code.app') for bundle in sorted(releases.glob(pattern))
             if not bundle.is_symlink() and bundle.resolve() not in keep and build_id(bundle) not in installed]
    receipts = sorted((d for d in rollbacks.glob('library-install-*') if d.is_dir() and not d.is_symlink()),
                      key=lambda d: d.stat().st_birthtime, reverse=True)
    newest = next((d/'previous.app' for d in receipts if (d/'previous.app').is_dir()), None)
    found += [bundle for d in receipts for name in ('previous.app', 'candidate.app', 'failed-candidate.app')
              if (bundle := d/name) != newest and bundle.is_dir() and not bundle.is_symlink()]
    return found

def retire_obsolete(**where):
    """Unregister and delete each obsolete bundle; a failure is recorded and the rest continue."""
    deleted, failed = [], {}
    for bundle in obsolete_bundles(**where):
        # lsregister exits nonzero for a bundle LaunchServices never saw; that is not a reason to keep it.
        subprocess.run([LSREGISTER, '-u', str(bundle)], capture_output=True)
        try:
            shutil.rmtree(bundle); deleted.append(str(bundle))
        except OSError as exc:
            failed[str(bundle)] = str(exc)
    return {'deleted': deleted, 'failed': failed}

def retire_receipts(rollbacks=APP.parent):
    """Remove each receipt that holds no app bundle once live storage has every draft it captured (2026-12-13).

    A receipt whose drafts are not all live is kept, with its missing count.
    """
    removed, kept = [], {}
    for receipt in sorted(rollbacks.glob('library-install-*')):
        if receipt.is_symlink() or not receipt.is_dir() or any(receipt.glob('*.app')):
            continue
        missing = draft_capture(receipt, 'contained')['missing'] if (receipt/'drafts.json').is_file() else 0
        if missing:
            kept[str(receipt)] = missing
            continue
        shutil.rmtree(receipt); removed.append(str(receipt))
    return {'removed': removed, 'kept': kept}

def install(candidate, expected_hash, expected_extension, restart=False, app=APP, bundle_id='local.library.code', before_replace=None, expected_previous=None):
    candidate=Path(candidate); app=Path(app)
    if candidate.resolve()==app.resolve(): raise GuardError('Candidate and installed app must be distinct')
    validate_candidate(candidate,expected_hash,expected_extension)
    # A variant's first install has no previous app.
    if app.exists() and not check_report(app)['ok']: raise GuardError('Installed app failed its integrity or signature check')
    installed_hash=lambda: bundle_hash(app) if app.exists() else None
    original=installed_hash()
    if expected_previous is not None and original != expected_previous:
        raise GuardError('Installed release changed after queueing.')
    receipt=Path(tempfile.mkdtemp(prefix='library-install-',dir=app.parent)); os.chmod(receipt,0o700)
    staged=receipt/'candidate.app'; backup=receipt/'previous.app'
    before=None; launch_args=[]; pid=None; close_attempted=False; reopened=False
    daily_profile=bundle_id=='local.library.code'
    try:
        rows=processes(); clients=client_processes(rows,app)
        if len(clients)>1: raise GuardError('Multiple daily clients detected; no files changed')
        if clients:
            if not daily_profile: raise GuardError('A running non-daily profile cannot be verified by the daily preservation helpers; close it safely before installing')
            if not restart: raise GuardError('Client is running; explicit --restart is required')
            pid=clients[0]; identity=check_children(pid,rows,app)
            raw=run(['ps','-p',str(pid),'-o','args=']).strip()
            executable=str(app/'Contents/MacOS/Library Code')
            if not raw.startswith(executable): raise GuardError('Cannot preserve launch arguments')
            # Paths stay off the relaunch: Code-OSS restores last-session windows only when started without them.
            launch_args=[a for a in shlex.split(raw[len(executable):]) if a.startswith('-')]
            if any(a in ('--user-data-dir','--profile','--profile-name') or a.startswith(('--user-data-dir=','--profile=','--profile-name=')) for a in launch_args):
                raise GuardError('A custom profile cannot be verified by the daily preservation helpers')
            ports=[a.split('=',1)[1] for a in launch_args if a.startswith('--remote-debugging-port=')]
            ports += [launch_args[i+1] for i,a in enumerate(launch_args[:-1]) if a=='--remote-debugging-port']
            if ports!=['19342']:
                raise GuardError('The daily client must use the verified 19342 debugging endpoint for preservation checks')
            check_debug_endpoint(identity)
            before=client_snapshot(receipt,'before')
        if before_replace: before_replace()
        run(['ditto',candidate,staged])
        validate_candidate(staged,expected_hash,expected_extension)
        if daily_profile and not (before_replace and pid): draft_capture(receipt,'capture')
        if bundle_hash(candidate)!=expected_hash or installed_hash()!=original:
            raise GuardError('Candidate or installed app changed during preflight')
        if pid:
            if check_children(pid,processes(),app)!=identity: raise GuardError('Client process tree changed during preflight')
            check_debug_endpoint(identity)
            if before_replace:
                before = client_snapshot(receipt, 'before-close')
                draft_capture(receipt, 'capture')
                before_replace()
            close_attempted=True
            close_daily_client()
            for _ in range(150):
                if pid not in processes(): break
                time.sleep(.1)
            else: raise GuardError('Client did not close gracefully; no files changed')
            draft_capture(receipt,'check')
        if client_processes(processes(),app): raise GuardError('Client reopened during preflight; no files changed')
        if bundle_hash(candidate)!=expected_hash or installed_hash()!=original:
            raise GuardError('Candidate or installed app changed before replacement')
        if before_replace: before_replace()
        if original: app.rename(backup)
        try:
            staged.rename(app)
            validate_candidate(app,expected_hash,expected_extension)
        except Exception:
            if app.exists(): app.rename(receipt/'failed-candidate.app')
            if original: backup.rename(app)
            raise
        if pid:
            run(['open','-g','-a',app,'--args',*launch_args])
            reopened=True
            after=wait_restored(receipt,before)
            draft_capture(receipt,'check')
            check_runs_kept(before,after,receipt)
        return {'ok':True,'rollback':str(backup),'receipt':str(receipt),'reopened':bool(pid)}
    except Exception as exc:
        # Only recover after an attempted close, and never disturb a client that
        # may already have reopened or an installation that changed concurrently.
        if close_attempted and not reopened:
            try:
                if not client_processes(processes(),app):
                    if backup.exists():
                        if app.exists():
                            if bundle_hash(app)!=expected_hash:
                                raise GuardError('Installed bundle changed; automatic recovery refused')
                            app.rename(receipt/'failed-candidate.app')
                        backup.rename(app)
                    if not app.exists() or bundle_hash(app)!=original:
                        raise GuardError('Original bundle identity changed; automatic recovery refused')
                    run(['open','-g','-a',app,'--args',*launch_args])
            except Exception as recovery:
                raise GuardError(str(exc)+'; original client recovery failed: '+str(recovery)+'; inspect '+str(receipt)) from exc
        if before_replace and not close_attempted and staged.is_dir() and not backup.exists():
            # A deferred idle check needs the receipt, not another full staging copy.
            shutil.rmtree(staged)
        # Keep the unique receipt, evidence and any backup for inspection; a refusal before any capture left none.
        if not any(receipt.iterdir()): receipt.rmdir()
        raise

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--check',action='store_true',help='inspect installed app without changes (default)')
    mode.add_argument('--install',action='store_true',help='install a reviewed pre-signed candidate')
    mode.add_argument('--candidate-hash',action='store_true',help='print the candidate whole-bundle SHA-256')
    mode.add_argument('--dry-run',action='store_true',help='list the obsolete app bundles a verified install deletes, deleting nothing')
    parser.add_argument('--candidate',type=Path,default=PACKAGE)
    parser.add_argument('--expected-sha256')
    parser.add_argument('--expected-extension-hash')
    parser.add_argument('--restart',action='store_true',help='allow graceful client close and reopen after preservation checks')
    parser.add_argument('--variant',choices=sorted(variants.VARIANTS),default='library',help='which app: the daily Library Code or Library Code Official')
    args=parser.parse_args(argv)
    app=variants.paths(args.variant)['app']
    if args.variant!='library' and args.candidate==PACKAGE: args.candidate=ROOT/variants.VARIANTS[args.variant]['package']/'Library Code.app'
    if args.restart and not args.install: parser.error('--restart requires --install')
    if args.install and (not args.expected_sha256 or not args.expected_extension_hash):
        parser.error('--install requires --expected-sha256 and --expected-extension-hash')
    try:
        if args.candidate_hash: print(bundle_hash(args.candidate));return 0
        if args.dry_run:
            for bundle in obsolete_bundles(): print(bundle)
            return 0
        if args.install and args.variant=='official':
            variants.validate_official_runtime(args.candidate, ROOT.parent/'chat-dashboard')
        result=install(args.candidate,args.expected_sha256,args.expected_extension_hash,args.restart,app,variants.VARIANTS[args.variant]['bundle_id']) if args.install else check_report(app)
        if args.install and args.variant=='official':
            result['extensions']=variants.install_official_extensions(variants.paths(args.variant)['extensions'])
            result['official_runtime']=variants.install_official_runtime(app, ROOT.parent/'chat-dashboard')
        if args.install and result.get('ok'):
            result['retired']=retire_obsolete()
            result['receipts']=retire_receipts()
        print(json.dumps(result));return 0 if result.get('ok') else 1
    except (GuardError,OSError,ValueError,KeyError,subprocess.SubprocessError) as exc:
        print(json.dumps({'ok':False,'error':str(exc)}),file=sys.stderr);return 1

if __name__=='__main__': sys.exit(main())
