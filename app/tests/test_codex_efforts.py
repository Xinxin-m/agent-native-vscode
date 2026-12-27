import sys
from pathlib import Path
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import host_connector
import stream


class CodexEfforts(unittest.TestCase):
    def check(self, tool, effort):
        host_connector.validate_request(tool, '/tmp', None, None, effort, 'app-server' if tool == 'codex' else 'claude-stream')

    def test_codex_levels_come_from_the_model_catalog(self):
        for effort in ('', None, 'minimal', 'max', 'ultra', 'persistent'):
            self.check('codex', effort)

    def test_the_exec_command_passes_the_level_on(self):
        with mock.patch('clis.cli', return_value='codex'):
            self.assertIn('model_reasoning_effort="ultra"', stream._codex_cmd('', 'gpt', 'ultra'))
            self.assertNotIn('-c', stream._codex_cmd('', 'gpt', 'bad"level'))

    def test_malformed_codex_and_unknown_claude_levels_are_refused(self):
        for tool, effort in (('codex', 'high"\n'), ('codex', 'a b'), ('codex', 'x' * 31), ('codex', ['ultra']), ('claude', 'ultra')):
            with self.assertRaises(ValueError):
                self.check(tool, effort)


if __name__ == '__main__':
    unittest.main()
