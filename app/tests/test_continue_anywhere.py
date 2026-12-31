"""A chat continues on any account or provider; compaction never needs the original provider."""
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import broker
import host_connector

SID = 'aaaaaaaa-0000-4000-8000-000000000001'
TURNS = [{'role': 'user', 'text': 'Plan the migration'},
         {'role': 'assistant', 'text': 'Step one is the schema.'},
         {'role': 'assistant', 'text': 'private reasoning', 'channel': 'analysis'},
         {'role': 'assistant', 'text': 'boom', 'error': True},
         {'role': 'user', 'text': 'Go on'},
         {'role': 'assistant', 'text': 'x' * 9000}]


class ContinueAnywhereTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.cwd = str(self.root / 'work')
        os.mkdir(self.cwd)
        self.homes = {}
        self.index = {'claude-' + SID: {'key': 'claude-' + SID, 'source': 'claude', 'id': SID, 'cwd': self.cwd,
                                        'node': 'mac', 'account_id': 'one'}}
        guard = patch.object(host_connector, 'local_profile', side_effect=self.profile)
        guard.start()
        self.addCleanup(guard.stop)

    def profile(self, tool, account):
        return account, str(self.homes[tool, account]), {}

    def homes_for(self, tool, accounts, shared=True):
        shared_dir = self.root / (tool + '-shared')
        for account in accounts:
            home = self.root / (tool + '-' + account)
            home.mkdir()
            store = 'projects' if tool == 'claude' else 'sessions'
            if shared:
                (home / store).symlink_to(shared_dir if shared_dir.exists() else shared_dir.mkdir() or shared_dir)
            else:
                (home / store).mkdir()
            self.homes[tool, account] = home
        slug = host_connector.claude_project_dir(self.cwd)
        for account in accounts[:1] if not shared else accounts[:1]:
            folder = self.homes[tool, account] / 'projects' / slug
            folder.mkdir(parents=True)
            (folder / (SID + '.jsonl')).write_text('{}\n')

    def prepare(self, **body):
        body = dict({'key': 'claude-' + SID, 'provider': 'claude', 'message': 'Continue', 'account': 'two'}, **body)
        load = lambda key: {'turns': TURNS}
        return broker.prepare_run(body, self.index, load)

    def test_account_switch_on_shared_store_resumes_same_session(self):
        self.homes_for('claude', ['one', 'two'])
        spec = self.prepare()
        self.assertEqual((spec['session_id'], spec['key'], spec['handoff']), (SID, 'claude-' + SID, False))
        self.assertEqual((spec['account_id'], spec['shared_session_from']), ('two', 'one'))
        self.assertEqual(spec['continuation']['mode'], 'native_resume')

    def test_account_switch_on_separate_store_seeds_new_session_from_history(self):
        self.homes_for('claude', ['one', 'two'], shared=False)
        spec = self.prepare()
        self.assertEqual((spec['session_id'], spec['handoff'], spec['account_id']), ('', True, 'two'))
        self.assertIn('Step one is the schema.', spec['prompt'])
        self.assertIn('Current user request:\nContinue', spec['prompt'])
        self.assertEqual(spec['continuation']['mode'], 'linked_handoff')

    def test_missing_session_file_seeds_from_history(self):
        self.homes_for('claude', ['one', 'two'])
        (self.homes['claude', 'one'] / 'projects' / host_connector.claude_project_dir(self.cwd) / (SID + '.jsonl')).unlink()
        spec = self.prepare()
        self.assertTrue(spec['handoff'])
        self.assertEqual(spec['session_id'], '')

    def test_provider_switch_needs_no_explicit_handoff(self):
        spec = self.prepare(provider='codex', account='codex-one')
        self.assertEqual((spec['provider'], spec['handoff'], spec['session_id']), ('codex', True, ''))
        self.assertIn('Plan the migration', spec['prompt'])
        self.assertEqual(spec['continuation']['reason'], 'provider')

    def test_compact_on_same_account_stays_native(self):
        self.homes_for('claude', ['one'])
        spec = self.prepare(operation='compact', message='', account='one')
        self.assertEqual((spec['operation'], spec['session_id'], spec['handoff']), ('compact', SID, False))

    def test_compact_after_account_switch_on_shared_store_stays_native(self):
        self.homes_for('claude', ['one', 'two'])
        spec = self.prepare(operation='compact', message='')
        self.assertEqual((spec['operation'], spec['shared_session_from']), ('compact', 'one'))

    def test_compact_on_another_provider_is_built_by_the_backend(self):
        spec = self.prepare(operation='compact', message='', provider='codex', account='codex-one')
        self.assertEqual((spec['operation'], spec['provider'], spec['handoff']), ('message', 'codex', True))
        self.assertEqual(spec['message'], '/compact')
        self.assertEqual(spec['continuation']['mode'], 'compacted_handoff')
        context = spec['prompt'].split('<context>')[1].split('</context>')[0]
        self.assertIn('Step one is the schema.', context)
        self.assertNotIn('private reasoning', context)
        self.assertNotIn('boom', context)
        self.assertLess(len(context), 5000)
        self.assertIn('confirm', spec['prompt'].split('Current user request:')[1])

    def test_provider_switch_never_launches_with_the_source_account(self):
        for operation, message in (('compact', ''), ('message', 'Continue')):
            spec = self.prepare(operation=operation, message=message, provider='codex', account='one')
            self.assertEqual((spec['provider'], spec['account_id']), ('codex', ''))

    def test_provider_switch_keeps_only_an_account_of_the_target_provider(self):
        logins = {'accounts': [{'id': 'claude-a', 'tool': 'claude'}, {'id': 'claude-b', 'tool': 'claude'},
                               {'id': 'codex-a', 'tool': 'codex'}]}
        self.index['claude-' + SID]['account_id'] = 'claude-a'
        with patch.object(host_connector, '_local_accounts', return_value=logins):
            cases = {'second Claude account': dict(account='claude-b'),
                     'client-flagged handoff': dict(account='claude-a', handoff=True),
                     'Codex account': dict(account='codex-a')}
            got = {name: self.prepare(provider='codex', **body)['account_id'] for name, body in cases.items()}
        self.assertEqual(got, {'second Claude account': '', 'client-flagged handoff': '', 'Codex account': 'codex-a'})

    def test_compact_on_separate_store_is_built_by_the_backend(self):
        self.homes_for('claude', ['one', 'two'], shared=False)
        spec = self.prepare(operation='compact', message='')
        self.assertEqual(spec['continuation']['mode'], 'compacted_handoff')
        self.assertEqual(spec['session_id'], '')

    def test_compaction_keeps_newest_turns_when_over_budget(self):
        turns = [{'role': 'user', 'text': f'question {i} ' + 'y' * 2500} for i in range(60)]
        load = lambda key: {'turns': turns}
        spec = broker.prepare_run({'key': 'claude-' + SID, 'provider': 'codex', 'operation': 'compact', 'account': 'c'},
                                  self.index, load)
        context = spec['prompt'].split('<context>')[1].split('</context>')[0]
        self.assertLessEqual(len(context), 61000)
        self.assertIn('question 59', context)
        self.assertIn('Middle context omitted', context)

    def test_goal_still_refuses_provider_mismatch(self):
        with self.assertRaises(ValueError):
            broker.prepare_run(
                {'key': 'claude-' + SID, 'provider': 'codex', 'operation': 'goal', 'message': 'ship'},
                self.index, lambda key: {'turns': TURNS})


if __name__ == '__main__':
    unittest.main()
