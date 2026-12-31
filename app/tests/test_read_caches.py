"""Request paths that must not parse big files or touch the filesystem per item."""
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import automation
import json_cache
import session_lineage


def write(path, value):
    tmp = str(path) + '.tmp'
    with open(tmp, 'w') as fh:
        json.dump(value, fh)
    os.replace(tmp, path)


def wait_for(predicate, timeout=5):
    end = time.time() + timeout
    while time.time() < end:
        if predicate():
            return True
        time.sleep(.01)
    return False


class JsonCacheTests(unittest.TestCase):
    def test_changed_file_is_served_stale_once_then_refreshed_in_background(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'index.json')
            write(path, {'a': 1})
            first = json_cache.latest(path, {})
            self.assertIs(json_cache.latest(path, {}), first)
            write(path, {'a': 1, 'b': 2})
            os.utime(path, ns=(1, 1))  # a different stamp even on coarse clocks
            self.assertIs(json_cache.latest(path, {}), first, 'a click never waits for the re-parse')
            self.assertTrue(wait_for(lambda: json_cache.latest(path, {}) == {'a': 1, 'b': 2}))

    def test_missing_file_returns_default(self):
        self.assertEqual(json_cache.latest('/nonexistent/index.json', {'x': 1}), {'x': 1})

    def test_a_chat_indexed_a_moment_ago_is_found_on_the_first_ask(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'index.json'
            path.write_text('{"a": 1}')
            json_cache.latest(path, {})
            path.write_text('{"a": 1, "new": 2}')
            self.assertEqual(json_cache.with_key(path, 'new')['new'], 2)

    def test_a_chat_is_found_when_the_background_read_ends_first(self):
        class Finished(threading.Thread):
            def start(self):
                super().start()
                self.join()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'index.json'
            path.write_text('{"a": 1}')
            json_cache.latest(path, {})
            path.write_text('{"a": 1, "new": 2}')
            with patch.object(json_cache.threading, 'Thread', Finished):
                self.assertEqual(json_cache.with_key(path, 'new')['new'], 2)

    def test_only_changed_chats_are_parsed_again_in_either_layout(self):
        rows = {f'claude-{n}': {'text': 'a "b"\n },\n "x": {', 'n': [{'deep': {}}]} for n in range(5)}
        by_line = '{\n' + ',\n'.join(json.dumps(k) + ': ' + json.dumps(v) for k, v in rows.items()) + '\n}'
        for text in (by_line, json.dumps(rows, indent=1)):
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / 'index.json'
                path.write_text(text)
                before = json_cache.current(path, {})
                self.assertEqual(before, rows)
                path.write_text(text.replace('"text"', '"changed"', 1))
                with patch.object(json_cache.json, 'loads', wraps=json.loads) as loads:
                    after = json_cache.current(path, {})
                self.assertEqual(loads.call_count, 1)
                self.assertEqual(after, json.loads(path.read_text()))
                self.assertIs(after['claude-4'], before['claude-4'])

    def test_callers_during_one_read_share_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'index.json'
            path.write_text('{"a": 1}')
            real, reads = json_cache._read, []

            def slow(name):
                reads.append(name)
                time.sleep(.2)
                return real(name)
            with patch.object(json_cache, '_read', side_effect=slow):
                got = []
                threads = [threading.Thread(target=lambda: got.append(json_cache.current(path, {}))) for _ in range(6)]
                [t.start() for t in threads]
                [t.join(5) for t in threads]
            self.assertEqual((len(reads), got), (1, [{'a': 1}] * 6))

    def test_asking_for_a_known_chat_does_not_wait_for_a_rewritten_index(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'index.json'
            path.write_text('{"a": 1}')
            json_cache.latest(path, {})
            path.write_text('{"a": 2, "b": 3}')
            self.assertEqual(json_cache.with_key(path, 'a')['a'], 1)

    def test_an_unreadable_index_answers_with_the_last_good_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'index.json'
            path.write_text('{"a": 1}')
            json_cache.latest(path, {})
            path.write_text('{"a": 1, "b"')
            self.assertEqual(json_cache.with_key(path, 'b'), {'a': 1})


class SessionTreeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        index = {'root': {'id': 'root', 'source': 'codex', 'cwd': '/w'}}
        for n in range(40):
            index[f'child{n}'] = {'id': f'child{n}', 'source': 'codex', 'cwd': '/w', 'parent_key': 'root'}
        write(self.data / 'index.json', index)
        write(self.data / 'projects.json', {'assignments': {'root': 'p'}})
        patcher = patch.object(session_lineage, 'DATA', str(self.data))
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_tree_does_not_wait_for_resume_checks_and_fills_them_later(self):
        gate = threading.Event()

        def slow(meta):
            gate.wait(5)
            return {'native_resumable': False, 'resume_reason': 'checked'}
        with patch.object(session_lineage, 'resume_availability', side_effect=slow):
            start = time.perf_counter()
            tree = session_lineage.session_tree(None, {'key': 'child3'}, None)
            self.assertLess(time.perf_counter() - start, 1)
            self.assertEqual(len(tree['nodes']), 41)
            self.assertEqual({n['project_id'] for n in tree['nodes']}, {'p'})
            self.assertFalse(any('native_resumable' in n for n in tree['nodes']))
            gate.set()
            self.assertTrue(wait_for(lambda: all(n.get('native_resumable') is False for n in
                                                 session_lineage.session_tree(None, {'key': 'root'}, None)['nodes'])))

    def test_unchanged_files_are_not_parsed_again(self):
        session_lineage.session_tree(None, {'key': 'root'}, None)
        with patch.object(json_cache, '_parse', side_effect=AssertionError('parsed again')):
            self.assertEqual(len(session_lineage.session_tree(None, {'key': 'child0'}, None)['nodes']), 41)

    def test_the_shared_index_is_not_edited(self):
        path = self.data / 'index.json'
        session_lineage.session_tree(None, {'key': 'root'}, None)
        self.assertEqual(json_cache.current(path, {}), json.loads(path.read_text()))

    def test_new_key_rebuilds_at_once(self):
        session_lineage.session_tree(None, {'key': 'root'}, None)
        index = json.loads((self.data / 'index.json').read_text())
        index['fresh'] = {'id': 'fresh', 'source': 'claude', 'cwd': '/w'}
        write(self.data / 'index.json', index)
        self.assertEqual(session_lineage.session_tree(None, {'key': 'fresh'}, None)['root_key'], 'fresh')

    def test_a_slow_build_answers_from_the_held_tree_and_the_newer_one_follows(self):
        session_lineage.session_tree(None, {'key': 'root'}, None)
        index = json.loads((self.data / 'index.json').read_text())
        index['late'] = {'id': 'late', 'source': 'codex', 'cwd': '/w', 'parent_key': 'root'}
        write(self.data / 'index.json', index)
        gate, builds = threading.Event(), []

        def slow(data):
            builds.append(data)
            gate.wait(5)
            return {}
        with patch('sidebar.failed_runs', side_effect=slow):
            for _ in range(3):
                start = time.perf_counter()
                tree = session_lineage.session_tree(None, {'key': 'root'}, None)
                self.assertLess(time.perf_counter() - start, 1)
                self.assertTrue(tree['refreshing'])
                self.assertEqual(len(tree['nodes']), 41)
            self.assertEqual(len(builds), 1, 'waiting requests share one build')
            gate.set()
            self.assertTrue(wait_for(lambda: len(session_lineage.session_tree(None, {'key': 'root'}, None)['nodes']) == 42))
        self.assertTrue(wait_for(lambda: 'refreshing' not in session_lineage.session_tree(None, {'key': 'root'}, None)))

    def test_a_stuck_build_stops_the_held_tree_from_being_served(self):
        session_lineage.session_tree(None, {'key': 'root'}, None)
        gate, answers = threading.Event(), []
        with patch('sidebar.failed_runs', side_effect=lambda data: gate.wait(5) and {}), \
                patch.object(session_lineage, 'TREE_STUCK', .2):
            self.assertTrue(session_lineage.session_tree(None, {'key': 'root'}, None)['refreshing'])
            time.sleep(.25)
            late = threading.Thread(target=lambda: answers.append(session_lineage.session_tree(None, {'key': 'root'}, None)))
            late.start()
            late.join(.3)
            self.assertEqual(answers, [], 'waits for the build')
            gate.set()
            late.join(5)
        self.assertNotIn('refreshing', answers[0])

    def test_a_failed_build_is_reported_and_never_hidden_by_the_held_tree(self):
        session_lineage.session_tree(None, {'key': 'root'}, None)
        with patch('sidebar.failed_runs', side_effect=RuntimeError('broken')):
            def broken():
                try:
                    session_lineage.session_tree(None, {'key': 'root'}, None)
                except RuntimeError:
                    return True
            self.assertTrue(wait_for(broken))
        self.assertEqual(len(session_lineage.session_tree(None, {'key': 'root'}, None)['nodes']), 41)

    def test_a_thread_that_cannot_start_does_not_block_later_refreshes(self):
        session_lineage.session_tree(None, {'key': 'root'}, None)
        with patch.object(session_lineage.threading, 'Thread', side_effect=RuntimeError("can't start new thread")):
            with self.assertRaises(RuntimeError):
                session_lineage.session_tree(None, {'key': 'root'}, None)
        self.assertTrue(wait_for(lambda: 'refreshing' not in session_lineage.session_tree(None, {'key': 'root'}, None)))


class AutomationPrefixTests(unittest.TestCase):
    def test_config_is_checked_at_most_once_a_second_across_many_chats(self):
        real, calls = os.stat, []

        def counted(path, *args, **kwargs):
            calls.append(path)
            return real(path, *args, **kwargs)
        automation.prefixes()
        with patch.object(automation.os, 'stat', side_effect=counted):
            for _ in range(5000):
                automation.automation_kind({'first_prompt': 'hello'})
        self.assertLessEqual(len(calls), 1)


if __name__ == '__main__':
    unittest.main()
