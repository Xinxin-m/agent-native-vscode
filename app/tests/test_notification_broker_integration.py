import io
import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import broker
import notifications


class SyntheticProvider:
    def __init__(self):
        self.stdin = io.StringIO()

    def poll(self):
        return None


class NotificationBrokerIntegration(unittest.TestCase):
    def test_allow_deny_and_stale_repeat(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = broker.RunStore(tmp)
            controller = broker.Broker(store)
            path = str(Path(tmp) / 'notices.json')
            empty = ([], {})
            patches = [patch.object(broker, 'instance', return_value=controller),
                       patch.object(notifications, '_path', return_value=path),
                       patch.object(notifications, '_account_rows', return_value=[]),
                       patch.object(notifications, '_chat_title', return_value='Test chat'),
                       patch.object(notifications, '_monitor_items', return_value=empty),
                       patch.object(notifications, '_app_items', return_value=empty),
                       patch.object(notifications, '_needs_items', return_value=empty),
                       patch.object(notifications, '_daily_items', return_value=empty),
                       patch.object(notifications, '_waiting_items', return_value=empty)]
            for p in patches:
                p.start()
                self.addCleanup(p.stop)
            for provider, choice, decision in [('codex', 'Allow', 'accept'), ('codex', 'Deny', 'decline'),
                                               ('claude', 'Allow', 'allow'), ('claude', 'Deny', 'deny')]:
                with self.subTest(provider=provider, choice=choice):
                    run = store.create({'provider': provider, 'key': provider + '-synthetic'})
                    rid = run['id']
                    store.update(rid, status='running')
                    proc = SyntheticProvider()
                    controller.active[rid] = {'protocol': 'app-server' if provider == 'codex' else 'claude-stream', 'proc': proc,
                        'send_lock': threading.Lock(), 'stop': True,
                        'pending_requests': {'17': {'kind': 'approval', 'native_id': 17}}}
                    store.emit(rid, 'approval', {'request_id': '17', 'command': 'synthetic',
                                                'availableDecisions': ['accept', 'decline']})
                    item_id = f'broker:{rid}:17'
                    self.assertEqual([row['id'] for row in notifications.feed()['items'] if row['state'] == 'open'], [item_id])
                    reply = notifications.act({'id': item_id, 'action': 'answer', 'choice': choice})
                    self.assertTrue(reply['ok'])
                    wire = json.loads(proc.stdin.getvalue())
                    if provider == 'codex':
                        self.assertEqual(wire, {'id': 17, 'result': {'decision': decision}})
                    else:
                        self.assertEqual(wire['type'], 'control_response')
                        self.assertEqual(wire['response']['request_id'], 17)
                        self.assertEqual(wire['response']['response']['behavior'], decision)
                    self.assertEqual(controller.attention()['items'], [])
                    self.assertIn('request_resolved', [event['event'] for event in store.events(rid)])
                    stale, status = notifications.act({'id': item_id, 'action': 'answer', 'choice': choice})
                    self.assertEqual((status, stale['code']), (409, 'item_closed'))
                    self.assertFalse(stale['ok'])
                    self.assertEqual(len(proc.stdin.getvalue().splitlines()), 1)
                    del controller.active[rid]
