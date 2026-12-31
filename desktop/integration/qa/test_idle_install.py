import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import idle_install as hook


class IdleInstallTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(hook, 'JOURNALS', self.root))
        self.live = {'fetched_at': time.time(), 'nodes': [{'name': 'mac', 'ok': True}], 'sessions': []}
        self.runs = {'runs': []}
        self.frontmost = self.enterContext(patch.object(hook, 'frontmost_bundle_id', return_value='com.apple.finder'))
        self.enterContext(patch.object(hook, 'api', side_effect=lambda route: self.live if route == 'live' else self.runs))
        self.children = []
        self.enterContext(patch.object(hook, 'backend_pid', return_value=500))
        self.enterContext(patch.object(hook.install, 'processes', side_effect=lambda: {
            pid: {'parent': 500, 'started': '', 'command': command} for pid, command in self.children}))
        self.observed = self.enterContext(patch('broker.observe_process', return_value={'state': 'same'}))
        self.retire = self.enterContext(patch.object(hook.install, 'retire_obsolete', return_value={'deleted': ['old.app'], 'failed': {}}))
        self.receipts = self.enterContext(patch.object(hook.install, 'retire_receipts', return_value={'removed': ['library-install-old'], 'kept': {}}))

    def hosted_run(self, rid='r1', pid=4242, host_pid=4241):
        host = self.root / rid / 'host'
        host.mkdir(parents=True)
        (host / 'out.jsonl').write_text('')
        (host / 'provider.json').write_text(json.dumps({'pid': pid}))
        run = {'id': rid, 'status': 'running', 'host_id': 'mac', 'process_transport': 'local', 'process_pid': pid,
               'process_identity': {'pid': pid}, 'process_host': {'dir': str(host), 'pid': host_pid}}
        (self.root / rid / 'run.json').write_text(json.dumps(run))
        self.runs['runs'].append(run)
        self.children.append((host_pid, '/usr/local/bin/python3'))
        return run

    def test_completed_and_observed_idle_pass(self):
        self.runs['runs'].append({'status': 'completed'})
        hook.require_idle()

    def test_foreground_workspace_is_left_open(self):
        self.frontmost.return_value = 'local.library.code'
        with self.assertRaisesRegex(hook.Busy, 'foreground'):
            hook.require_idle()

    def test_wait_for_old_runs_outside_recent_page(self):
        self.runs['runs'] = [{'status': 'completed'}] * 100
        folder = self.root / 'old'
        folder.mkdir()
        (folder / 'run.json').write_text(json.dumps({'status': 'running'}))
        with self.assertRaises(hook.Busy):
            hook.require_idle()

    def test_poll_keeps_pending_when_backend_unavailable(self):
        pending = self.root / 'pending.json'
        job = {'sha256': 'test'}
        with patch.object(hook, 'api', side_effect=OSError('offline')), patch.object(hook.install, 'install') as install:
            hook.poll(job, pending)
        self.assertEqual(json.loads(pending.read_text())['waiting'], 'offline')
        install.assert_not_called()

    def test_restart_deferred_then_verified_without_second_signal(self):
        job = {'backend': 'tested'}
        pending = self.root / 'pending.json'
        with patch.object(hook, 'backend_hash', return_value='tested'), \
             patch.object(hook, 'require_idle', side_effect=hook.Busy('running')), \
             patch.object(hook, 'backend_pid', return_value=11), \
             patch.object(hook.subprocess, 'run') as signal:
            with self.assertRaises(hook.Busy):
                hook.refresh_backend(job, pending)
            signal.assert_not_called()
        with patch.object(hook, 'backend_hash', return_value='tested'), \
             patch.object(hook, 'require_idle'), \
             patch.object(hook, 'backend_pid', side_effect=[11, 11, 12, 12]), \
             patch.object(hook.subprocess, 'run') as signal:
            with self.assertRaises(hook.Busy):
                hook.refresh_backend(job, pending)
            hook.refresh_backend(json.loads(pending.read_text()), pending)
            self.assertEqual(signal.call_count, 1)
            self.assertTrue(json.loads(pending.read_text())['backend_ready'])

    def test_idle_installs_exact_queue_and_consumes_it(self):
        pending = self.root / 'pending.json'
        job = {'candidate': 'candidate.app', 'sha256': 'hash', 'extension': 'ext', 'previous': 'old'}
        hook.save(pending, job)
        with patch.object(hook, 'require_idle'), patch.object(hook, 'STATE', self.root), \
             patch.object(hook.install, 'bundle_hash', return_value='old'), \
             patch.object(hook.install, 'install', return_value={'ok': True}) as install:
            hook.poll(job, pending)
            self.assertEqual(install.call_args.args, (Path('candidate.app'), 'hash', 'ext'))
            self.assertEqual(install.call_args.kwargs['expected_previous'], 'old')
            self.assertIs(install.call_args.kwargs['before_replace'], hook.require_idle)
            self.assertFalse(pending.exists())
            self.assertTrue(json.loads((self.root / 'last-install.json').read_text())['result']['ok'])
            self.retire.assert_called_once_with()
            self.assertEqual(json.loads((self.root / 'last-install.json').read_text())['result']['retired']['deleted'], ['old.app'])
            self.receipts.assert_called_once_with()
            self.assertEqual(json.loads((self.root / 'last-install.json').read_text())['result']['receipts']['removed'], ['library-install-old'])

    def test_swap_is_recorded_when_the_restore_check_fails_after_it(self):
        # 2026-12-13: browser-tab-20261213 was swapped in, the restore check failed, and last-install still named the release before.
        pending = self.root / 'pending.json'
        job = {'candidate': 'candidate.app', 'sha256': 'hash', 'extension': 'ext', 'previous': 'old'}
        hook.save(pending, job)
        hashes = iter(['old', 'hash'])
        reason = 'Client reopened; restoration verification is pending. Inspect /receipt'
        with patch.object(sys, 'argv', ['idle_install.py', 'poll']), patch.object(hook, 'STATE', self.root), \
             patch.object(hook, 'require_idle'), patch.object(hook.install, 'bundle_hash', side_effect=lambda app: next(hashes)), \
             patch.object(hook.install, 'install', side_effect=hook.install.GuardError(reason)):
            with self.assertRaises(hook.install.GuardError):
                hook.main()
        last = json.loads((self.root / 'last-install.json').read_text())
        self.assertEqual((last['candidate'], last['sha256']), ('candidate.app', 'hash'))
        self.assertEqual(last['result'], {'ok': False, 'installed': True, 'error': reason})
        self.assertEqual(json.loads(pending.read_text())['error'], reason)

    def test_a_draft_check_failure_after_the_swap_is_recorded_and_kept(self):
        # A failed draft check surfaces as CalledProcessError, not GuardError; the next tick must not replace its cause.
        pending = self.root / 'pending.json'
        hook.save(pending, {'candidate': 'candidate.app', 'sha256': 'hash', 'extension': 'ext', 'previous': 'old'})
        hashes = iter(['old', 'hash'])
        failure = subprocess.CalledProcessError(1, ['draft-preservation.py'], '', 'Draft contents changed')
        with patch.object(sys, 'argv', ['idle_install.py', 'poll']), patch.object(hook, 'STATE', self.root), \
             patch.object(hook, 'require_idle'), patch.object(hook.install, 'bundle_hash', side_effect=lambda app: next(hashes)), \
             patch.object(hook.install, 'install', side_effect=failure):
            with self.assertRaises(subprocess.CalledProcessError):
                hook.main()
        last = json.loads((self.root / 'last-install.json').read_text())
        self.assertEqual(last['sha256'], 'hash')
        self.assertEqual(last['result'], {'ok': False, 'installed': True, 'error': str(failure)})
        self.assertEqual(json.loads(pending.read_text())['error'], str(failure))
        with patch.object(sys, 'argv', ['idle_install.py', 'poll']), patch.object(hook, 'STATE', self.root), \
             patch.object(hook, 'require_idle'), patch.object(hook.install, 'bundle_hash', return_value='hash'):
            hook.main()
        self.assertEqual(json.loads(pending.read_text())['error'], str(failure))

    def test_a_tick_that_finds_the_release_already_in_place_records_it_installed(self):
        # The process died after the swap, before anything was recorded.
        pending = self.root / 'pending.json'
        hook.save(pending, {'candidate': 'candidate.app', 'sha256': 'hash', 'extension': 'ext', 'previous': 'old'})
        with patch.object(sys, 'argv', ['idle_install.py', 'poll']), patch.object(hook, 'STATE', self.root), \
             patch.object(hook, 'require_idle'), patch.object(hook.install, 'bundle_hash', return_value='hash'), \
             patch.object(hook.install, 'install') as install:
            with self.assertRaises(hook.install.GuardError):
                hook.main()
        install.assert_not_called()
        last = json.loads((self.root / 'last-install.json').read_text())
        self.assertEqual(last['sha256'], 'hash')
        self.assertTrue(last['result']['installed'])
        self.assertFalse(last['result']['ok'])
        self.assertNotIn('Daily bundle changed', json.loads(pending.read_text())['error'])

    def test_a_client_with_no_window_waits(self):
        pending = self.root / 'pending.json'
        hook.save(pending, {'candidate': 'candidate.app', 'sha256': 'hash', 'extension': 'ext', 'previous': 'old'})
        reason = 'Client has no open window; waiting for one so its workspace can be checked'
        with patch.object(sys, 'argv', ['idle_install.py', 'poll']), patch.object(hook, 'STATE', self.root), \
             patch.object(hook, 'require_idle'), patch.object(hook.install, 'bundle_hash', return_value='old'), \
             patch.object(hook.install, 'install', side_effect=hook.install.GuardError(reason)):
            hook.main()
        queued = json.loads(pending.read_text())
        self.assertNotIn('error', queued)
        self.assertEqual(queued['waiting'], reason)

    def test_failure_before_the_swap_leaves_last_install_alone(self):
        pending = self.root / 'pending.json'
        job = {'candidate': 'candidate.app', 'sha256': 'hash', 'extension': 'ext', 'previous': 'old'}
        hook.save(pending, job)
        with patch.object(sys, 'argv', ['idle_install.py', 'poll']), patch.object(hook, 'STATE', self.root), \
             patch.object(hook, 'require_idle'), patch.object(hook.install, 'bundle_hash', return_value='old'), \
             patch.object(hook.install, 'install', side_effect=hook.install.GuardError('Candidate identity does not match')):
            with self.assertRaises(hook.install.GuardError):
                hook.main()
        self.assertFalse((self.root / 'last-install.json').exists())

    def test_unverified_open_client_waits_for_a_safe_install(self):
        pending = self.root / 'pending.json'
        job = {'candidate': 'candidate.app', 'sha256': 'hash', 'extension': 'ext', 'previous': 'old'}
        hook.save(pending, job)
        reason = 'The daily client must use the verified 19342 debugging endpoint for preservation checks'
        with patch.object(sys, 'argv', ['idle_install.py', 'poll']), patch.object(hook, 'STATE', self.root), \
             patch.object(hook, 'require_idle'), patch.object(hook.install, 'bundle_hash', return_value='old'), \
             patch.object(hook.install, 'install', side_effect=hook.install.GuardError(reason)):
            hook.main()
        queued = json.loads(pending.read_text())
        self.assertNotIn('error', queued)
        self.assertEqual(queued['waiting'], 'Waiting for Library Code to quit so its workspace can be preserved.')

    def test_closed_app_install_leaves_running_chats_untouched(self):
        pending = self.root / 'pending.json'
        job = {'candidate': 'candidate.app', 'sha256': 'hash', 'extension': 'ext',
               'previous': 'old', 'when_app_closed': True}
        hook.save(pending, job)
        self.runs['runs'] = [{'status': 'running'}]
        with patch.object(hook, 'STATE', self.root), \
             patch.object(hook, 'require_idle') as idle, \
             patch.object(hook, 'refresh_backend') as refresh, \
             patch.object(hook.install, 'processes', return_value={}), \
             patch.object(hook.install, 'client_processes', side_effect=[[123], []]), \
             patch.object(hook.install, 'bundle_hash', return_value='old'), \
             patch.object(hook.install, 'install', return_value={'ok': True}) as install:
            hook.poll(job, pending)
            self.assertIn('Waiting for Library Code to quit', json.loads(pending.read_text())['waiting'])
            install.assert_not_called()
            hook.poll(job, pending)
            self.assertFalse(install.call_args.kwargs['restart'])
            self.assertIs(install.call_args.kwargs['before_replace'], hook.require_closed_client)
            self.assertFalse(pending.exists())
            idle.assert_not_called()
            refresh.assert_not_called()

    def test_hosted_runs_survive_a_restart_and_do_not_block(self):
        self.hosted_run()
        self.live['sessions'] = [{'alive': True, 'live_status': 'waiting', 'process_only': True}]
        hook.require_idle()

    def test_runs_a_restart_would_interrupt_defer(self):
        for broken in ('direct child', 'ssh', 'other pid', 'unknown identity'):
            with self.subTest(broken):
                self.setUp()
                run = self.hosted_run()
                if broken == 'direct child':
                    del run['process_host']
                elif broken == 'ssh':
                    run['process_transport'] = 'ssh'
                elif broken == 'other pid':
                    run['process_pid'] = 1
                else:
                    self.observed.return_value = {'state': 'unknown'}
                (self.root / 'r1' / 'run.json').write_text(json.dumps(run))
                with self.assertRaisesRegex(hook.Busy, 'r1'):
                    hook.require_idle()

    def test_backend_child_provider_that_is_not_a_run_host_defers(self):
        self.hosted_run()
        self.children.append((776, '/usr/bin/ssh'))
        hook.require_idle()
        self.children.append((777, '/Users/example/.local/bin/claude'))
        with self.assertRaisesRegex(hook.Busy, '777'):
            hook.require_idle()

    def test_restart_verifies_each_hosted_run_reattached(self):
        run = self.hosted_run()
        pending = self.root / 'pending.json'
        job = {'backend': 'tested'}
        after = dict(run)
        with patch.object(hook, 'backend_hash', return_value='tested'), \
             patch.object(hook, 'require_idle'), \
             patch.object(hook, 'backend_pid', side_effect=[11, 12, 11, 12]), \
             patch.object(hook.subprocess, 'run'), \
             patch.object(hook, 'api', side_effect=lambda route: {'run': after} if route.startswith('run?') else self.runs):
            hook.refresh_backend(job, pending)
            self.assertTrue(json.loads(pending.read_text())['backend_ready'])
            job = {'backend': 'tested'}
            after.update(status='interrupted', recovery_blocked=True)
            with self.assertRaisesRegex(hook.install.GuardError, 'r1'):
                hook.refresh_backend(job, pending)


if __name__ == '__main__':
    unittest.main()
