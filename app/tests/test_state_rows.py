"""What one /api/state chat row carries: clients read it for lists, never whole transcripts' metadata."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import server


def meta(key, files, stamp):
    return {'key': key, 'source': 'claude', 'id': key, 'file': files[0], 'files_all': files, 'cwd': '/w', 'title_seed': '',
            'ts_first': '2026-12-01T00:00:00Z', 'ts_last': '2026-12-01T00:00:00Z', 'n_user': 1, 'n_asst': 1, 'n_files': len(files),
            'first_prompt': 'find the needle', 'src_sig': [[files[0], stamp, 10]], 'usage': {'in': 1},
            'source_locations': [{'path': files[0]}], 'spawned_children': [{'agent_id': 'x'}]}


class StateRowTests(unittest.TestCase):
    def rows(self, index):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'index.json').write_text(json.dumps(index))
            files = {name: str(root / os.path.basename(path)) for name, path in server.FILES.items()}
            with patch.object(server, 'DATA', tmp), patch.dict(server.FILES, files):
                return {row['key']: row for row in server.build_state()['chats']}

    def test_row_keeps_what_lists_search_and_old_clients_read(self):
        row = self.rows({'claude-a': meta('claude-a', ['/t/a.jsonl'], 1)})['claude-a']
        self.assertEqual((row['first_prompt'], row['file']), ('find the needle', '/t/a.jsonl'))
        for field in ('usage', 'source_locations', 'spawned_children', 'files_all'):
            self.assertNotIn(field, row)

    def test_several_transcripts_are_still_listed(self):
        row = self.rows({'claude-a': meta('claude-a', ['/t/a.jsonl', '/t/b.jsonl'], 1)})['claude-a']
        self.assertEqual(row['files_all'], ['/t/a.jsonl', '/t/b.jsonl'])

    def test_transcript_revision_is_short_and_changes_with_the_transcript(self):
        def revision(stamp):
            return self.rows({'claude-a': meta('claude-a', ['/t/a.jsonl'], stamp)})['claude-a']['transcript_revision']
        self.assertEqual(revision(1), revision(1))
        self.assertNotEqual(revision(1), revision(2))
        self.assertLessEqual(len(revision(1)), 16)


if __name__ == '__main__':
    unittest.main()
