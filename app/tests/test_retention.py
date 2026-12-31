import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
import broker
import projects_store

DAY = 86400


class RunJournalPrune(unittest.TestCase):
    def run_dir(self, root, rid, status, age_days, **extra):
        folder = Path(root, 'runs', rid)
        folder.mkdir(parents=True)
        stamp = time.time() - age_days * DAY
        iso = broker.datetime.datetime.fromtimestamp(stamp, broker.datetime.timezone.utc).isoformat()
        Path(folder, 'run.json').write_text(json.dumps({'id': rid, 'status': status, 'updated_at': iso, **extra}))
        journal = Path(folder, 'events.jsonl')
        journal.write_text('{"seq": 1}\n')
        os.utime(journal, (stamp, stamp))
        return journal

    def test_only_old_finished_journals_go_and_run_json_stays(self):
        with tempfile.TemporaryDirectory() as root:
            old_done = self.run_dir(root, 'a', 'completed', 20)
            old_failed = self.run_dir(root, 'b', 'failed', 15)
            recent = self.run_dir(root, 'c', 'completed', 3)
            live = self.run_dir(root, 'd', 'running', 30)
            blocked = self.run_dir(root, 'e', 'interrupted', 30, recovery_blocked=True)
            listed = broker.prune_journals(root, dry_run=True)
            self.assertEqual(sorted(listed), sorted([old_done, old_failed]))
            self.assertTrue(old_done.exists())
            self.assertEqual(sorted(broker.prune_journals(root)), sorted([old_done, old_failed]))
            self.assertFalse(old_done.exists() or old_failed.exists())
            self.assertTrue(all(p.exists() for p in (recent, live, blocked)))
            self.assertTrue(Path(root, 'runs', 'a', 'run.json').exists())
            self.assertEqual(broker.prune_journals(root), [])

    def test_recently_appended_journal_stays(self):
        with tempfile.TemporaryDirectory() as root:
            journal = self.run_dir(root, 'a', 'completed', 20)
            os.utime(journal)
            self.assertEqual(broker.prune_journals(root), [])


class SnapshotPrune(unittest.TestCase):
    def test_keeps_newest_30_and_the_pinned_snapshot(self):
        with tempfile.TemporaryDirectory() as data:
            snaps = Path(data, 'project-snapshots')
            snaps.mkdir()
            pinned = snaps / '20261115T100033.937233Z-e608338c.json'
            pinned.write_text('{}')
            names = [f'20261201T{i:06d}.000000Z-0000000{i % 10}.json' for i in range(40)]
            for name in names:
                (snaps / name).write_text('{}')
            listed = projects_store.prune_snapshots(data, dry_run=True)
            self.assertEqual(sorted(p.name for p in listed), names[:10])
            self.assertEqual(len(list(snaps.iterdir())), 41)
            projects_store.prune_snapshots(data)
            self.assertEqual(sorted(p.name for p in snaps.iterdir()), sorted(names[10:] + [pinned.name]))

    def test_save_prunes_as_it_writes(self):
        with tempfile.TemporaryDirectory() as data:
            Path(data, 'projects.json').write_text('{"projects": [], "assignments": {}}')
            for i in range(35):
                with projects_store.locked(data):
                    projects_store.save(data, {'projects': [], 'assignments': {str(i): 'p'}})
            self.assertEqual(len(list(Path(data, 'project-snapshots').iterdir())), 30)


if __name__ == '__main__':
    unittest.main()
