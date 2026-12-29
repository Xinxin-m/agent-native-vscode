"""Flag replaces star (2026-12-03): chats stored under "starred" read as flagged, flag/unflag persist, list and detail agree."""
import http.client
import json
import sys
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import server
from test_latency_caches import chat, write


class FlagTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        files = {name: str(self.dir / (name + '.json')) for name in server.FILES}
        write(files['index'], {'claude-a': chat('claude-a'), 'claude-b': chat('claude-b')})
        write(files['projects'], {'projects': [], 'assignments': {}})
        write(files['config'], {'port': 1, 'sidebar_list': 'starred'})
        write(files['flags'], {'archived': [], 'starred': ['claude-a'], 'titles': {}})
        chats = self.dir / 'chats'
        chats.mkdir()
        for key in ('claude-a', 'claude-b'):
            write(chats / (key + '.json'), {'key': key, 'turns': [{'role': 'user', 'text': 'hello'}]})
        for patcher in (patch.dict(server.FILES, files), patch.object(server, 'CHATS', str(chats)),
                        patch.object(server, 'CODEX_MODELS_CACHE', str(self.dir / 'none')),
                        patch.object(server, '_STATE', {})):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.files = files
        httpd = ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        self.port = httpd.server_port

    def call(self, method, path, body=None):
        client = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        client.request(method, path, json.dumps(body) if body is not None else None, {'Content-Type': 'application/json'})
        response = client.getresponse()
        result = json.loads(response.read())
        client.close()
        return response.status, result

    def flagged_in_list(self):
        state = self.call('GET', '/api/state')[1]
        return {row['key'] for row in state['chats'] if row['flagged']}

    def assert_detail(self, key, expected):
        # /api/chat reads chat_flags.json through json_cache, which re-reads a changed file in the background.
        for _ in range(40):
            if self.call('GET', '/api/chat?key=' + key)[1]['flagged'] == expected:
                return
            time.sleep(0.05)
        self.fail('%s detail never showed flagged=%s' % (key, expected))

    def test_starred_chats_read_as_flagged_and_star_is_gone(self):
        state = self.call('GET', '/api/state')[1]
        self.assertEqual(self.flagged_in_list(), {'claude-a'})
        self.assertTrue(all('starred' not in row for row in state['chats']))
        self.assertEqual(state['config']['sidebar_list'], 'flagged')
        self.assert_detail('claude-a', True)
        self.assert_detail('claude-b', False)

    def test_flag_and_unflag_persist_in_list_and_detail(self):
        self.assert_detail('claude-b', False)
        self.assertEqual(self.call('POST', '/api/chat_state', {'action': 'flag', 'keys': ['claude-b']})[0], 200)
        self.assertEqual(self.flagged_in_list(), {'claude-a', 'claude-b'})
        self.assert_detail('claude-b', True)
        self.assertEqual(self.call('POST', '/api/chat_state', {'action': 'unflag', 'key': 'claude-a'})[0], 200)
        self.assertEqual(self.flagged_in_list(), {'claude-b'})
        self.assert_detail('claude-a', False)
        stored = json.load(open(self.files['flags']))
        self.assertEqual(stored['starred'], ['claude-b'])
        self.assertEqual(stored['titles'], {})

    def test_older_clients_star_actions_still_flag(self):
        self.call('POST', '/api/chat_state', {'action': 'unstar', 'key': 'claude-a'})
        self.call('POST', '/api/chat_state', {'action': 'star', 'key': 'claude-b'})
        self.assertEqual(self.flagged_in_list(), {'claude-b'})

    def test_flagged_sidebar_list_is_saved(self):
        self.assertEqual(self.call('POST', '/api/config', {'sidebar_list': 'flagged'})[0], 200)
        self.assertEqual(self.call('GET', '/api/state')[1]['config']['sidebar_list'], 'flagged')

    def test_default_permissions_are_saved_per_provider_and_checked(self):
        saved = lambda: self.call('GET', '/api/state')[1]['config'].get('default_permissions')
        self.assertIsNone(saved())
        self.assertEqual(self.call('POST', '/api/config', {'default_permissions': {'claude': 'auto'}})[0], 200)
        self.assertEqual(self.call('POST', '/api/config', {'default_permissions': {'codex': 'full'}})[0], 200)
        self.assertEqual(saved(), {'claude': 'auto', 'codex': 'full'})
        for wrong in ({'codex': 'plan'}, {'other': 'ask'}, {'claude': ['auto']}):
            self.assertNotEqual(self.call('POST', '/api/config', {'default_permissions': wrong})[0], 200)
        self.call('POST', '/api/config', {'default_permissions': {'codex': ''}})
        self.assertEqual(saved(), {'claude': 'auto'})

    def test_saved_remote_control_list_falls_back_to_recent(self):
        config = json.load(open(self.files['config']))
        json.dump(dict(config, sidebar_list='remote'), open(self.files['config'], 'w'))
        self.assertEqual(self.call('GET', '/api/state')[1]['config']['sidebar_list'], 'recent')
        self.call('POST', '/api/config', {'sidebar_list': 'remote'})
        self.assertNotEqual(self.call('GET', '/api/state')[1]['config']['sidebar_list'], 'remote')


if __name__ == '__main__':
    unittest.main()
