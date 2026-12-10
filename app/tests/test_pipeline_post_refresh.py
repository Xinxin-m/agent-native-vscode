import io
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

import pipeline


class PostRefreshTests(unittest.TestCase):
    def run_post(self, cfg, env=None):
        log = io.StringIO()
        with patch.dict(os.environ, env or {}), patch.object(pipeline.subprocess, "run") as run:
            run.return_value.returncode = 0
            pipeline.post_refresh(cfg, log)
        return run, log.getvalue()

    def test_no_key_runs_nothing(self):
        run, _ = self.run_post({})
        run.assert_not_called()

    def test_configured_command_runs_once_and_is_logged(self):
        run, log = self.run_post({"post_refresh_command": "python3 /x/thread.py sessions"})
        self.assertEqual(run.call_args.args[0], ["python3", "/x/thread.py", "sessions"])
        self.assertIn("post_refresh_command", log)

    def test_environment_overrides_the_key(self):
        run, _ = self.run_post({"post_refresh_command": "a"}, {"DASHBOARD_POST_REFRESH_COMMAND": "b --c"})
        self.assertEqual(run.call_args.args[0], ["b", "--c"])

    def test_a_failing_command_does_not_fail_the_refresh(self):
        with tempfile.TemporaryFile("w+") as log:
            pipeline.post_refresh({"post_refresh_command": f"{sys.executable} -c 'raise SystemExit(3)'"}, log)
            log.seek(0)
            self.assertIn("exit=3", log.read())


if __name__ == "__main__":
    unittest.main()
