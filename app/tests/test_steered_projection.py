import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import indexer
import stream

from stream import claude_steered_projection, merge_steered_projection


def event(kind, second, **data):
    return {'event': kind, 'ts': f'2026-12-11T19:42:{second:02d}Z', 'data': data}


def turn(role, second, text):
    return dict(role=role, ts=event('', second)['ts'], text=text)


class SteeredProjectionTests(unittest.TestCase):

    def test_reply_stays_below_the_steer_and_before_a_newer_prompt(self):
        events = [
            event('delta', 2, text='Still checking.'),
            event('steered', 4, message='Why stalled?', action='steer'),
            event('delta', 5, text='The background command '),
            event('delta', 6, text='exited.'),
        ]
        projected = claude_steered_projection(events, 'Check this', event('', 0)['ts'])
        saved = [
            turn('user', 1, 'Check this'),
            turn('assistant', 2, 'Still checking.'),
            turn('user', 11, 'A newer question'),
        ]
        result = merge_steered_projection(saved, projected)
        self.assertEqual([r['text'] for r in result], [
            'Check this', 'Still checking.', 'Why stalled?',
            'The background command exited.', 'A newer question',
        ])
        self.assertEqual(merge_steered_projection(result, projected), result)

    def test_native_merged_replies_and_a_repeated_followup_remain_distinct(self):
        events = [
            event('steered', 6, message='Continue', action='steer'),
            event('delta', 8, text='Second answer.'),
            event('steered', 9, message='Continue', action='steer'),
            event('delta', 10, text='Third answer.'),
        ]
        projected = claude_steered_projection(events, 'Continue', event('', 0)['ts'])
        saved = [
            turn('user', 0, 'Continue'),
            turn('assistant', 4, 'First answer.'),
            turn('user', 5, 'Continue'),
            turn('assistant', 8, 'Second answer.\n\nEarlier tool context.'),
        ]
        self.assertEqual([r['text'] for r in merge_steered_projection(saved, projected)], [
            'Continue', 'First answer.', 'Continue', 'Second answer.\n\nEarlier tool context.',
            'Continue', 'Third answer.',
        ])


    def test_persist_keeps_the_receipt_and_root_reply_in_the_indexed_chat(self):
        events = [
            event('steered', 2, message='Why stalled?'),
            event('provider_event', 3, event={'type': 'stream_event', 'parent_tool_use_id': 'child'}),
            event('delta', 3, text='Child activity.'),
            event('provider_event', 4, event={'type': 'stream_event', 'session_id': 'root'}),
            event('delta', 4, text='It exited.'),
        ]
        started = event('', 0)['ts']
        projection = claude_steered_projection(events, 'Check the command', started, 'root')
        with tempfile.TemporaryDirectory() as directory:
            chats = Path(directory) / 'chats'
            index = Path(directory) / 'index.json'
            index.write_text(json.dumps({'claude-root': {'n_user': 0}}))
            with patch.multiple(stream, CHATS=str(chats), INDEX=str(index)):
                for _ in range(2):
                    stream._persist('claude-root', 'claude', 'root', '/fixture', '',
                                    'Check the command', 'Child activity. It exited.',
                                    True, started, event('', 6)['ts'], projection=projection)
            record = json.loads((chats / 'claude-root.json').read_text())
            self.assertEqual([r['text'] for r in record['turns']],
                             ['Check the command', 'Why stalled?', 'It exited.'])
            indexed = json.loads(index.read_text())['claude-root']
            self.assertEqual((indexed['n_user'], indexed['n_answer']), (2, 1))
            self.assertEqual(indexed['last_assistant_ts'], event('', 4)['ts'])

    def persist(self, saved, message, reply, started, ended):
        with tempfile.TemporaryDirectory() as directory:
            chats = Path(directory) / 'chats'
            chats.mkdir()
            index = Path(directory) / 'index.json'
            counts = {'n_user': sum(r['role'] == 'user' for r in saved), 'n_asst': 1, 'n_answer': 1}
            index.write_text(json.dumps({'codex-root': dict(counts)}))
            (chats / 'codex-root.json').write_text(json.dumps(dict(counts, turns=saved)))
            with patch.multiple(stream, CHATS=str(chats), INDEX=str(index)):
                stream._persist('codex-root', 'codex', 'root', '/fixture', '', message, reply, False, started, ended)
            return (json.loads((chats / 'codex-root.json').read_text()),
                    json.loads(index.read_text())['codex-root'])

    def test_a_run_with_a_later_prompt_is_not_repeated_below_its_own_replies(self):
        saved = [turn('user', 1, 'First'), turn('assistant', 3, 'Reply one.'),
                 turn('user', 5, 'Second'), turn('assistant', 8, 'Reply two.')]
        chat, record = self.persist(saved, 'First', 'Reply two.', event('', 0)['ts'], event('', 9)['ts'])
        self.assertEqual([r['text'] for r in chat['turns']], ['First', 'Reply one.', 'Second', 'Reply two.'])
        self.assertEqual(record['n_user'], 2)

    def test_only_the_unrecorded_end_of_a_reply_is_added(self):
        saved = [turn('user', 1, 'First'), turn('assistant', 3, 'Checking.')]
        chat, record = self.persist(saved, 'First', 'Checking.\n\nThe answer.', event('', 0)['ts'], event('', 9)['ts'])
        self.assertEqual([r['text'] for r in chat['turns']], ['First', 'Checking.', 'The answer.'])
        self.assertEqual((record['n_user'], record['n_answer']), (1, 2))

    def test_an_unrecorded_prompt_goes_above_the_replies_that_followed_it(self):
        saved = [turn('user', 1, 'Older'), turn('assistant', 2, 'Older reply.'), turn('assistant', 8, 'Progress.')]
        chat, _ = self.persist(saved, 'New', 'Answer.', event('', 5)['ts'], event('', 9)['ts'])
        self.assertEqual([r['text'] for r in chat['turns']], ['Older', 'Older reply.', 'New', 'Progress.', 'Answer.'])

    def test_a_late_receipt_does_not_put_the_followup_below_the_text_that_came_after_it(self):
        events = [
            event('delta', 2, text='Before.'), event('provider_event', 2, event={'type': 'stream_event', 'event': {'type': 'content_block_stop'}}),
            event('delta', 8, text='After.'), event('provider_event', 8, event={'type': 'stream_event', 'event': {'type': 'content_block_stop'}}),
            event('steered', 40, message='Also this', sent_at=event('', 4)['ts']),
            event('delta', 42, text='Answer.'),
        ]
        expected = ['Go', 'Before.', 'Also this', 'After.', 'Answer.']
        projected = claude_steered_projection(events, 'Go', event('', 0)['ts'])
        self.assertEqual([r['text'] for r in projected], expected)
        saved = [turn('user', 0, 'Go'), turn('assistant', 2, 'Before.'), turn('user', 4, 'Also this'),
                 turn('assistant', 8, 'After.')]
        self.assertEqual([r['text'] for r in merge_steered_projection(saved, projected)], expected)

    def test_the_indexer_places_a_message_sent_mid_run_by_its_send_time(self):
        def row(kind, second, **data):
            return json.dumps(dict(type=kind, timestamp=event('', second)['ts'], sessionId='s', cwd='/fixture', uuid=str(second), **data))

        def said(second, text):
            return row('assistant', second, message={'role': 'assistant', 'content': [{'type': 'text', 'text': text}]})
        rows = [row('user', 0, message={'role': 'user', 'content': 'Go'}), said(2, 'Before.'), said(12, 'After.'),
                row('attachment', 5, attachment={'type': 'queued_command', 'commandMode': 'prompt', 'prompt': 'Also this'}),
                said(20, 'Answer.')]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 's.jsonl'
            path.write_text('\n'.join(rows) + '\n')
            turns = indexer.parse_claude(str(path))['turns']
        parts = turns[-1]['parts']
        self.assertEqual([turns[-1]['text'][p['at']:][:6] for p in parts], ['After.', 'Answer'])
        self.assertEqual([p['ts'] for p in parts], [event('', 12)['ts'], event('', 20)['ts']])
        text = '|'.join(r['text'] for r in turns)
        self.assertLess(text.index('Before.'), text.index('Also this'))
        self.assertLess(text.index('Also this'), text.index('After.'))
