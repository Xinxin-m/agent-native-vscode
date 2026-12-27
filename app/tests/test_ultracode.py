import os
import sys
import tempfile
import threading
import types
from pathlib import Path
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import broker
import host_connector


def prepare(provider, **extra):
    body = {'message': 'hi', 'provider': provider, 'new': {'tool': provider, 'cwd': tempfile.gettempdir()}, **extra}
    return broker.prepare_run(body, {}, lambda key: {})


def argv(tool, **extra):
    with mock.patch.object(host_connector, 'resolve_local_account', return_value={'account_id': tool + '-default'}), \
         mock.patch.object(host_connector, 'local_profile', return_value=(tool + '-default', '/tmp', {'PATH': os.defpath})), \
         mock.patch.object(host_connector, '_session_exists', return_value=True), \
         mock.patch('clis.cli', return_value='/bin/sh'):
        return host_connector.local_launch(tool, tempfile.gettempdir(), protocol='claude-stream' if tool == 'claude' else 'app-server', **extra)['argv']


class Ultracode(unittest.TestCase):
    def test_only_claude_runs_carry_the_switch_and_only_when_it_is_on(self):
        self.assertIs(prepare('claude', ultracode=True, effort='high')['ultracode'], True)
        self.assertEqual(prepare('claude', ultracode=True, effort='high')['effort'], 'high')
        for spec in (prepare('claude'), prepare('claude', ultracode='yes'), prepare('codex', ultracode=True)):
            self.assertNotIn('ultracode', spec)

    def test_launch_adds_the_setting_and_keeps_the_chosen_effort(self):
        on = argv('claude', effort='max', ultracode=True)
        self.assertEqual(on[on.index('--effort') + 1], 'max')
        self.assertEqual(on[on.index('--settings') + 1], '{"ultracode": true}')
        self.assertNotIn('--settings', argv('claude', effort='max'))
        self.assertNotIn('--settings', argv('codex', ultracode=True))


class LiveSwitch(unittest.TestCase):
    def control(self, provider, enabled):
        sent, saved = [], {}
        run = {'id': 'r', 'provider': provider, 'status': 'running'}
        ctrl = {'protocol': 'claude-stream' if provider == 'claude' else 'app-server'}
        owner = types.SimpleNamespace(lock=threading.RLock(), active={'r': ctrl}, _send=lambda _ctrl, value: sent.append(value),
                                      store=types.SimpleNamespace(get=lambda rid: dict(run, **saved), update=lambda rid, **v: saved.update(v)))
        broker.Broker._control(owner, 'r', {'action': 'ultracode', 'enabled': enabled})
        return sent, saved

    def test_switching_during_a_run_reaches_the_live_session(self):
        for enabled in (True, False):
            sent, saved = self.control('claude', enabled)
            self.assertEqual(sent[0]['request'], {'subtype': 'apply_flag_settings', 'settings': {'ultracode': enabled}})
            self.assertIs(saved['ultracode'], enabled)
        with self.assertRaises(ValueError):
            self.control('codex', True)


if __name__ == '__main__':
    unittest.main()
