"""Open Command Center rows retire when another session finishes the same work, or when their session ends."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from task_management import Management

FIRST = 'claude-10000000-1000-1000-1000-100000000000'
LATER = 'codex-20000000-2000-2000-2000-200000000000'
OTHER = 'claude-30000000-3000-3000-3000-300000000000'


def ago(days):
    return (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()


def task(tid, session, status, days, **extra):
    return {'id': tid, 'title': 'Re-render the PDF', 'status': status, 'session_key': session, 'project_id': 'p',
            'session_title': 'Session ' + session[:6], 'updated_at': ago(days), 'source': 'turn-review', **extra}


class TaskRetirementTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.management = Management(Path(folder.name) / 'store.json', Path(folder.name) / 'curation.json')
        self.projects = {'projects': [{'id': 'p', 'name': 'P'}, {'id': 'q', 'name': 'Q'}]}

    def project(self, *rows, observed=()):
        return self.management.project({'tasks': list(rows), 'observed_sessions': list(observed)}, self.projects)

    def rows(self, result):
        return {row['id']: row for row in result['tasks']}

    def test_same_file_finished_later_in_the_same_thread_closes_the_open_row(self):
        result = self.rows(self.project(task('a', FIRST, 'doing', 2, path='/w/deck.pdf', thread_id='th'),
                                        task('b', LATER, 'done', 1, path='/w/deck.pdf', thread_id='th')))
        self.assertEqual(result['a']['status'], 'done')
        self.assertEqual(result['a']['superseded_by'], {'session_key': LATER, 'task_id': 'b'})
        self.assertEqual(result['a']['evidence'], 'Finished in session Session codex-')

    def test_same_registry_task_id_closes_the_open_row(self):
        result = self.rows(self.project(task('a', FIRST, 'todo', 2, task_key='T-12'),
                                        task('b', LATER, 'done', 1, task_key='t-12')))
        self.assertEqual(result['a']['status'], 'done')

    def test_same_file_finished_later_in_the_same_session_closes_the_open_row(self):
        result = self.rows(self.project(task('a', FIRST, 'doing', 2, path='/w/x'), task('b', FIRST, 'done', 1, path='/w/x')))
        self.assertEqual(result['a']['superseded_by'], {'session_key': FIRST, 'task_id': 'b'})

    def test_a_task_id_with_a_path_must_match_both(self):
        for done_task, closed in (('T-4', False), ('T-3', True)):
            with self.subTest(done_task=done_task):
                result = self.rows(self.project(task('a', FIRST, 'doing', 2, path='/w/x', task_key='T-3'),
                                                task('b', LATER, 'done', 1, path='/w/x', task_key=done_task)))
                self.assertEqual(result['a']['status'] == 'done', closed)

    def test_title_project_order_and_unrelated_sessions_never_close(self):
        cases = [
            (task('a', FIRST, 'doing', 2), task('b', LATER, 'done', 1)),
            (task('a', FIRST, 'doing', 2, path='/w/x'), task('b', LATER, 'done', 1, path='/w/x', project_id='q')),
            (task('a', FIRST, 'doing', 1, path='/w/x'), task('b', LATER, 'done', 2, path='/w/x')),
            (task('a', FIRST, 'doing', 2, path='/w/x'), task('b', LATER, 'done', 1, path='/w/x')),
            (task('a', FIRST, 'doing', 2, path='/w/x', thread_id='t1'), task('b', LATER, 'done', 1, path='/w/x', thread_id='t2')),
        ]
        for open_row, done_row in cases:
            with self.subTest(open_row=open_row, done_row=done_row):
                self.assertEqual(self.rows(self.project(open_row, done_row))['a']['status'], 'doing')

    def test_session_idle_three_days_lists_its_doing_rows_once(self):
        result = self.project(task('a', FIRST, 'doing', 4), task('b', FIRST, 'todo', 5), task('c', FIRST, 'done', 3.5),
                              task('f', FIRST, 'blocked', 5), task('g', FIRST, 'doing', 6),
                              task('d', LATER, 'doing', 1), task('e', OTHER, 'doing', 4, live=True))
        self.assertEqual([(s['session_key'], s['task_ids']) for s in result['stale_sessions']], [(FIRST, ['a', 'g'])])
        self.assertEqual(result['stale_sessions'][0]['project_id'], 'p')
        rows = self.rows(result)
        self.assertTrue(rows['a']['session_stale'] and rows['g']['session_stale'])
        self.assertNotIn('session_stale', rows['b'])
        self.assertNotIn('session_stale', rows['d'])
        self.assertEqual(rows['a']['status'], 'doing')

    def test_recent_turn_observation_keeps_the_session_current(self):
        result = self.project(task('a', FIRST, 'doing', 4), observed=[{'session_key': FIRST, 'observed_at': ago(1), 'status': 'stale'}])
        self.assertEqual(result['stale_sessions'], [])

    def test_close_all_stale_drops_each_row_of_that_session(self):
        snapshot = {'tasks': [task('a', FIRST, 'doing', 4), task('b', FIRST, 'doing', 5), task('t', FIRST, 'todo', 5),
                              task('d', LATER, 'doing', 4)]}
        result = self.management.record({'action': 'close_stale', 'session_key': FIRST}, snapshot, self.projects)
        self.assertEqual(result, {'ok': True, 'closed': ['a', 'b']})
        after = self.management.project(snapshot, self.projects)
        self.assertEqual(sorted(r['id'] for r in after['dropped_tasks']), ['a', 'b'])
        self.assertEqual(self.rows(after)['t']['status'], 'todo')
        self.assertTrue(all(r['evidence'].startswith('Closed as stale') for r in after['dropped_tasks']))
        self.assertEqual([s['session_key'] for s in after['stale_sessions']], [LATER])

    def test_a_resumed_session_revives_the_rows_it_updates(self):
        snapshot = {'tasks': [task('a', FIRST, 'doing', 4), task('b', FIRST, 'doing', 5)]}
        self.management.record({'action': 'close_stale', 'session_key': FIRST}, snapshot, self.projects)
        resumed = {'tasks': [dict(task('a', FIRST, 'doing', 0), updated_at=ago(-0.001)), task('b', FIRST, 'doing', 5)]}
        after = self.management.project(resumed, self.projects)
        self.assertEqual([r['id'] for r in after['dropped_tasks']], ['b'])
        self.assertEqual(self.rows(after)['a']['status'], 'doing')

    def test_turn_review_receipt_keeps_the_artifact_path(self):
        import turn_ledger
        record = {'schema': 1, 'provider': 'codex', 'session': LATER[6:], 'event_id': 'e1', 'turn_id': 't1', 'ts': ago(0),
                  'items': [{'key': 'deck', 'title': 'Re-render the PDF', 'status': 'done', 'evidence': 'rendered', 'path': '/w/deck.pdf'}]}
        self.assertEqual(turn_ledger.receipt_rows([record], {})[0]['path'], '/w/deck.pdf')
        record['items'][0]['task_id'] = 'T-12'
        self.assertEqual(turn_ledger.receipt_rows([dict(record, event_id='e2')], {})[0]['task_id'], 'T-12')


if __name__ == '__main__':
    unittest.main()
