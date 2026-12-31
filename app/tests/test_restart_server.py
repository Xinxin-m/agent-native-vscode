"""restart_server.py waits only for runs a restart would interrupt (rule owned by idle_install.survives_restart)."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import restart_server


class RestartBlockerTests(unittest.TestCase):
    def test_hosted_runs_do_not_block_and_others_do(self):
        runs = [{'id': 'hosted', 'status': 'running'}, {'id': 'direct', 'status': 'running'}, {'id': 'old', 'status': 'completed'}]
        with patch.object(restart_server, 'api', return_value={'runs': runs}), \
             patch.object(restart_server, 'active_runs', return_value=[]), \
             patch.object(restart_server, 'survives_restart', side_effect=lambda run: run['id'] == 'hosted'):
            self.assertEqual(list(restart_server.restart_blockers()), ['direct'])
            self.assertEqual(sorted(restart_server.open_runs()), ['direct', 'hosted'])


if __name__ == '__main__':
    unittest.main()
