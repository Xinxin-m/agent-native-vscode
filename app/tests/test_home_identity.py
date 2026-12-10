"""Which login a native Claude session in the default home runs under; fixture homes only."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import host_connector


class HomeIdentityTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        (self.home / '.claude').mkdir()
        (self.home / 'other').mkdir()
        self.accounts = {'accounts': [{'id': 'claude-other', 'tool': 'claude', 'config_dir': str(self.home / 'other')},
                                      {'id': 'claude-default', 'tool': 'claude', 'config_dir': '~/.claude'}],
                         'state': {'global_active': {'claude': 'claude-default'}}}

    def identity(self):
        with patch.dict(os.environ, {'HOME': str(self.home)}), \
                patch.object(host_connector, '_local_accounts', return_value=self.accounts):
            return host_connector.home_identity()

    def test_reads_the_email_of_the_default_home_login(self):
        (self.home / '.claude.json').write_text(json.dumps({'oauthAccount': {'emailAddress': 'y@example.com', 'accountUuid': 'u'}}))
        self.assertEqual(self.identity(), {'account_id': 'claude-default', 'email': 'y@example.com'})

    def test_signed_out_home_has_no_email(self):
        self.assertEqual(self.identity(), {'account_id': 'claude-default', 'email': ''})


if __name__ == '__main__':
    unittest.main()
