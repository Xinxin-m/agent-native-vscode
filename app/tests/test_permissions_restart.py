"""A chat's permission choice across a server restart: the provider keeps running, a new broker replays its output.

Fake provider processes only; see test_provider_host.py for how the restart is made."""
import json
import os
import subprocess
import sys
import unittest

import test_provider_host as harness

HEAD = '''import json,sys,time,pathlib
here = pathlib.Path(sys.argv[1])
def send(x): print(json.dumps(x), flush=True)
def read():
    m = json.loads(sys.stdin.readline())
    with (here/'stdin').open('a') as fh: fh.write(json.dumps(m) + '\\n')
    return m
def wait(name):
    while not (here/name).exists(): time.sleep(.02)
'''
CLAUDE = HEAD + '''
def allowed(m): send({'type':'control_response','response':{'request_id':m['request_id'],'subtype':'success'}})
def ask(i): send({'type':'control_request','request_id':i,'request':{'subtype':'can_use_tool','tool_name':'Bash','input':{'command':'make '+i}}})
def message(m):
    send({'type':'user','isReplay':True,'session_id':'s','message':m['message']})
    send({'type':'system','subtype':'background_tasks_changed','session_id':'s','tasks':[{'task_id':'b1','description':'job'}]})
    send({'type':'result','session_id':'s','result':'ok'})
def loop():
    for line in sys.stdin:
        m = json.loads(line)
        with (here/'stdin').open('a') as fh: fh.write(line)
        if m['type'] == 'control_request': allowed(m)
        elif m['type'] == 'user': message(m)
read(); send({'type':'control_response','response':{'request_id':'initialize','subtype':'success'}})
'''
CODEX = HEAD + '''
def loop():
    for line in sys.stdin: pass
send({'id':read()['id'],'result':{}}); read()
send({'id':read()['id'],'result':{'data':[{'id':p,'allowed':True} for p in (':danger-full-access',':workspace',':read-only')]}})
send({'id':read()['id'],'result':{'thread':{'id':'native'}}})
send({'id':read()['id'],'result':{'turn':{'id':'t1'}}})
send({'method':'turn/started','params':{'threadId':'native','turn':{'id':'t1'}}})
'''
# The old service also carries out the controls a test asks for before it is killed.
SERVER = harness.SERVER.replace("'message': 'hello', 'key': ''}})", "'message': 'hello', 'key': '', **{extra!r}}})").replace('''    while True:
        time.sleep(1)
''', '''    import json
    done = 0
    while True:
        path = os.path.join(tmp, 'controls')
        lines = open(path).read().splitlines() if os.path.exists(path) else []
        for line in lines[done:]:
            rid = next(iter(obj.active))
            try: obj.control(rid, json.loads(line)); done += 1
            except ValueError: break
        time.sleep(.05)
''')


class PermissionsRestartTests(unittest.TestCase):
    for _name in ('setUp', 'tearDown', 'read_runs', 'journal', 'until', 'kill', 'new_server'):
        locals()[_name] = getattr(harness.ProviderHostRestartTests, _name)

    def start(self, code, permissions, provider='claude'):
        (self.dir / 'fake.py').write_text(code)
        self.launch['protocol'] = 'claude-stream' if provider == 'claude' else 'app-server'
        extra = {'permissions': permissions, 'provider': provider}
        source = SERVER.format(root=str(harness.ROOT), tmp=self.tmp, launch=self.launch, start=True, extra=extra)
        server = subprocess.Popen([sys.executable, '-c', source], stdin=subprocess.DEVNULL)
        self.servers.append(server)
        self.assertTrue(self.until(lambda: len(self.read_runs()) == 1))
        return server, self.read_runs()[0]['id']

    def control(self, **body):
        with (self.dir / 'controls').open('a') as handle:
            handle.write(json.dumps(body) + '\n')

    def sent(self):
        path = self.dir / 'stdin'
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    def names(self, rid):
        return [e['event'] for e in self.journal(rid)]

    def restart(self, server, rid):
        self.kill(server)
        controller = self.new_server()
        self.assertTrue(self.until(lambda: 'reattached' in self.names(rid)))
        return controller, controller.active[rid]

    def test_the_rules_can_still_change_after_a_restart(self):
        server, rid = self.start(CLAUDE + 'loop()\n', 'full')
        self.assertTrue(self.until(lambda: any(e['data'].get('event', {}).get('type') == 'result' for e in self.journal(rid))))
        controller, ctrl = self.restart(server, rid)
        self.assertEqual(controller.control(rid, {'action': 'permissions', 'value': 'ask'})['run']['permissions'], 'ask')
        controller.control(rid, {'action': 'steer', 'message': 'more', 'request_id': 's1'})
        self.assertTrue(self.until(lambda: len([m for m in self.sent() if m['type'] == 'user']) == 2))
        self.assertEqual([m['request'].get('mode') for m in self.sent() if m['type'] == 'control_request'], [None, 'default', 'default'])

    def test_requests_keep_the_decision_made_before_the_restart(self):
        server, rid = self.start(CLAUDE + '''
allowed(read()); message(read())
ask('waiting'); allowed(read()); wait('a'); ask('accepted'); read(); allowed(read()); ask('answered'); read()
loop()
''', 'ask')
        self.assertTrue(self.until(lambda: self.names(rid).count('approval') == 1))
        self.control(action='permissions', value='full')
        self.assertTrue(self.until(lambda: self.read_runs()[0]['permissions'] == 'full'))
        (self.dir / 'a').touch()
        self.assertTrue(self.until(lambda: 'approval_auto_accepted' in self.names(rid)))
        self.control(action='permissions', value='ask')
        self.assertTrue(self.until(lambda: self.names(rid).count('approval') == 2))
        self.control(action='answer', request_id='answered', decision='decline')
        self.assertTrue(self.until(lambda: 'request_resolved' in self.names(rid)))
        controller, ctrl = self.restart(server, rid)
        self.assertEqual(set(ctrl.get('pending_requests', {})), {'waiting'})
        self.assertEqual(controller.control(rid, {'action': 'answer', 'request_id': 'waiting', 'decision': 'accept'})['ok'], True)
        self.assertTrue(self.until(lambda: any(m.get('response', {}).get('request_id') == 'waiting' for m in self.sent())))

    def test_a_restart_while_the_mode_is_being_set_still_sends_the_message_once(self):
        server, rid = self.start(CLAUDE + "first = read(); wait('go'); allowed(first)\nloop()\n", 'edits')
        self.assertTrue(self.until(lambda: len(self.sent()) == 2))
        controller, ctrl = self.restart(server, rid)
        (self.dir / 'go').touch()
        self.assertTrue(self.until(lambda: any(m['type'] == 'user' for m in self.sent())))
        self.assertTrue(self.until(lambda: ctrl.get('initialized') and not ctrl.get('turn_open')))
        self.assertEqual([m['message']['content'][0]['text'] for m in self.sent() if m['type'] == 'user'], ['hello'])

    def test_rules_first_chosen_during_the_run_do_not_send_the_message_again(self):
        server, rid = self.start(CLAUDE + 'loop()\n', '')
        self.assertTrue(self.until(lambda: any(e['data'].get('event', {}).get('type') == 'result' for e in self.journal(rid))))
        self.control(action='permissions', value='ask')
        self.assertTrue(self.until(lambda: self.read_runs()[0]['permissions'] == 'ask' and len(self.sent()) == 3))
        controller, ctrl = self.restart(server, rid)
        self.assertTrue(self.until(lambda: ctrl.get('initialized')))
        controller.control(rid, {'action': 'steer', 'message': 'more', 'request_id': 's1'})
        self.assertTrue(self.until(lambda: len([m for m in self.sent() if m['type'] == 'user']) == 2))
        self.assertEqual([m['message']['content'][0]['text'] for m in self.sent() if m['type'] == 'user'], ['hello', 'more'])

    def test_a_change_during_the_replay_is_refused_not_lost(self):
        server, rid = self.start(CLAUDE + 'loop()\n', 'edits')
        self.assertTrue(self.until(lambda: any(e['data'].get('event', {}).get('type') == 'result' for e in self.journal(rid))))
        controller, ctrl = self.restart(server, rid)
        ctrl['replaying'] = True
        try:
            with self.assertRaises(ValueError):
                controller.control(rid, {'action': 'permissions', 'value': 'ask'})
        finally:
            ctrl.pop('replaying')
        self.assertEqual(controller.store.get(rid)['permissions'], 'edits')

    def test_a_change_codex_refused_does_not_fail_the_run_after_a_restart(self):
        server, rid = self.start(CODEX + "send({'id':read()['id'],'error':{'code':-32600,'message':'not now'}})\nloop()\n", 'full', 'codex')
        self.assertTrue(self.until(lambda: any(e['data'].get('event', {}).get('method') == 'turn/started' for e in self.journal(rid))))
        self.control(action='permissions', value='ask')
        self.assertTrue(self.until(lambda: self.names(rid).count('permissions') == 2))
        controller, ctrl = self.restart(server, rid)
        run = controller.store.get(rid)
        self.assertEqual((run['status'], run['permissions'], run['permissions_choice']), ('running', 'full', 'full'))


if __name__ == '__main__':
    unittest.main()
