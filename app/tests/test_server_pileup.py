"""The 2026-12-31 pile-up: one slow lock holder stopped the chat list and every read waiting behind it."""
import contextlib
import http.client
import json
import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import broker
import server
import thread_report
from test_latency_caches import chat, write
from test_read_caches import wait_for


class HeldLockTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.obj = broker.Broker(broker.RunStore(tmp.name))
        self.run_id = self.obj.store.create({'provider': 'claude', 'host_id': 'mac', 'key': 'claude-a'})['id']
        self.obj.store.update(self.run_id, status='running')
        self.ctrl = {'control_lock': threading.RLock(), 'pending_requests': {'7': {'kind': 'approval'}}}
        self.obj.active[self.run_id] = self.ctrl
        self.obj.store.emit(self.run_id, 'approval', {'request_id': '7'})

    def answers(self, fn):
        """fn's result from another thread, or None when it is still waiting after 2 s."""
        out = []
        threading.Thread(target=lambda: out.append(fn()), daemon=True).start()
        end = time.monotonic() + 2
        while not out and time.monotonic() < end:
            time.sleep(.01)
        return out[0] if out else None

    def test_attention_does_not_wait_for_a_busy_run(self):
        with self.ctrl['control_lock']:
            value = self.answers(self.obj.attention)
        self.assertEqual([i['request_id'] for i in (value or {}).get('items', [])], ['7'])

    def test_attention_and_queue_do_not_wait_for_a_host_that_is_slow_to_start(self):
        reached, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)

        def launch(spec):
            reached.set()
            release.wait(10)
            raise ValueError('host did not answer')

        def start():
            try:
                self.obj.start({'provider': 'claude', 'host_id': 'sc', 'cwd': '/tmp', 'message': 'hi'})
            except ValueError:
                pass
        with patch.object(self.obj, '_launch', side_effect=launch):
            threading.Thread(target=start, daemon=True).start()
            self.assertTrue(reached.wait(5))
            self.assertIsNotNone(self.answers(self.obj.attention))
            self.assertIsNotNone(self.answers(lambda: self.obj._queue_target('claude-a')))

    def test_one_request_sent_twice_during_a_slow_start_makes_one_run(self):
        both = threading.Barrier(2)

        def launch(spec):
            both.wait(5)
            return {'protocol': 'claude-stream', 'env': {}}
        spec = {'provider': 'claude', 'host_id': 'mac', 'cwd': '/tmp', 'message': 'hi', 'request_id': 'r1'}
        runs = []
        with patch.object(self.obj, '_launch', side_effect=launch), patch.object(self.obj, '_work'), \
                patch.object(self.obj, '_reject_live_resume') as busy:
            threads = [threading.Thread(target=lambda: runs.append(self.obj.start(dict(spec)))) for _ in range(2)]
            [t.start() for t in threads]
            [t.join(10) for t in threads]
        self.assertEqual(len(runs), 2)
        self.assertEqual(runs[0]['id'], runs[1]['id'])
        self.assertEqual(busy.call_count, 1)  # the repeat never sees its own run as "Claude is busy"

    def test_copying_every_run_does_not_hold_the_store_lock(self):
        real, held = broker.copy.deepcopy, []

        def deepcopy(value, *memo):
            if isinstance(value, list):
                held.append(self.answers(lambda: self.obj.store.find_request('none') or 'free') != 'free')
            return real(value, *memo)
        with patch.object(broker.copy, 'deepcopy', side_effect=deepcopy):
            self.obj.store.list()
        self.assertEqual(held, [False])

    def test_sending_never_copies_every_run(self):
        with patch.object(self.obj.store, 'list', side_effect=AssertionError('copied every run')), \
                patch.object(self.obj, '_launch', return_value={'protocol': 'claude-stream', 'env': {}}), \
                patch.object(self.obj, '_work'), patch.object(self.obj, '_reject_live_resume'), \
                patch.object(broker, 'instance', return_value=self.obj):
            body = {'message': 'hi', 'provider': 'claude', 'host_id': 'mac', 'new': {'tool': 'claude', 'cwd': '/tmp', 'host_id': 'mac'}}
            self.assertTrue(broker.create_run(None, {}, dict(body, request_id='r1'))['ok'])
            self.obj.idle_compactions()
            blocked = self.obj.store.create({'provider': 'claude', 'host_id': 'mac', 'cwd': '/w', 'session_id': 's'})['id']
            self.obj.store.update(blocked, status='interrupted', recovery_blocked=True, process_pid=os.getpid())
            with self.assertRaisesRegex(ValueError, 'Recovery blocked|recovery blocked'):
                self.obj._check_recovery({'provider': 'claude', 'host_id': 'mac', 'cwd': '/w', 'session_id': 's'})

    def test_provider_output_is_read_when_it_is_written(self):
        folder = Path(self.obj.store.root)
        (folder / 'out.jsonl').write_text('')

        class Host:
            dir, offset = folder, 0
            poll = staticmethod(lambda: None)
            stderr_tail = staticmethod(lambda *a: '')
        got, waits, real = [], [], broker.output_wait

        @contextlib.contextmanager
        def counted(out):
            with real(out) as wait:
                yield lambda seconds: (waits.append(1), wait(10))  # only a write can end the wait in time
        ctrl = {}

        def follow():
            for line in self.obj._hosted_lines(Host, ctrl, [], lambda: None):
                got.append((line, time.time()))
                ctrl['stop'] = len(got) == 20
        with patch.object(broker, 'output_wait', counted):
            reader = threading.Thread(target=follow, daemon=True)
            reader.start()
            with open(folder / 'out.jsonl', 'a') as out:
                for n in range(20):
                    time.sleep(.01)
                    out.write(f'{n} {time.time()}\n')
                    out.flush()
            reader.join(5)
        self.assertEqual([int(line.split()[0]) for line, _ in got], list(range(20)))
        self.assertLessEqual(len(waits), 45, 'one wake-up per write, no spinning')

    def test_rows_already_read_do_not_change_with_a_later_plan(self):
        self.obj.store.emit(self.run_id, 'task_plan', {'tasks': [{'text': 'one'}], 'turn_id': 't1'})
        row = self.obj.store.rows(task_history=True)[0]
        self.obj.store.emit(self.run_id, 'task_plan', {'tasks': [{'text': 'two'}], 'turn_id': 't2'})
        self.assertEqual(list(row['task_plan_history']), ['t1'])
        self.assertEqual(list(self.obj.store.rows(task_history=True)[0]['task_plan_history']), ['t1', 't2'])


class ReadLimitTests(unittest.TestCase):
    def setUp(self):
        self.release = threading.Event()
        self.waiting = threading.Semaphore(0)

        def slow(req, query, body):
            self.waiting.release()
            self.release.wait(10)
            return {'ok': True}
        tmp = tempfile.NamedTemporaryFile()
        self.addCleanup(tmp.close)
        for target in (patch.object(server, '_READ_SLOTS', threading.BoundedSemaphore(2)),
                       patch.object(server, 'revision_payload', return_value={'revision': 'r'}),
                       patch.dict(server.PLUGIN_ROUTES, {('GET', '/api/slow'): slow, ('POST', '/api/write'): lambda *a: {'ok': True}}),
                       patch.object(thread_report, '_log', open(tmp.name, 'a+')),
                       patch.object(thread_report, '_last', [float('-inf')])):
            target.start()
            self.addCleanup(target.stop)
        self.httpd = server.Server(('127.0.0.1', 0), server.Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        self.addCleanup(self.release.set)

    def ask(self, path, body=None):
        c = http.client.HTTPConnection('127.0.0.1', self.httpd.server_port, timeout=5)
        c.request('POST' if body else 'GET', path, body, {'Content-Type': 'application/json'} if body else {})
        r = c.getresponse()
        value = r.status, json.loads(r.read())
        c.close()
        return value

    def test_a_full_server_says_busy_and_names_the_wait_but_still_takes_writes(self):
        for _ in range(2):
            threading.Thread(target=self.ask, args=('/api/slow',), daemon=True).start()
        for _ in range(2):
            self.assertTrue(self.waiting.acquire(timeout=5))
        status, value = self.ask('/api/slow')
        self.assertEqual((status, value['code']), (503, 'server_busy'))
        self.assertEqual(self.ask('/api/revision')[0], 200)
        self.assertEqual(self.ask('/api/write', '{}')[0], 200)
        thread_report._log.seek(0)
        text = thread_report._log.read()
        self.assertRegex(text, r'\n   2 threading\.py:\d+ wait < .*test_server_pileup\.py:\d+ slow')
        self.release.set()
        end = time.monotonic() + 5
        while self.ask('/api/slow')[0] != 200:
            self.assertLess(time.monotonic(), end)


class OwnActionTests(unittest.TestCase):
    """The index changes all the time and may show late; what she does herself never may."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        (self.dir / 'chats').mkdir()
        self.files = {name: str(self.dir / os.path.basename(path)) for name, path in server.FILES.items()}
        self.transcript = self.dir / 'a.jsonl'
        self.transcript.write_text('{}')
        self.index = {'claude-a': dict(chat('claude-a'), file=str(self.transcript)), 'claude-b': chat('claude-b')}
        write(self.files['index'], self.index)
        write(self.files['projects'], {'projects': [{'id': 'p', 'name': 'P', 'pinned': True}], 'assignments': {}})
        write(self.files['config'], {'port': 1})
        self.builds, real = [], server.build_state

        def slow():
            self.builds.append(threading.current_thread().name)
            value = real()
            time.sleep(.15)
            return value
        for p in (patch.dict(server.FILES, self.files), patch.object(server, 'DATA', str(self.dir)),
                  patch.object(server, 'CHATS', str(self.dir / 'chats')), patch.object(server, 'CODEX_MODELS_CACHE', str(self.dir / 'none')),
                  patch.object(server, '_STATE', {}), patch.object(server, '_DELETED', {}), patch.object(server, 'build_state', slow)):
            p.start()
            self.addCleanup(p.stop)
        self.httpd = server.Server(('127.0.0.1', 0), server.Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        self.rows()
        self.rows()  # the first build creates seen.json, which is one of its inputs
        stop = threading.Event()

        def indexing():  # what live_refresh does while a chat is active
            n = 0
            while not stop.wait(.02):
                n += 1
                index = json.loads(Path(self.files['index']).read_text())
                if 'claude-b' in index:
                    index['claude-b']['ts_last'] = f'2026-11-15T10:{n // 60 % 60:02d}:{n % 60:02d}Z'
                with server.LOCK:
                    if index.keys() == json.loads(Path(self.files['index']).read_text()).keys():
                        write(self.files['index'], index)
        writer = threading.Thread(target=indexing, daemon=True)
        writer.start()
        self.addCleanup(writer.join, 5)
        self.addCleanup(stop.set)

    def ask(self, path, body=None):
        c = http.client.HTTPConnection('127.0.0.1', self.httpd.server_port, timeout=10)
        c.request('POST' if body else 'GET', path, json.dumps(body) if body else None, {'Content-Type': 'application/json'} if body else {})
        r = c.getresponse()
        value = json.loads(r.read())
        c.close()
        self.assertEqual(r.status, 200, value)
        return value

    def rows(self):
        state = self.ask('/api/state')
        return {row['key']: row for row in state['chats']}

    def test_rename_archive_flag_and_move_show_in_the_next_list(self):
        for n in range(3):
            self.ask('/api/chat_state', {'action': 'rename', 'key': 'claude-a', 'title': f'Mine {n}'})
            self.assertEqual(self.rows()['claude-a']['title'], f'Mine {n}')
            for action, field, value in (('archive', 'archived', True), ('unarchive', 'archived', False),
                                         ('flag', 'flagged', True), ('unflag', 'flagged', False)):
                self.ask('/api/chat_state', {'action': action, 'key': 'claude-a'})
                self.assertIs(self.rows()['claude-a'][field], value, action)
            for project in ('p', None):
                self.ask('/api/assign', {'key': 'claude-a', 'project': project})
                self.assertEqual(self.rows()['claude-a']['project_id'], project or '')

    def test_a_deleted_chat_is_gone_at_once_and_stays_gone_when_an_index_writer_puts_it_back(self):
        self.ask('/api/delete_chat', {'key': 'claude-a'})
        self.assertEqual(set(self.rows()), {'claude-b'})
        write(self.files['index'], self.index)  # a writer that read the index before the delete
        (self.dir / 'chats/claude-a.json').write_text('{}')
        for _ in range(8):
            self.assertEqual(set(self.rows()), {'claude-b'})
            self.ask('/api/revision')
            time.sleep(.05)
        self.assertTrue(wait_for(lambda: self.ask('/api/revision') and 'claude-a' not in json.loads(Path(self.files['index']).read_text())))
        self.assertTrue(wait_for(lambda: not (self.dir / 'chats/claude-a.json').exists()))
        self.assertEqual(set(self.rows()), {'claude-b'})

    def test_a_delete_that_fails_halfway_still_hides_the_chat(self):
        with patch.object(server.projects_store, 'locked', side_effect=OSError('disk')):
            with self.assertRaises(OSError):
                server.delete_chat('claude-a')
        self.assertEqual(set(self.rows()), {'claude-b'})

    def test_waiting_callers_share_one_build_and_an_index_change_makes_nobody_wait(self):
        self.ask('/api/chat_state', {'action': 'rename', 'key': 'claude-a', 'title': 'Mine'})
        del self.builds[:]
        got = []
        threads = [threading.Thread(target=lambda: got.append(self.rows()['claude-a']['title'])) for _ in range(12)]
        [t.start() for t in threads]
        [t.join(10) for t in threads]
        self.assertEqual(got, ['Mine'] * 12)
        self.assertLessEqual(len(self.builds), 3)
        took = []
        for _ in range(20):
            start = time.perf_counter()
            self.rows()
            took.append(time.perf_counter() - start)
        self.assertLess(sorted(took)[10], .1, 'one build takes .15 s')

    def test_index_changes_keep_arriving(self):
        first = self.rows()['claude-b']['ts_last']
        self.assertTrue(wait_for(lambda: self.ask('/api/revision') and self.rows()['claude-b']['ts_last'] != first))

    def test_a_list_that_cannot_be_built_reports_the_error(self):
        with patch.object(server, 'build_state', side_effect=RuntimeError('boom')):
            self.assertTrue(wait_for(lambda: self.ask('/api/revision').get('error')))
            with self.assertRaises(RuntimeError):
                server.state_body()
        server._STATE_ERROR.clear()


if __name__ == '__main__':
    unittest.main()
