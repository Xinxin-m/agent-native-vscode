import json
import os
import subprocess
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
import broker
import plan_tool
import steps


class PlanToolTests(unittest.TestCase):
    def test_the_server_answers_claude_code(self):
        requests = [{'id': 1, 'method': 'initialize', 'params': {'protocolVersion': '2025-06-18'}}, {'method': 'notifications/initialized'},
                    {'id': 2, 'method': 'tools/list'},
                    {'id': 3, 'method': 'tools/call', 'params': {'name': 'update_plan', 'arguments': {'items': [{'content': 'One', 'status': 'in_progress'}]}}},
                    {'id': 4, 'method': 'tools/call', 'params': {'name': 'update_plan', 'arguments': {'advance': True}}},
                    {'id': 5, 'method': 'tools/call', 'params': {'name': 'other'}}, {'id': 6, 'method': 'resources/list'}, {'id': 7, 'method': 'ping'}]
        sent = ''.join(json.dumps({'jsonrpc': '2.0', **r}) + '\n' for r in requests) + 'not json\n[1]\n'
        config = json.loads(plan_tool.launch_args()[0].split('=', 1)[1])['mcpServers'][plan_tool.SERVER]
        out = subprocess.run([config['command'], *config['args']], input=sent, capture_output=True, text=True, timeout=20)
        replies = {r['id']: r for r in map(json.loads, out.stdout.splitlines())}
        self.assertEqual((sorted(replies), out.stderr), ([1, 2, 3, 4, 5, 6, 7], ''))
        self.assertEqual(replies[1]['result']['protocolVersion'], '2025-06-18')
        self.assertEqual([t['name'] for t in replies[2]['result']['tools']], ['update_plan'])
        self.assertEqual([replies[n]['result']['content'][0]['text'] for n in (3, 4)], ['Plan shown (1 step).', 'Plan updated.'])
        self.assertEqual([replies[n]['error']['code'] for n in (5, 6)], [-32601, -32601])

    def test_a_call_that_shows_nothing_is_an_error(self):
        for wrong in ({}, {'items': []}, {'items': 'x'}, {'items': [{'status': 'pending'}]}, {'items': [{'content': ' '}]}, {'advance': False}):
            self.assertTrue(plan_tool.call(wrong)[1], wrong)
        self.assertFalse(plan_tool.call({'done': [2], 'start': 3})[1])

    def test_the_chat_draws_the_list_and_no_step_for_it(self):
        recorder, turns = steps.Recorder(), [{'role': 'user', 'text': 'Go'}]
        for n, data in enumerate(({'items': [{'content': 'A', 'status': 'in_progress'}, {'content': 'B', 'status': 'pending'}]}, {'advance': True})):
            recorder.call({'id': f'toolu_{n}', 'name': plan_tool.TOOL, 'input': data}, '', turns)
        self.assertEqual([row['status'] for row in recorder.finish('working')['plan']], ['completed', 'in_progress'])
        self.assertNotIn('steps', turns[0])

    def test_going_on_after_a_new_message_keeps_the_list(self):
        turns = [{'role': 'user', 'text': 'Go'}]

        def recorder(*calls):
            made = steps.Recorder()
            made.call({'id': 'a', 'name': plan_tool.TOOL, 'input': {'items': [{'content': c, 'status': 'in_progress' if c == 'A' else 'pending'} for c in 'ABC']}}, '', turns)
            made.prompt()
            for n, data in enumerate(calls):
                made.call({'id': f'b{n}', 'name': plan_tool.TOOL, 'input': data}, '', turns)
            return [row['status'] for row in made.finish('working').get('plan', [])]
        self.assertEqual(recorder(), [])
        self.assertEqual(recorder({'advance': True}), ['completed', 'in_progress', 'pending'])
        self.assertEqual(recorder({'items': [{'content': 'New', 'status': 'in_progress'}]}, {'advance': True}), ['completed'])

    def test_a_refused_list_changes_nothing(self):
        recorder, turns = steps.Recorder(), [{'role': 'user', 'text': 'Go'}]
        for n, items in enumerate(([{'content': 'A', 'status': 'in_progress'}], [], [{'content': ' ', 'status': 'pending'}], 'x', [None])):
            recorder.call({'id': f't{n}', 'name': plan_tool.TOOL, 'input': {'items': items}}, '', turns)
        self.assertEqual([row['content'] for row in recorder.finish('working')['plan']], ['A'])

    def launched(self, provider, host, transport):
        import accounts
        import host_connector
        import pools
        with patch.object(host_connector, 'build_cli_launch', return_value={'argv': ['cli'], 'transport': transport, 'env': {}}), \
                patch.object(pools, 'route', side_effect=lambda launch, *a, **k: launch), patch.object(accounts, '_auto_cfg', return_value={}):
            owner = SimpleNamespace(store=SimpleNamespace(root=__import__('pathlib').Path('/nowhere')))
            return broker.Broker._launch(owner, {'provider': provider, 'cwd': '/work', 'host_id': host})['argv']

    def test_only_claude_chats_on_this_computer_get_the_tool(self):
        self.assertEqual(self.launched('claude', 'mac', 'local'), ['cli', *plan_tool.launch_args()])
        self.assertEqual(self.launched('codex', 'mac', 'local'), ['cli'])
        self.assertEqual(self.launched('claude', 'cluster', 'ssh'), ['cli'])


if __name__ == '__main__':
    unittest.main()
