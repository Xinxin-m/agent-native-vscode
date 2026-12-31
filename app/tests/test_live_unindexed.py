import json
import os
import tempfile
import unittest
from unittest.mock import patch

import indexer
import live_library
import live_refresh


def write_session(root, sid, with_answer):
    # Without an answer the last turn is an API error: status is not 'working', so only a running process keeps it.
    folder = os.path.join(root, '-tmp-work')
    os.makedirs(folder)
    rows = [{'type': 'user', 'sessionId': sid, 'cwd': '/Users/example/work', 'timestamp': '2026-11-22T10:00:00.000Z',
             'message': {'role': 'user', 'content': 'please start the long job'}}]
    rows.append({'type': 'assistant', 'sessionId': sid, 'timestamp': '2026-11-22T10:00:05.000Z', 'isApiErrorMessage': True,
                 'message': {'role': 'assistant', 'content': [{'type': 'text', 'text': 'API Error: 529 overloaded'}], 'stop_reason': 'stop_sequence'}})
    with open(os.path.join(folder, sid + '.jsonl'), 'w') as handle:
        handle.write('\n'.join(json.dumps(r) for r in rows) + '\n')


class LiveUnindexedTests(unittest.TestCase):
    def snapshot(self, live_keys):
        with tempfile.TemporaryDirectory() as tmp, patch.object(indexer, 'configured_profiles', return_value=[]):
            write_session(os.path.join(tmp, 'projects'), 'abc', with_answer=False)
            cfg = {'claude_projects_root': os.path.join(tmp, 'projects'), 'codex_sessions_root': '', 'codex_index': ''}
            library = live_library.LiveLibrary(interval=0)
            library.snapshot({}, cfg, live_keys)
            return set(library.records)

    def test_running_session_with_first_prompt_only_is_indexed(self):
        self.assertEqual(self.snapshot({'claude-abc'}), {'claude-abc'})

    def test_same_transcript_stays_unindexed_when_nothing_runs_it(self):
        self.assertEqual(self.snapshot(set()), set())

    def test_running_keys_reads_the_inventory(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'live.json')
            json.dump({'sessions': [{'tool': 'claude', 'session_id': 's1', 'alive': True},
                                    {'tool': 'claude', 'session_id': 's2', 'alive': False},
                                    {'tool': 'codex', 'session_id': '', 'alive': True}]}, open(path, 'w'))
            self.assertEqual(live_refresh.running_keys(path), {'claude-s1'})


if __name__ == '__main__':
    unittest.main()
