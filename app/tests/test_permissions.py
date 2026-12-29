"""A chat's permission choice: what reaches the provider, who answers its requests, and changes during a run.

Fake provider processes only; no real Claude or Codex session is started."""
import json
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

import test_queue_and_turn_boundary as harness
import broker

# Answers set_permission_mode like Claude Code 2.1.358 and reports each change; then waits for the message.
CLAUDE = harness.CLAUDE.split("assert read()")[0] + '''
REFUSE = json.loads(%(refuse)r)
def modes(m):
    want = m['request']['mode']
    if want in REFUSE and REFUSE[want]:
        send({'type':'control_response','response':{'request_id':m['request_id'],'subtype':'error','error':REFUSE[want].pop(0)}})
        return
    send({'type':'control_response','response':{'request_id':m['request_id'],'subtype':'success','response':{'mode':want}}})
    send({'type':'system','subtype':'status','status':None,'permissionMode':want})
def message():
    while True:
        m = read()
        if m.get('type') == 'control_request': modes(m)
        elif m.get('type') == 'user': return m
def ask(i, tool, data):
    send({'type':'control_request','request_id':i,'request':{'subtype':'can_use_tool','tool_name':tool,'input':data}})
assert read()['request']['subtype']=='initialize'
send({'type':'control_response','response':{'request_id':'initialize','subtype':'success'}})
replay(message())
'''
CODEX = harness.CODEX.split("probe=get()")[0] + '''
probe=get()
send({'id':probe['id'],'result':{'data':[{'id':p,'allowed':True} for p in json.loads(%(refuse)r)]}})
start=get()
assert start['method']=='thread/start'
send({'id':2,'result':{'thread':{'id':'native'}}})
assert get()['method']=='turn/start'
send({'id':3,'result':{'turn':{'id':'t1'}}})
send({'method':'turn/started','params':{'threadId':'native','turn':{'id':'t1'}}})
'''
ALL = [':danger-full-access', ':workspace', ':read-only']
DONE = '''
send({'type':'result','session_id':'s','result':'done'})
for line in sys.stdin: pass
'''


def prepare(provider, **extra):
    body = {'message': 'hi', 'provider': provider, 'new': {'tool': provider, 'cwd': tempfile.gettempdir()}, **extra}
    return broker.prepare_run(body, {}, lambda key: {})


class PrepareTests(unittest.TestCase):
    def test_a_choice_must_exist_for_its_provider(self):
        self.assertEqual(prepare('claude', permissions='edits')['permissions'], 'edits')
        self.assertEqual(prepare('codex', permissions='read')['permissions'], 'read')
        self.assertNotIn('permissions', prepare('claude'))
        for provider, value in (('codex', 'plan'), ('claude', 'read'), ('claude', 'bypassPermissions')):
            with self.assertRaises(ValueError):
                prepare(provider, permissions=value)

    def test_clients_learn_the_choices_from_the_server(self):
        self.assertEqual(broker.CAPABILITIES['claude']['permissions'], ['ask', 'edits', 'auto', 'plan', 'full'])
        self.assertEqual(broker.CAPABILITIES['codex']['permissions'], ['ask', 'auto', 'full', 'read'])


class RunTests(harness.Base):
    def begin(self, template, body, permissions='', refuse=None, protocol='claude-stream'):
        template = template.replace('%(refuse)r', repr(json.dumps(refuse if refuse is not None else {})).replace('%', '%%'))
        code = template % {'log': str(self.log), 'go': str(self.go)} + body
        provider = 'codex' if protocol == 'app-server' else 'claude'
        spec = {'provider': provider, 'cwd': self.tmp.name, 'host_id': 'mac', 'session_id': '', 'prompt': 'hello',
                'message': 'hello', 'key': 'chat-1', 'conversation_key': 'chat-1', **({'permissions': permissions} if permissions else {})}
        launch = {'argv': [sys.executable, '-c', code], 'cwd': self.tmp.name, 'env': os.environ.copy(), 'protocol': protocol}
        persist = patch.object(self.controller, '_persist')
        persist.start()
        self.addCleanup(persist.stop)
        with patch.object(self.controller, '_launch', return_value=launch):
            run = self.controller.start(spec)
        return run['id'], self.controller.active[run['id']]

    def codex(self, permissions='', allowed=ALL, body='for line in sys.stdin: pass\n'):
        return self.begin(CODEX, body, permissions, allowed, 'app-server')

    def continue_chat(self, permissions='', **extra):
        """The next message of the same chat, as start() records it."""
        spec = {'provider': 'claude', 'cwd': self.tmp.name, 'key': 'chat-1', **({'permissions': permissions} if permissions else {}), **extra}
        rules = self.controller._start_permissions(spec)
        self.assertEqual(rules.pop('permissions_start'), rules['permissions'])
        return rules

    def config_is(self, **value):
        self.config.write_text(json.dumps(value))

    def order(self):
        return [m['request'].get('mode') or m['request']['subtype'] if m.get('type') == 'control_request' else m['type'] for m in self.sent()]

    def changes(self, rid):
        return [(e['data']['permissions'], e['data']['permissions_choice'], e['data']['message']) for e in self.events(rid, 'permissions')]

    def rules(self, rid):
        run = self.store.get(rid)
        return run['permissions'], run['permissions_choice']


class ClaudeTests(RunTests):
    def test_the_first_message_waits_for_the_chosen_mode(self):
        for value, mode in (('ask', 'default'), ('edits', 'acceptEdits'), ('auto', 'auto'), ('plan', 'plan'), ('full', 'default')):
            with self.subTest(value):
                self.log.unlink(missing_ok=True)
                rid, ctrl = self.begin(CLAUDE, DONE, value)
                self.assertTrue(ctrl['finished'].wait(8))
                self.assertEqual(self.order(), ['initialize', mode, 'user'])
                self.assertEqual((self.store.get(rid)['status'], self.store.get(rid)['permissions']), ('completed', value))
                self.assertEqual(self.changes(rid), [])

    def test_without_a_choice_claude_keeps_its_own_mode(self):
        rid, ctrl = self.begin(CLAUDE, DONE)
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual(self.order(), ['initialize', 'user'])
        self.assertEqual(self.rules(rid), ('', ''))

    def test_the_default_from_settings_applies_until_the_chat_or_its_folder_says_otherwise(self):
        self.config_is(default_permissions={'claude': 'auto', 'codex': 'nonsense'})
        rid, ctrl = self.begin(CLAUDE, DONE)
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual(self.rules(rid), ('auto', ''))
        self.assertEqual(self.controller.policy('/w')['permissions'], {'claude': 'auto'})
        rid, ctrl = self.begin(CLAUDE, DONE, 'plan')
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual(self.store.get(rid)['permissions'], 'plan')
        rules = [{'path': '/w/strict/deep', 'agent_questions': 'ask'}, {'path': '/w/strict', 'auto_approve_tools': False}]
        for order in (rules, rules[::-1]):
            self.config_is(default_permissions={'claude': 'auto'}, workspace_rules=order)
            self.assertEqual([self.controller.policy(cwd)['permissions'] for cwd in ('/w/strict/a', '/w/strict/deep', '/w/strictly')],
                             [{}, {}, {'claude': 'auto'}])

    def test_a_client_that_sends_no_choice_continues_the_chats_own(self):
        self.config_is(default_permissions={'claude': 'full'})
        rid, ctrl = self.begin(CLAUDE, DONE, 'ask')
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual(self.continue_chat(), {'permissions': 'ask', 'permissions_choice': 'ask'})
        self.assertEqual(self.continue_chat('plan'), {'permissions': 'plan', 'permissions_choice': 'plan'})
        self.assertEqual(self.continue_chat(provider='codex'), {'permissions': '', 'permissions_choice': ''})
        self.assertEqual(self.continue_chat(key='another'), {'permissions': 'full', 'permissions_choice': ''})
        self.assertEqual(self.continue_chat('ask', permissions_choice=''), {'permissions': 'ask', 'permissions_choice': ''})

    def test_a_choice_made_between_messages_is_the_chats_from_then_on(self):
        self.config_is(default_permissions={'claude': 'full'})
        rid, ctrl = self.begin(CLAUDE, DONE, 'full')
        self.assertTrue(ctrl['finished'].wait(8))
        run = self.controller.control(rid, {'action': 'permissions', 'value': 'ask'})['run']
        self.assertEqual((run['permissions'], run['permissions_choice'], run['status']), ('full', 'ask', 'completed'))
        self.assertEqual(self.continue_chat()['permissions'], 'ask')
        old = self.store.create({'provider': 'claude', 'key': 'chat-1', 'cwd': '/w'})  # from before runs had rules
        self.store.update(old['id'], status='completed')
        run = self.controller.control(old['id'], {'action': 'permissions', 'value': 'plan'})['run']
        self.assertEqual((run['permissions'], run['permissions_choice'], self.continue_chat()['permissions']), ('', 'plan', 'plan'))
        with self.assertRaises(ValueError):
            self.controller.control(rid, {'action': 'permissions', 'value': 'read'})

    def test_a_message_that_first_needs_an_account_keeps_its_choice(self):
        import host_connector
        with patch.object(self.controller, '_launch', side_effect=host_connector.AmbiguousSessionAccount('which?')), \
                patch.object(host_connector, '_local_accounts', return_value={'accounts': []}):
            run = self.controller.start({'provider': 'claude', 'cwd': self.tmp.name, 'host_id': 'mac', 'session_id': 's', 'prompt': 'x',
                                         'message': 'x', 'key': 'chat-1', 'permissions': 'ask'})
        self.assertEqual((run['status'], run['permissions'], run['permissions_choice']), ('failed', 'ask', 'ask'))

    def test_the_folder_rule_counts_for_the_resolved_folder(self):
        strict = self.root.resolve() / 'strict'
        strict.mkdir()
        self.config_is(default_permissions={'claude': 'full'}, workspace_rules=[{'path': str(strict), 'auto_approve_tools': False}])
        link = self.root / 'link'
        link.symlink_to(strict)
        with patch.object(self.controller, '_launch', return_value={'argv': ['/usr/bin/true'], 'cwd': str(strict), 'env': {}, 'protocol': 'claude-stream',
                                                                   'execution_cwd': str(strict)}), patch.object(self.controller, '_persist'):
            run = self.controller.start({'provider': 'claude', 'cwd': str(link), 'host_id': 'mac', 'session_id': '', 'prompt': 'x', 'message': 'x', 'key': ''})
        self.assertEqual(run['permissions'], '')

    def test_auto_waits_until_claude_knows_whether_it_is_available(self):
        pending = 'Cannot set permission mode to auto: auto mode availability is not known yet — ask again'
        rid, ctrl = self.begin(CLAUDE, DONE, 'auto', {'auto': [pending]})
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual(self.order(), ['initialize', 'auto', 'auto', 'user'])
        self.assertEqual(self.rules(rid), ('auto', 'auto'))

    def test_a_mode_reported_while_auto_is_checked_does_not_lose_the_message(self):
        template = CLAUDE.replace("REFUSE[want].pop(0)}})\n", "REFUSE[want].pop(0)}})\n        send({'type':'system','subtype':'init','model':'m','permissionMode':'default'})\n")
        self.assertNotEqual(template, CLAUDE)
        rid, ctrl = self.begin(template, DONE, 'auto', {'auto': ['auto mode availability is not known yet']})
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual((self.order(), self.rules(rid)), (['initialize', 'auto', 'auto', 'user'], ('auto', 'auto')))

    def test_auto_becomes_ask_when_the_model_has_no_auto(self):
        rid, ctrl = self.begin(CLAUDE, DONE, 'auto', {'auto': ['Cannot set permission mode to auto: auto mode unavailable for this model']})
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual(self.order(), ['initialize', 'auto', 'default', 'user'])
        # The chat keeps its choice, so a model that has Auto gets it again.
        self.assertEqual(self.rules(rid), ('ask', 'auto'))
        self.assertEqual(self.changes(rid), [('ask', 'auto', 'Claude asks you now: auto mode unavailable for this model')])
        self.assertEqual(self.continue_chat()['permissions'], 'auto')

    def test_a_plan_that_cannot_start_sends_nothing(self):
        rid, ctrl = self.begin(CLAUDE, DONE, 'plan', {'plan': ['no plan mode']})
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual(self.order(), ['initialize', 'plan'])
        self.assertEqual(self.store.get(rid)['status'], 'failed')

    def answers(self, permissions, auto_approve):
        """How Library handles one request to run a command."""
        self.config_is(auto_approve_tools=auto_approve)
        run = self.store.create({'provider': 'claude', 'session_id': 's', 'cwd': '/w', 'key': 'k', 'permissions': permissions})
        ctrl, sent = {'protocol': 'claude-stream'}, []
        with patch.object(self.controller, '_send', side_effect=lambda c, d: sent.append(d)):
            self.controller._claude_control(run['id'], run, ctrl, {'type': 'control_request', 'request_id': 'a', 'request': {
                'subtype': 'can_use_tool', 'tool_name': 'Bash', 'input': {'command': 'make test'}}})
        self.assertEqual(bool(sent), not ctrl.get('pending_requests'))
        return 'approved' if sent else 'asks'

    def test_only_full_access_answers_for_the_user_and_the_choice_beats_the_settings_switch(self):
        for auto_approve in (True, False):
            for value in ('ask', 'edits', 'auto', 'plan'):
                self.assertEqual(self.answers(value, auto_approve), 'asks', value)
            self.assertEqual(self.answers('full', auto_approve), 'approved')
        self.assertEqual((self.answers('', True), self.answers('', False)), ('approved', 'asks'))

    def test_a_change_during_the_run_applies_to_the_next_request(self):
        rid, ctrl = self.begin(CLAUDE, '''
ask('one', 'Bash', {'command': 'make one'}); modes(read()); wait()
ask('two', 'Bash', {'command': 'make two'}); answer = read()
assert answer['response']['request_id'] == 'two' and answer['response']['response']['behavior'] == 'allow'
modes(read()); wait()
ask('three', 'Bash', {'command': 'make three'}); wait()
''' + DONE, 'ask')
        self.assertTrue(self.wait_for(lambda: 'one' in ctrl.get('pending_requests', {})))
        self.assertEqual(self.controller.control(rid, {'action': 'permissions', 'value': 'full'})['run']['permissions'], 'full')
        self.go.touch()
        self.assertTrue(self.wait_for(lambda: self.events(rid, 'approval_auto_accepted')))
        self.assertEqual(set(ctrl['pending_requests']), {'one'}, 'a request already shown stays with the user')
        self.controller.control(rid, {'action': 'permissions', 'value': 'edits'})
        self.go.touch()
        self.assertTrue(self.wait_for(lambda: 'three' in ctrl['pending_requests']))
        self.assertEqual([m for m in self.order() if m in ('default', 'acceptEdits')], ['default', 'default', 'acceptEdits'])
        self.assertEqual(self.changes(rid), [('full', 'full', ''), ('edits', 'edits', '')], 'other windows follow')
        with self.assertRaises(ValueError):
            self.controller.control(rid, {'action': 'permissions', 'value': 'read'})
        self.assertEqual(self.store.get(rid)['permissions'], 'edits')
        self.go.touch()

    def test_auto_refused_during_a_run_falls_back_to_ask(self):
        rid, ctrl = self.begin(CLAUDE, 'modes(read()); modes(read()); wait()' + DONE, 'full', {'auto': ['Cannot set permission mode to auto: off']})
        self.assertTrue(self.wait_for(lambda: ctrl.get('initialized')))
        self.controller.control(rid, {'action': 'permissions', 'value': 'auto'})
        self.assertTrue(self.wait_for(lambda: len(self.changes(rid)) == 2))
        self.assertEqual((self.changes(rid)[1], self.rules(rid)), (('ask', 'auto', 'Claude asks you now: off'), ('ask', 'auto')))
        self.assertTrue(self.wait_for(lambda: self.order()[-2:] == ['auto', 'default']))
        self.go.touch()

    def leave_plan(self, back='default', **config):
        self.log.unlink(missing_ok=True)
        self.config_is(auto_approve_tools=False, **config)
        rid, ctrl = self.begin(CLAUDE, '''
ask('plan', 'ExitPlanMode', {'plan': 'Do it'}); assert read()['response']['response']['behavior'] == 'allow'
send({'type':'system','subtype':'status','status':None,'permissionMode':'BACK'})
send({'type':'result','session_id':'s','result':'done'})
for line in sys.stdin:
    with LOG.open('a') as fh: fh.write(line)
    modes(json.loads(line))
'''.replace('BACK', back), 'plan')
        self.assertTrue(self.wait_for(lambda: 'plan' in ctrl.get('pending_requests', {})))
        self.controller.control(rid, {'action': 'answer', 'request_id': 'plan', 'decision': 'accept'})
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual(self.changes(rid), [(*self.rules(rid), '')])
        self.assertEqual(self.events(rid, 'approval')[0]['data']['continues_with'], self.rules(rid)[0])
        self.assertEqual(self.rules(rid)[1], '', 'the plan is used up')
        return self.store.get(rid)['permissions'], self.order()[-1]

    def test_an_approved_plan_runs_under_the_default(self):
        self.assertEqual(self.leave_plan(default_permissions={'claude': 'auto'}), ('auto', 'auto'))
        self.assertEqual(self.leave_plan(), ('', 'control_response'))
        self.assertEqual(self.leave_plan(default_permissions={'claude': 'plan'}), ('ask', 'control_response'))
        self.assertEqual(self.leave_plan('bypassPermissions', default_permissions={'claude': 'ask'}), ('ask', 'default'))

    def test_an_approved_plan_does_not_go_back_to_an_earlier_looser_choice(self):
        self.config_is(auto_approve_tools=False)
        rid, ctrl = self.begin(CLAUDE, '''
modes(read()); ask('plan', 'ExitPlanMode', {'plan': 'Do it'}); read()
send({'type':'system','subtype':'status','status':None,'permissionMode':'auto'}); modes(read())
''' + DONE, 'auto')
        self.assertTrue(self.wait_for(lambda: ctrl.get('initialized')))
        self.controller.control(rid, {'action': 'permissions', 'value': 'plan'})
        self.assertTrue(self.wait_for(lambda: 'plan' in ctrl.get('pending_requests', {})))
        self.controller.control(rid, {'action': 'answer', 'request_id': 'plan', 'decision': 'accept'})
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual((self.rules(rid), self.order()[-1]), (('', ''), 'default'))

    def test_auto_that_claude_turned_off_stays_off_after_a_plan_of_its_own(self):
        rid, ctrl = self.begin(CLAUDE, '''
for mode in ('plan', 'auto', 'default'): send({'type':'system','subtype':'status','status':None,'permissionMode':mode})
''' + DONE, 'auto')
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual((self.rules(rid), self.order()), (('ask', 'auto'), ['initialize', 'auto', 'user']))

    def test_a_plan_claude_makes_on_its_own_keeps_the_users_rules(self):
        self.config_is(default_permissions={'claude': 'full'})
        for value, mode in (('ask', 'default'), ('edits', 'acceptEdits')):
            self.log.unlink(missing_ok=True)
            rid, ctrl = self.begin(CLAUDE, '''
for mode in ('plan', 'default'): send({'type':'system','subtype':'status','status':None,'permissionMode':mode})
if %r != 'default': modes(read())
ask('rm', 'Bash', {'command': 'rm -rf build'}); wait()
''' % mode + DONE, value)
            self.assertTrue(self.wait_for(lambda: 'rm' in ctrl.get('pending_requests', {})), value)
            self.assertEqual((self.rules(rid), self.changes(rid)), ((value, value), []))
            self.go.touch()
            self.controller.control(rid, {'action': 'answer', 'request_id': 'rm', 'decision': 'decline'})
            self.assertTrue(ctrl['finished'].wait(8))

    def test_claude_cannot_loosen_the_rules_itself(self):
        rid, ctrl = self.begin(CLAUDE, "send({'type':'system','subtype':'status','status':None,'permissionMode':'bypassPermissions'}); modes(read())" + DONE, 'ask')
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual((self.order()[-1], self.rules(rid)), ('default', ('ask', 'ask')))

    def test_the_menu_follows_claude_when_it_leaves_auto_itself(self):
        rid, ctrl = self.begin(CLAUDE, "send({'type':'system','subtype':'status','status':None,'permissionMode':'default'})" + DONE, 'auto')
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual(self.changes(rid), [('ask', 'auto', '')])


class CodexTests(RunTests):
    def params(self, method='thread/start'):
        return next((m['params'] for m in self.sent() if m.get('method') == method), None)

    def test_each_choice_sets_profile_policy_and_reviewer(self):
        for value, wanted in (('ask', (':workspace', 'on-request', 'user')), ('auto', (':workspace', 'on-request', 'auto_review')),
                              ('full', (':danger-full-access', 'never', 'user')), ('read', (':read-only', 'on-request', 'user'))):
            with self.subTest(value):
                self.log.unlink(missing_ok=True)
                rid, ctrl = self.codex(value)
                self.assertTrue(self.wait_for(lambda: self.params('turn/start')))
                params = self.params()
                self.assertEqual((params['permissions'], params['approvalPolicy'], params['approvalsReviewer']), wanted)
                self.controller.control(rid, {'action': 'interrupt'})
                self.assertTrue(ctrl['finished'].wait(10))

    def test_without_a_choice_codex_starts_as_before(self):
        self.codex()
        self.assertTrue(self.wait_for(lambda: self.params('turn/start')))
        self.assertEqual({k: v for k, v in self.params().items() if k != 'cwd'}, {'permissions': ':danger-full-access'})

    def test_a_choice_codex_does_not_allow_fails_instead_of_running_differently(self):
        rid, ctrl = self.codex('full', [':workspace', ':read-only'])
        self.assertTrue(ctrl['finished'].wait(8))
        self.assertEqual(self.store.get(rid)['status'], 'failed')
        self.assertIsNone(self.params())

    def test_a_change_during_the_run_updates_the_thread(self):
        rid, ctrl = self.codex('full', body='''
m = get(); wait(); send({'id': m['id'], 'result': {}})
m = get(); send({'id': m['id'], 'error': {'code': -32600, 'message': 'not now'}})
for line in sys.stdin: pass
''')
        self.assertTrue(self.wait_for(lambda: ctrl.get('begun')))
        self.controller.control(rid, {'action': 'permissions', 'value': 'auto'})
        with self.assertRaises(ValueError):
            self.controller.control(rid, {'action': 'permissions', 'value': 'ask'})
        self.go.touch()
        self.assertTrue(self.wait_for(lambda: not self.store.get(rid)['permissions_previous']))
        self.assertEqual(self.params('thread/settings/update'), {'threadId': 'native', 'permissions': ':workspace',
                                                                 'approvalPolicy': 'on-request', 'approvalsReviewer': 'auto_review'})
        self.assertEqual((self.rules(rid), self.changes(rid)), (('auto', 'auto'), [('auto', 'auto', '')]))
        self.controller.control(rid, {'action': 'permissions', 'value': 'full'})
        self.assertTrue(self.wait_for(lambda: len(self.changes(rid)) == 3))
        self.assertEqual((self.changes(rid)[2], self.rules(rid)), (('auto', 'auto', 'Permissions did not change: not now'), ('auto', 'auto')))

if __name__ == '__main__':
    unittest.main()
