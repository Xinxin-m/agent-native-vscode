import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'scripts'))
import reload_when_idle as w

SHA = 'a' * 64


class WaiterTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(dir='/tmp'))
        (self.tmp / 'queue').mkdir()
        self.logs = [self.tmp / 'a.md', self.tmp / 'b.md']
        self.needs = self.tmp / 'needs.md'
        for name, value in [('QUEUE', self.tmp / 'queue'), ('STATE', self.tmp), ('JOB', self.tmp / 'job.json'),
                            ('LOGS', self.logs), ('NEEDS', self.needs), ('DAILY', self.tmp / 'daily')]:
            patcher = mock.patch.object(w, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        for log in self.logs + [self.needs]:
            log.write_text('')
        self.job = {'sha256': SHA, 'release': 'r', 'old_pid': 1}
        feed = {'items': [{'kind': 'needs_you', 'state': 'open'}], 'counts': {'open': 33}}
        for target, value in [('api', mock.Mock(return_value=feed)), ('backend_pid', mock.Mock(return_value=2)),
                              ('one_click_check', mock.Mock(return_value=(1, 0, False))), ('run', mock.Mock())]:
            patcher = mock.patch.object(w, target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def receipt(self):
        (self.tmp / 'queue/last-install.json').write_text(json.dumps({'sha256': SHA, 'result': {'ok': True, 'receipt': 'x'}}))

    def test_waits_until_the_release_is_installed(self):
        w.poll(self.job)
        self.assertEqual(self.logs[0].read_text(), '')
        self.assertFalse(w.JOB.exists())

    def test_logs_a_verified_result_without_a_needs_you_line(self):
        self.receipt()
        w.poll(self.job)
        self.assertIn('Result: verified', self.logs[0].read_text())
        self.assertIn('Result: verified', self.logs[1].read_text())
        self.assertEqual(self.needs.read_text(), '')
        self.assertTrue(json.loads(w.JOB.read_text())['done'])

    def test_failure_writes_one_needs_you_line(self):
        self.receipt()
        w.backend_pid.return_value = 1
        w.one_click_check.return_value = (1, 1, True)
        w.poll(self.job)
        lines = self.needs.read_text().splitlines()
        self.assertEqual(len(lines), 1)
        self.assertIn('backend pid unchanged', lines[0])
        self.assertIn('+1 windows', lines[0])

    def test_queue_error_is_reported(self):
        (self.tmp / 'queue/pending.json').write_text(json.dumps({'sha256': SHA, 'error': 'Backend source changed'}))
        w.poll(self.job)
        self.assertIn('Backend source changed', self.needs.read_text())


if __name__ == '__main__':
    unittest.main()
