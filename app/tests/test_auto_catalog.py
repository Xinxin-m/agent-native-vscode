from unittest.mock import patch
import unittest
import host_models

HOST = {
    'id': 'sc', 'transport': 'ssh', 'state': 'online', 'can_execute': True, 'machine_id': 'm', 'job_id': 'j',
    'execution_alias': 'compute', 'connector_path': '/connector', 'capabilities': ['models'],
    'active_accounts': {'claude': 'claude-default'},
    'accounts': [{'id': 'claude-default', 'tool': 'claude'}, {'id': 'claude-second', 'tool': 'claude', 'logged_in': True}],
}

class AutomaticCatalogTests(unittest.TestCase):
    def test_auto_skips_a_confirmed_signed_out_account(self):
        host = dict(HOST, accounts=[dict(HOST['accounts'][0], logged_in=False), HOST['accounts'][1]])
        self.assertEqual(host_models.catalog_account(host, 'claude'), 'claude-second')

    def test_auto_prefers_the_configured_account_when_it_is_available(self):
        self.assertEqual(host_models.catalog_account(HOST, 'claude'), 'claude-default')

    def test_catalog_names_the_actual_account(self):
        with patch.object(host_models.hosts, 'get_host', return_value=HOST), patch.object(host_models, '_read_connector') as connector:
            connector.return_value = dict(ok=True, host_id='sc', machine_id='m', job_id='j', provider='claude',
                account_id='claude-default', cwd='/workspace', models=[dict(id='opus', name='Opus', efforts=[])])
            self.assertEqual(host_models.discover('sc', 'claude', '', '/workspace')['account_id'], 'claude-default')

class ClusterAccountManagementTests(unittest.TestCase):
    def test_add_is_idempotent_and_preserves_the_existing_profile(self):
        import json
        from pathlib import Path
        import tempfile
        import host_connector
        with tempfile.TemporaryDirectory() as root:
            path = Path(root, '.local/share/chat-library/connector.json')
            path.parent.mkdir(parents=True)
            native = dict(id='codex-default', tool='codex', config_dir='~/.codex')
            path.write_text(json.dumps(dict(host_id='sc', accounts=[native])))
            with patch.object(host_connector.os.path, 'expanduser', return_value=str(path)):
                created = host_connector.add_remote_account({'tool': 'codex', 'label': 'Conference'})
                self.assertEqual(host_connector.add_remote_account({'tool': 'codex', 'label': 'conference'}), created)
            original, new = json.loads(path.read_text())['accounts']
            self.assertEqual(original, native)
            self.assertEqual(new['id'], created['account_id'])
            self.assertEqual(Path(new['config_dir']).stat().st_mode & 0o777, 0o700)

    def test_codex_device_auth_uses_the_provider_url_and_reports_completion(self):
        from contextlib import redirect_stdout
        import io
        import json
        import os
        from pathlib import Path
        import tempfile
        import host_connector
        with tempfile.TemporaryDirectory() as root:
            command = Path(root, 'codex')
            command.write_text('#!/bin/sh\nprintf "%s\\n" "https://auth.openai.com/codex/device" "ABCD-EFGHI"\n')
            os.chmod(command, 0o700)
            output = io.StringIO()
            with patch.object(host_connector, 'local_profile', return_value=('codex-work', root, os.environ.copy())), patch.object(host_connector, '_account_executable', return_value=str(command)), redirect_stdout(output):
                host_connector.remote_codex_login('codex-work')
            opened, done = [json.loads(line) for line in output.getvalue().splitlines()]
            self.assertEqual(opened['device_code'], 'ABCD-EFGHI')
            self.assertEqual(opened['authorization_url'], 'https://auth.openai.com/codex/device')
            self.assertEqual(done, {'account_id': 'codex-work', 'result': 0})
