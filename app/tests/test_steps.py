import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import indexer
import steps

SID = '11111111-1111-4111-8111-111111111111'
KEY = 'claude-' + SID


class Transcript(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.addCleanup(patch.stopall)
        self.root = Path(self.temp.name)
        self.path = self.root / '.claude/projects/-work' / (SID + '.jsonl')
        self.path.parent.mkdir(parents=True)
        self.clock = 0
        config = dict(indexer.DEFAULT_CONFIG, claude_projects_root=str(self.root / '.claude/projects'),
                      codex_sessions_root=str(self.root / 'none'), codex_index=str(self.root / 'names'))
        patch.object(indexer, 'configured_profiles', return_value=[]).start()
        patch.object(indexer, 'load_config', return_value=config).start()
        patch.object(indexer, 'INDEX', str(self.root / 'index.json')).start()
        patch.object(indexer, 'CHATS', str(self.root / 'chats')).start()
        steps._cache.clear()

    def put(self, kind, content=None, **extra):
        self.clock += 1
        row = {'type': kind, 'timestamp': f'2026-12-01T10:{self.clock // 60:02}:{self.clock % 60:02}.000Z', **extra}
        if kind == 'queue-operation':
            row['content'] = content
        elif content is not None:
            row['message'] = {'role': kind, 'content': content, **({'stop_reason': extra.pop('stop', 'tool_use')} if kind == 'assistant' else {})}
        with self.path.open('a') as handle:
            handle.write(json.dumps(row) + '\n')
        for held in steps._cache.values():
            held['at'] = float('-inf')

    def ask(self, text):
        self.put('user', text)

    def say(self, text, stop='tool_use'):
        self.put('assistant', [{'type': 'text', 'text': text}], stop=stop)

    def call(self, call_id, name, **data):
        self.put('assistant', [{'type': 'tool_use', 'id': 'toolu_' + call_id, 'name': name, 'input': data}])

    def result(self, call_id, text='ok', error=False, detail=None):
        block = {'type': 'tool_result', 'tool_use_id': 'toolu_' + call_id, 'content': text}
        self.put('user', [dict(block, is_error=True) if error else block], **({'toolUseResult': detail} if detail else {}))

    def chat(self):
        return indexer.parse_claude(str(self.path))

    def shown(self):
        return [(turn['role'], turn['text'], [(s['label'], s['at']) for s in turn.get('steps', [])]) for turn in self.chat()['turns']]


class StepTests(Transcript):
    def test_steps_sit_between_the_messages_and_turns_do_not_move(self):
        self.ask('Fix it')
        self.call('one', 'Bash', command='ls', description='Check the folder')
        self.result('one')
        self.say('First.')
        self.call('two', 'Read', file_path='/work/plan.md')
        self.result('two')
        self.say('Second.', 'end_turn')
        self.assertEqual(self.shown(), [('user', 'Fix it', [('Checked the folder', 6)]),
                                        ('assistant', 'First.\n\nSecond.', [('Read plan.md', 6)])])

    def test_text_and_tool_in_one_record_keep_their_order(self):
        self.ask('Go')
        self.put('assistant', [{'type': 'text', 'text': 'Looking.'}, {'type': 'tool_use', 'id': 'toolu_a', 'name': 'Glob', 'input': {'pattern': '*.md'}}])
        self.say('Done.', 'end_turn')
        turn = self.chat()['turns'][1]
        self.assertEqual((turn['text'], turn['steps'][0]['at']), ('Looking.\n\nDone.', 8))

    def test_result_closes_a_step_and_marks_a_failure(self):
        self.ask('Go')
        self.call('open', 'Bash', command='sleep 9')
        step = self.chat()['turns'][0]['steps'][0]
        self.assertEqual((step['doing'], 'end' in step), ('Running a “sleep” command', False))
        self.result('open', 'boom', error=True)
        step = self.chat()['turns'][0]['steps'][0]
        self.assertTrue(step['error'])
        self.assertTrue(step['end'])
        self.assertNotIn('doing', step)

    def test_offsets_count_as_the_browser_does(self):
        self.ask('Go')
        self.say('🚀🎉 Starting. The 𝑥 is **ready**')
        self.call('one', 'Bash', command='ls')
        self.say('All 🎉 done.')
        self.call('two', 'Bash', command='ls')
        turn = self.chat()['turns'][1]
        text = turn['text'].encode('utf-16-le')
        cuts = [text[:step['at'] * 2].decode('utf-16-le') for step in turn['steps']]
        self.assertEqual(cuts, ['🚀🎉 Starting. The 𝑥 is **ready**', turn['text']])

    def test_records_repeated_by_a_resumed_session_show_once(self):
        self.ask('Go')
        for _ in range(2):
            self.call('same', 'Bash', command='ls')
            self.result('same')
        self.assertEqual(len(self.chat()['turns'][0]['steps']), 1)

    def test_subagent_records_are_not_steps_of_the_chat(self):
        self.ask('Go')
        self.put('assistant', [{'type': 'tool_use', 'id': 'toolu_side', 'name': 'Bash', 'input': {}}], isSidechain=True)
        self.put('assistant', [{'type': 'tool_use', 'id': 'toolu_child', 'name': 'Bash', 'input': {}}], parentToolUseId='toolu_x')
        self.assertNotIn('steps', self.chat()['turns'][0])

    def test_labels(self):
        for name, data, done, doing in (
                ('Bash', {'description': 'Build and install the app'}, 'Built and installed the app', 'Building and installing the app'),
                ('Bash', {'description': 'Quarterly numbers'}, 'Quarterly numbers', 'Quarterly numbers'),
                ('Bash', {'command': 'TOKEN=secret /usr/bin/git push https://user:pw@host'}, 'Ran a “git” command', 'Running a “git” command'),
                ('Bash', {'command': '"$X" --password hunter2'}, 'Ran a command', 'Running a command'),
                ('Bash', {'command': 'PASS="correct horse battery" ./deploy.sh'}, 'Ran a command', 'Running a command'),
                ('Bash', {'command': 'KEYS=(alpha hunter2) ./x'}, 'Ran a command', 'Running a command'),
                ('Bash', {'command': 'cd /work && ls'}, 'Ran a “ls” command', 'Running a “ls” command'),
                ('WebFetch', {'url': 'https://me:pw@example.com/a?token=1'}, 'Read example.com', 'Reading example.com'),
                ('Agent', {}, 'Ran a subagent', 'Running a subagent'),
                ('Workflow', {'script': "export const meta = {\n name: 'a',\n description: 'Review the plan',\n}"}, 'Ran workflow: Review the plan', 'Running workflow: Review the plan'),
                ('mcp__Claude_Browser__read_page', {}, 'Used read page (Claude Browser)', 'Using read page (Claude Browser)'),
                ('mcp__1a59c906-04da-521d-bda7-7f71b9f9e01c__batch', {}, 'Used batch', 'Using batch'),
                ('Edit', None, 'Edited a file', 'Editing a file')):
            self.assertEqual(steps.label(name, data), (done, doing), name)
        self.assertLessEqual(len(steps.label('Bash', {'description': 'word ' * 90})[0]), steps.LABEL_MAX + 3)


class PlanTests(Transcript):
    def plan(self):
        return [(row['content'], row['status']) for row in self.chat().get('plan', [])]

    def test_claude_app_list_advances_by_step_and_by_number(self):
        self.ask('Go')
        tool = 'mcp__ccd_turn__update_plan'
        self.call('p1', tool, items=[{'content': c, 'status': 'in_progress' if c == 'A' else 'pending'} for c in 'ABCD'])
        self.call('p2', tool, advance=True)
        self.assertEqual(self.plan(), [('A', 'completed'), ('B', 'in_progress'), ('C', 'pending'), ('D', 'pending')])
        self.call('p3', tool, done=[2], start=4)
        self.assertEqual(self.plan(), [('A', 'completed'), ('B', 'completed'), ('C', 'pending'), ('D', 'in_progress')])
        self.assertNotIn('steps', self.chat()['turns'][0])
        self.say('Done.', 'end_turn')
        self.assertEqual(self.plan()[3], ('D', 'completed'))
        self.ask('Another request')
        self.assertEqual(self.plan(), [])

    def test_bad_list_input_is_ignored(self):
        self.ask('Go')
        for data in ({'items': 'nonsense'}, {'items': [1, None]}, {'done': [True, 99, 'x'], 'start': None}, {'done': 3}):
            self.call(str(self.clock), 'mcp__ccd_turn__update_plan', **data)
        self.assertEqual(self.plan(), [])

    def test_todos_and_tasks(self):
        self.ask('Go')
        self.call('t1', 'TodoWrite', todos=[{'content': 'A', 'status': 'completed'}, {'content': 'B', 'status': 'in_progress'}])
        self.assertEqual(self.plan(), [('A', 'completed'), ('B', 'in_progress')])
        self.call('c1', 'TaskCreate', subject='One')
        self.result('c1', 'Task #1 created successfully: One', detail={'task': {'id': '1', 'subject': 'One'}})
        self.call('c2', 'TaskCreate', subject='Two')
        self.result('c2', 'Task #2 created successfully: Two')
        self.call('u1', 'TaskUpdate', taskId='2', status='in_progress')
        self.result('u1', 'Updated task #2')
        self.assertEqual(self.plan(), [('One', 'pending'), ('Two', 'in_progress')])
        self.ask('Next')
        self.assertEqual(len(self.plan()), 2, 'an unfinished task list outlives one message')


class BackgroundTests(Transcript):
    def start(self):
        self.ask('Go')
        self.call('b', 'Bash', command='make', description='Build the pages', run_in_background=True)
        self.result('b', detail={'backgroundTaskId': 'b1'})
        self.call('w', 'Workflow', script="description: 'Review the plan'")
        self.result('w', detail={'status': 'async_launched', 'taskId': 'w1', 'runId': 'wf_abcd-1'})
        self.call('m', 'Monitor', description='errors in the log')
        self.result('m', detail={'taskId': 'm1', 'persistent': True})
        self.call('a', 'Agent', description='Compare the drafts')
        self.result('a', detail={'status': 'async_launched', 'agentId': 'a1'})

    def notice(self, task, status='completed', kind='queue-operation'):
        text = f'<task-notification>\n<task-id>{task}</task-id>\n' + (f'<status>{status}</status>\n' if status else '') + '</task-notification>'
        if kind == 'user':
            self.put('user', text, origin={'kind': 'task-notification'})
        elif kind == 'attachment':
            self.put('attachment', attachment={'type': 'queued_command', 'commandMode': 'task-notification', 'prompt': text})
        else:
            self.put(kind, operation='enqueue', content=text)

    def running(self):
        return [(row['id'], row['kind'], row['label']) for row in self.chat().get('background', [])]

    def test_background_work_runs_until_its_notice(self):
        self.start()
        self.assertEqual(self.running(), [('b1', 'command', 'Building the pages'), ('w1', 'workflow', 'Review the plan'),
                                          ('m1', 'monitor', 'errors in the log'), ('a1', 'agent', 'Comparing the drafts')])
        self.notice('m1', status='')
        self.assertEqual(len(self.running()), 4, 'a monitor event is not its end')
        self.notice('b1')
        self.notice('w1', 'failed', 'user')
        self.notice('a1', 'killed', 'attachment')
        self.call('s', 'TaskStop', task_id='m1')
        self.result('s')
        self.assertEqual(self.running(), [])

    def test_a_command_that_prints_a_notice_ends_nothing(self):
        self.start()
        self.call('p', 'Bash', command='cat log')
        self.result('p', '<task-notification><task-id>b1</task-id><status>completed</status></task-notification>')
        self.ask('Why does it say <task-notification><task-id>b1</task-id><status>completed</status></task-notification> here?')
        self.assertEqual(len(self.running()), 4)

    def test_a_background_step_keeps_its_running_words(self):
        self.start()
        found = {s['id']: s.get('doing') for s in self.chat()['turns'][0]['steps']}
        self.assertEqual(found['toolu_b'], 'Building the pages')
        self.notice('b1')
        self.assertIsNone({s['id']: s.get('doing') for s in self.chat()['turns'][0]['steps']}['toolu_b'])

    def test_a_repeated_notice_does_not_end_a_resumed_agent(self):
        self.start()
        self.notice('a1')
        self.call('msg', 'SendMessage', to='a1', message='More')
        self.result('msg', detail={'resumedAgentId': 'a1'})
        self.notice('a1', kind='user')
        self.assertIn('a1', [row[0] for row in self.running()])
        self.notice('a1', status='failed')
        self.assertNotIn('a1', [row[0] for row in self.running()])

    def test_a_resumed_subagent_runs_again(self):
        self.start()
        self.notice('a1')
        self.assertIn('a1', self.chat()['agents_done'])
        self.call('msg', 'SendMessage', to='a1', message='And the second draft')
        self.result('msg', detail={'success': True, 'message': 'x', 'resumedAgentId': 'a1'})
        self.assertIn(('a1', 'agent', 'Comparing the drafts'), self.running())
        self.assertNotIn('agents_done', self.chat())

    def test_work_ends_with_its_process(self):
        self.start()
        chat = self.chat()
        self.assertEqual(steps.background(chat, None, None), [])
        began = steps._epoch('2026-12-01T10:00:00')
        self.assertEqual(len(steps.background(chat, {'startedAt': began * 1000}, None)), 4)
        self.assertEqual(steps.background(chat, {'startedAt': (began + 3600) * 1000}, None), [])
        self.assertEqual(len(steps.background(chat, None, '2026-12-01T10:00:00.000Z')), 4)


class WorkflowTests(Transcript):
    RUN = 'wf_abcd-1'

    def setUp(self):
        super().setUp()
        patch.object(steps, '_born', return_value=0).start()  # Made-up files are all made now.

    def launch(self, call='w', task='w1', **more):
        self.call(call, 'Workflow', script="description: 'Review the plan'", **more)
        self.result(call, detail={'status': 'async_launched', 'taskId': task, 'runId': self.RUN, 'workflowName': 'review-plan'})

    def agent(self, name, start, end=None, phase='Review', last=None, error=False):
        """start and end count seconds as the made-up clock does; last: when a stopped one was last heard."""
        folder = self.path.with_suffix('') / 'subagents/workflows' / self.RUN
        folder.mkdir(parents=True, exist_ok=True)
        with (folder / 'journal.jsonl').open('a') as handle:
            handle.write(json.dumps({'type': 'started', 'key': name, 'agentId': name, 'label': 'review:' + name, 'phase': phase}) + '\n')
            if end:
                handle.write(json.dumps({'type': 'result', 'key': name, 'agentId': name, 'result': 'private'}) + '\n')
        file = folder / f'agent-{name}.jsonl'
        file.write_text(json.dumps({'type': 'user', 'timestamp': f'2026-12-01T10:00:{start:06.3f}Z'}) + '\n'
                        + (json.dumps({'type': 'assistant', 'isApiErrorMessage': True}) + '\n' if error else ''))
        at = steps._epoch('2026-12-01T10:00:00') + (end or last or start)
        os.utime(file, (at, at))

    def report(self, task='w1', status='completed', agents=(), ms=9000):
        folder = self.path.with_suffix('') / 'workflows'
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f'{self.RUN}.json').write_text(json.dumps({'taskId': task, 'status': status, 'durationMs': ms, 'result': 'private', 'workflowProgress': [
            {'type': 'workflow_phase', 'title': 'Review'}, *({'type': 'workflow_agent', 'phaseTitle': 'Review', **a} for a in agents)]}))

    def notice(self, task='w1', status='completed'):
        self.put('queue-operation', f'<task-notification>\n<task-id>{task}</task-id>\n<status>{status}</status>\n</task-notification>')

    def cards(self, running=('toolu_w',)):
        return steps.workflows(self.chat(), set(running))

    def test_running_agents_come_from_the_journal(self):
        self.ask('Go')
        self.launch()
        self.assertEqual(self.cards()['toolu_w'], {'name': 'review-plan', 'since': '2026-12-01T10:00:03.000Z', 'state': 'running', 'agents': []})
        self.agent('soil', 4, 9)
        self.agent('sun', 5)
        card = self.cards()['toolu_w']
        self.assertEqual(card['agents'], [{'label': 'review:soil', 'phase': 'Review', 'state': 'done', 'ms': 5000},
                                          {'label': 'review:sun', 'phase': 'Review', 'state': 'running', 'since': (steps._epoch('2026-12-01T10:00:05')) * 1000}])
        self.assertNotIn('private', json.dumps(card))
        self.assertEqual([a['state'] for a in self.cards(running=())['toolu_w']['agents']], ['done', 'stopped'], 'the process is gone')

    def test_the_report_has_the_last_word(self):
        self.ask('Go')
        self.launch()
        self.agent('soil', 4)
        self.report(agents=[{'label': 'a', 'state': 'done', 'startedAt': 1, 'durationMs': 1500, 'resultPreview': 'private'}, {'label': 'b', 'state': 'error', 'startedAt': 1},
                            {'label': 'c', 'state': 'progress', 'startedAt': 1}, {'label': 'd', 'queuedAt': 1}])
        card = self.cards()['toolu_w']
        self.assertEqual((card['state'], card['ms'], [a['state'] for a in card['agents']], card['agents'][0]['ms']), ('done', 9000, ['done', 'failed', 'stopped', 'stopped'], 1500))
        self.assertNotIn('private', json.dumps(card))
        self.report(status='killed')
        self.assertEqual(self.cards()['toolu_w']['state'], 'stopped')
        for broken in ('', '[]', '{"taskId": "w1", "workflowProgress": [1, null]}'):
            (self.path.with_suffix('') / 'workflows' / f'{self.RUN}.json').write_text(broken)
            self.assertIn(self.cards()['toolu_w']['state'], ('running', 'stopped'))

    def test_a_resumed_run_leaves_the_first_card_alone(self):
        self.ask('Go')
        self.launch()                                  # seconds 2 and 3
        self.agent('soil', 4, 6)
        self.agent('sun', 5)
        self.clock = 9
        self.notice(status='killed')                   # second 10
        self.clock = 19
        self.launch('again', 'w2', resumeFromRunId=self.RUN)
        self.agent('rain', 25)
        first, second = (self.cards(running=('toolu_again',))[k] for k in ('toolu_w', 'toolu_again'))
        self.assertEqual((first['state'], first['ms'], [(a['label'], a['state']) for a in first['agents']]),
                         ('stopped', 7000, [('review:soil', 'done'), ('review:sun', 'stopped')]))
        self.assertEqual((second['state'], [(a['label'], a['state']) for a in second['agents']]),
                         ('running', [('review:soil', 'done'), ('review:rain', 'running')]))
        self.report(task='w2', agents=[{'label': 'new', 'state': 'done', 'startedAt': 1}])
        first, second = (self.cards(running=())[k] for k in ('toolu_w', 'toolu_again'))
        self.assertEqual((first['agents'][0]['label'], second['agents'][0]['label']), ('review:soil', 'new'))

    def test_launches_a_moment_apart_keep_their_own_agents(self):
        self.ask('Go')
        self.launch()
        self.agent('soil', 4, 5)
        self.agent('sun', 5, last=9.9)
        self.clock = 9
        self.notice(status='killed')                    # second 10
        self.launch('again', 'w2', resumeFromRunId=self.RUN)  # called in second 11
        self.agent('rain', 11.5)
        found = {k: [(a['label'], a['state']) for a in c['agents']] for k, c in self.cards(running=('toolu_again',)).items()}
        self.assertEqual(found, {'toolu_w': [('review:soil', 'done'), ('review:sun', 'stopped')],
                                 'toolu_again': [('review:soil', 'done'), ('review:rain', 'running')]})

    def test_a_run_cut_off_with_its_process_does_not_take_the_next_one_s_agents(self):
        self.ask('Go')
        self.launch()
        self.agent('soil', 4, 5)
        self.agent('sun', 5)
        self.clock = 29
        self.launch('again', 'w2', resumeFromRunId=self.RUN)
        self.agent('rain', 35, 36)
        self.agent('wind', 37)
        first, second = (self.cards(running=('toolu_again',))[k] for k in ('toolu_w', 'toolu_again'))
        self.assertEqual([a['label'] for a in first['agents']], ['review:soil', 'review:sun'])
        self.assertEqual([a['label'] for a in second['agents']], ['review:soil', 'review:rain', 'review:wind'])
        self.assertEqual((first['state'], first['ms']), ('stopped', 27000))

    def test_an_agent_that_gave_up_reads_as_failed_before_the_run_ends(self):
        self.ask('Go')
        self.launch()
        self.agent('soil', 4, last=8, error=True)
        self.agent('sun', 4)
        self.assertEqual([(a['state'], a.get('ms')) for a in self.cards()['toolu_w']['agents']], [('failed', 4000), ('running', None)])

    def test_an_agent_whose_file_opens_with_older_records_counts(self):
        self.ask('Go')
        self.clock = 9
        self.launch()
        self.agent('soil', 12)
        file = self.path.with_suffix('') / 'subagents/workflows' / self.RUN / 'agent-soil.jsonl'
        file.write_text('{"type": "attachment", "timestamp": "2026-12-01T09:00:00.000Z"}\n{"type": "assistant", "timestamp": "2026-12-01T10:00:13.000Z"}\n')
        self.assertEqual([(a['label'], a['since'] - steps._ms('2026-12-01T10:00:00')) for a in self.cards()['toolu_w']['agents']], [('review:soil', 13000)])
        with patch.object(steps, '_born', return_value=steps._ms('2026-12-01T10:00:12.500Z')):
            steps._files.clear()
            self.assertEqual(self.cards()['toolu_w']['agents'][0]['since'], steps._ms('2026-12-01T10:00:12.500Z'))

    def test_waiting_for_permission_is_not_running_time(self):
        self.ask('Go')
        self.call('w', 'Workflow', script='x')
        self.clock = 40
        self.result('w', detail={'status': 'async_launched', 'taskId': 'w1', 'runId': self.RUN, 'workflowName': 'x'})
        self.assertEqual(self.cards()['toolu_w']['since'], '2026-12-01T10:00:41.000Z')

    def test_polls_send_only_what_can_still_change(self):
        self.ask('Go')
        self.launch()
        self.agent('soil', 4, 9)
        first = steps.steps({'key': KEY})
        self.assertEqual(first['workflows']['toolu_w']['state'], 'stopped')
        self.assertIn('toolu_w', steps.steps({'key': KEY, 'revision': first['revision'], 'have': '0'})['workflows'], 'no end is recorded')
        self.notice()
        ended = steps.steps({'key': KEY, 'revision': first['revision'], 'have': '0'})
        self.assertEqual(ended['workflows']['toolu_w']['state'], 'done')
        self.assertEqual(steps.steps({'key': KEY, 'revision': ended['revision'], 'have': '0'})['workflows'], {})

    def test_background_line_counts_the_agents(self):
        self.ask('Go')
        self.launch()
        self.agent('soil', 4, 9)
        self.agent('sun', 5)
        shown = steps.steps({'key': KEY, 'run_since': '2026-12-01T10:00:00.000Z'})
        self.assertEqual(shown['background'][0]['agents'], {'done': 1, 'total': 2, 'running': ['review:sun']})

    def test_run_ids_cannot_leave_the_chat_folder(self):
        for run in ('../../x', 'wf_../../../x', '', None):
            self.assertEqual(steps._workflow_folder(str(self.path), run), '')
        inside = str(self.path.with_suffix('') / 'subagents/agent-a1.jsonl')
        self.assertEqual(steps._workflow_folder(inside, self.RUN), str(self.path.with_suffix('')))


class RouteTests(Transcript):
    def get(self, **params):
        return steps.steps({'key': KEY, **{k: str(v) for k, v in params.items()}})

    def test_whole_chat_first_then_only_what_can_change(self):
        for n in range(3):
            self.ask(f'Question {n}')
            self.say(f'Answer {n}', 'end_turn')
        first = self.get()
        self.assertEqual((first['from'], len(first['turns'])), (0, 6))
        self.assertNotIn('turns', self.get(revision=first['revision'], have=4))
        self.say('More.', 'end_turn')
        again = self.get(revision=first['revision'], have=4)
        self.assertEqual((again['from'], again['turns'][-1]['text']), (4, 'Answer 2\n\nMore.'))
        for revision, have in (('', 4), ('junk', 4), (first['revision'], 'x'), ('00000000:1:a', 4),
                               (first['revision'].replace(':', ':9', 1), 4)):
            self.assertEqual(self.get(revision=revision, have=have)['from'], 0, revision)

    def test_a_continued_chat_shows_what_was_asked(self):
        self.ask('Continue work handed off from codex session x.\n<context>\nCurrent user request:\nold\n</context>\n\nCurrent user request:\nMake it shorter')
        self.call('a', 'Bash', command='ls')
        turn = self.get()['turns'][0]
        self.assertEqual((turn['text'], turn['steps'][0]['at']), ('Make it shorter', 15))

    def test_attached_files_are_listed_apart_from_the_text(self):
        self.ask('Read it' + steps.ATTACHED + 'a.pdf: /tmp/a: b.pdf\nc.txt: /tmp/c.txt')
        turn = self.get()['turns'][0]
        self.assertEqual((turn['text'], turn['attachments']), ('Read it', [{'name': 'a.pdf', 'path': '/tmp/a: b.pdf'}, {'name': 'c.txt', 'path': '/tmp/c.txt'}]))

    def test_messages_that_share_a_turn_keep_their_words(self):
        self.ask('Read it' + steps.ATTACHED + 'a.pdf: /tmp/a.pdf')
        self.ask('Wait, only page 2.\nNote: skip the intro' + steps.ATTACHED + 'b.pdf: /tmp/b.pdf')
        turn = self.get()['turns'][0]
        self.assertEqual(turn['text'], 'Read it\n\nWait, only page 2.\nNote: skip the intro')
        self.assertEqual([a['name'] for a in turn['attachments']], ['a.pdf', 'b.pdf'])

    def test_library_s_own_request_is_not_the_user_s(self):
        from quota_failover import CONTINUE
        self.ask('Continue work handed off from claude session x.\n<context>\nold' + steps.HANDED_OFF + CONTINUE)
        self.assertTrue(self.get()['turns'][0]['internal_handoff_seed'])

    def test_account_switch_seed_stays_marked(self):
        self.ask('Seed')
        with patch.object(indexer, 'mark_quota_handoff_seed', side_effect=lambda chat: chat['turns'][0].update(internal_handoff_seed=True)):
            self.assertTrue(self.get()['turns'][0]['internal_handoff_seed'])

    def test_newer_copy_on_another_computer_wins(self):
        self.ask('Go')
        for node, at, supported in (('mac', '2027', True), ('mac+cluster', '2027', False), ('mac+cluster', '2026-01', True)):
            Path(indexer.INDEX).write_text(json.dumps({KEY: {'node': node, 'ts_last': at}}))
            self.assertEqual(self.get()['supported'], supported, node)

    def test_reading_never_writes(self):
        self.ask('Go')
        self.say('Done.', 'end_turn')
        before = sorted(str(p) for p in self.root.rglob('*'))
        self.get()
        self.assertEqual(sorted(str(p) for p in self.root.rglob('*')), before)

    def test_other_chats_are_not_served(self):
        for key in ('', 'codex-' + SID, 'claude-../../etc/passwd', 'claude-*', 'claude-22222222-2222-4222-8222-222222222222'):
            self.assertEqual(steps.steps({'key': key}), {'ok': True, 'supported': False}, key)

    def status(self, folder='.claude', name='a', **row):
        sessions = self.root / folder / 'sessions'
        sessions.mkdir(parents=True, exist_ok=True)
        (sessions / f'{name}.json').write_text(json.dumps({'pid': os.getpid(), 'sessionId': SID, 'status': 'busy', 'startedAt': 1, **row}))

    def test_working_follows_the_live_process(self):
        self.ask('Go')
        self.assertFalse(self.get()['working'])
        self.status(statusUpdatedAt=77)
        (self.root / '.claude/sessions/b.json').write_text('')
        self.assertEqual([self.get()[k] for k in ('working', 'busy_since')], [True, 77])
        self.status(status='idle')
        self.assertEqual([self.get()[k] for k in ('alive', 'working', 'waiting')], [True, False, False])
        self.status(status='waiting')
        self.assertEqual([self.get()[k] for k in ('working', 'waiting')], [False, True])
        self.status(procStart='Mon Jan  1 00:00:00 2001')
        self.assertFalse(self.get()['alive'], 'a recycled process id is not this chat')

    def test_another_account_keeps_its_own_status_files(self):
        self.ask('Go')
        self.status(status='idle')
        self.status('second', status='busy')
        self.assertFalse(self.get()['working'])
        with patch.object(indexer, 'configured_profiles', return_value=[{'tool': 'claude', 'config_dir': str(self.root / 'second')}]):
            self.assertTrue(self.get()['working'])

    def test_a_subagent_has_its_own_state(self):
        self.ask('Go')
        self.call('b', 'Agent', description='Compare')
        self.result('b', detail={'status': 'async_launched', 'agentId': 'a1'})
        self.status()
        main, folder = self.path, self.path.with_suffix('') / 'subagents'
        folder.mkdir(parents=True)
        self.path = folder / 'agent-a1.jsonl'
        self.put('user', 'Compare', isSidechain=True, agentId='a1')
        self.put('assistant', [{'type': 'tool_use', 'id': 'toolu_in', 'name': 'Bash', 'input': {}}], isSidechain=True, agentId='a1')

        def child():
            return steps.steps({'key': KEY + '-agent-a1'})
        self.assertEqual(child()['turns'][0]['steps'][0]['label'], 'Ran a command')
        self.status(status='idle')
        self.assertTrue(child()['working'], 'it runs in the background of an idle parent')
        self.status(status='waiting')
        self.assertFalse(child()['waiting'])
        self.status(startedAt=int(time.time() * 1000))
        self.assertFalse(child()['working'], 'cut off with an earlier process')
        self.status()
        self.path, child_path = main, self.path
        self.put('queue-operation', '<task-notification><task-id>a1</task-id><status>killed</status></task-notification>')
        self.assertFalse(child()['working'], 'stopped by its parent')
        self.call('front', 'Agent', description='Look again')
        self.assertFalse(child()['working'], 'its parent runs another one')
        child_path.with_suffix('.meta.json').write_text(json.dumps({'toolUseId': 'toolu_front'}))
        self.assertTrue(child()['working'], 'its parent waits for it')
        self.result('front', 'interrupted', error=True)
        self.assertFalse(child()['working'], 'interrupted')

        self.path = child_path
        self.put('assistant', [{'type': 'tool_use', 'id': 'toolu_deep', 'name': 'Agent', 'input': {}}], isSidechain=True, agentId='a1')
        self.path = folder / 'agent-b2.jsonl'
        self.put('user', 'Deeper', isSidechain=True, agentId='b2')
        self.path.with_suffix('.meta.json').write_text(json.dumps({'toolUseId': 'toolu_deep', 'parentAgentId': 'a1'}))
        self.assertTrue(steps.steps({'key': KEY + '-agent-b2'})['working'], 'started by another subagent')
        self.path = child_path

    def test_detail_is_read_from_the_transcript_and_cut(self):
        self.ask('Go')
        self.call('long', 'Bash', command='print', description='Print a lot')
        self.assertIsNone(steps.detail({'key': KEY, 'id': 'toolu_long'})['result'])
        self.result('long', [{'type': 'text', 'text': 'x' * (steps.DETAIL_MAX + 10)}, {'type': 'image'}])
        shown = steps.detail({'key': KEY, 'id': 'toolu_long'})
        self.assertEqual(shown['input'], 'print')
        self.assertLess(len(shown['result']), steps.DETAIL_MAX + 60)
        self.assertEqual(steps.detail({'key': KEY, 'id': 'toolu_other'})[1], 404)
        self.assertEqual(steps.detail({'key': 'claude-../x', 'id': 'toolu_long'})[1], 404)


if __name__ == '__main__':
    unittest.main()
