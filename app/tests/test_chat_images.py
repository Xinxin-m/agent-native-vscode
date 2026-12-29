"""Images in a user's message survive indexing as references and are served from the chat's own transcript."""
import base64
import http.client
import json
import struct
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import chat_images
import indexer
import server
import stream

PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
JPEG = b'\xff\xd8\xff synthetic'
ID = '11111111-1111-4111-8111-11111111111'  # plus one digit


def image(raw=PNG, mime='image/png'):
    return {'type': 'image', 'source': {'type': 'base64', 'media_type': mime, 'data': base64.b64encode(raw).decode()}}


def text(value):
    return {'type': 'text', 'text': value}


class Case(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)

    def write(self, name, rows):
        path = self.dir / name
        path.write_text(''.join(json.dumps(row) + '\n' for row in rows))
        return str(path)


class SizeTests(unittest.TestCase):
    def test_each_format(self):
        jpeg = lambda extra=b'': b'\xff\xd8' + extra + b'\xff\xc0\x00\x11\x08' + struct.pack('>HH', 300, 400) + b'\x03'
        exif = lambda turn: b'\xff\xe1' + struct.pack('>H', 34) + b'Exif\0\0MM\0*' + struct.pack('>IHHHIHHI', 8, 1, 0x112, 3, 1, turn, 0, 0)
        webp = lambda kind, rest: b'RIFF\0\0\0\0WEBPVP8' + kind + rest
        for raw, wanted in ((PNG, (1, 1)), (b'GIF89a' + struct.pack('<HH', 7, 9), (7, 9)), (jpeg(), (400, 300)), (jpeg(exif(1)), (400, 300)), (jpeg(exif(6)), (300, 400)),
                            (webp(b'X', b'\0' * 8 + (99).to_bytes(3, 'little') + (49).to_bytes(3, 'little')), (100, 50)),
                            (webp(b'L', b'\0' * 4 + b'\x2f' + (99 | 49 << 14).to_bytes(4, 'little')), (100, 50)),
                            (webp(b' ', b'\0' * 10 + struct.pack('<HH', 100, 50)), (100, 50))):
            self.assertEqual(chat_images.size(raw), dict(zip(('width', 'height'), wanted)), raw[:16])
        tiff = exif(6)[10:]
        self.assertEqual(chat_images.size(PNG[:16] + struct.pack('>II', 30, 20) + b'\0' * 9 + struct.pack('>I', len(tiff)) + b'eXIf' + tiff + b'\0' * 8 + b'IDAT'), {'width': 20, 'height': 30})
        for raw in (b'', b'\xff\xd8\xff', b'\x89PNG\r\n\x1a\n', b'<svg/>', jpeg()[:8], b'\xff\xd8' + exif(6)[:20]):
            self.assertEqual(chat_images.size(raw), {})


class ClaudeTests(Case):
    def row(self, n, content, **extra):
        return {'type': 'user', 'uuid': ID + str(n), 'parentUuid': ID + str(n - 1), 'timestamp': f'2026-12-01T10:0{n}:00.000Z', 'cwd': '/w',
                'message': {'role': 'user', 'content': content}, **extra}

    def answer(self, n):
        return {'type': 'assistant', 'uuid': ID + str(n), 'timestamp': f'2026-12-01T10:0{n}:00.000Z',
                'message': {'id': f'm{n}', 'role': 'assistant', 'content': [text(f'Answer {n}')], 'stop_reason': 'end_turn'}}

    def test_text_with_images_only_images_and_a_message_sent_during_a_turn(self):
        path = self.write('s.jsonl', [
            self.row(1, [image(), text('Look at this'), image(JPEG, 'image/jpeg')]), self.answer(2),
            self.row(3, [image()]), self.answer(4),
            {'type': 'attachment', 'uuid': ID + '5', 'timestamp': '2026-12-01T10:05:00.000Z',
             'attachment': {'type': 'queued_command', 'prompt': [image(), text('And this')], 'commandMode': 'prompt'}},
            self.row(6, [{'type': 'tool_result', 'tool_use_id': 't', 'content': [image()]}]),
            self.row(7, [image(), text('Hidden')], isMeta=True)])
        chat = indexer.parse_claude(path)
        users = [turn for turn in chat['turns'] if turn['role'] == 'user']
        self.assertEqual([turn['text'] for turn in users], ['Look at this', '', 'And this'])
        self.assertEqual([[(a['image'][-1], a['n'], a['mime']) for a in turn['attachments']] for turn in users],
                         [[('1', 0, 'image/png'), ('1', 1, 'image/jpeg')], [('3', 0, 'image/png')], [('5', 0, 'image/png')]])
        self.assertEqual({k: users[1]['attachments'][0].get(k) for k in ('width', 'height')}, {'width': 1, 'height': 1})
        self.assertNotIn('base64', json.dumps(chat), 'the index holds references, not pictures')
        self.assertEqual(chat_images.read([path], ID + '1', 1), ('image/jpeg', JPEG))
        self.assertEqual(chat_images.read([str(self.dir / 'gone'), path], ID + '5', 0), ('image/png', PNG))
        self.assertIsNone(chat_images.read([path], ID + '1', 2))
        self.assertIsNone(chat_images.read([path], ID + '6', 0), 'a tool result is not a message')

    def test_damaged_image_data_does_not_stop_indexing(self):
        for data in ('[image removed \u2026]', '', 7, None):
            block = {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': data}}
            path = self.write('s.jsonl', [self.row(1, [text('Look'), block]), self.answer(2)])
            chat = indexer.parse_claude(path)
            self.assertEqual([t['text'] for t in chat['turns']], ['Look', 'Answer 2'])
            self.assertIsNone((chat_images.read([path], ID + '1', 0) or (0, None))[1] or None)

    def test_messages_that_become_one_turn_keep_all_their_images(self):
        chat = indexer.parse_claude(self.write('s.jsonl', [self.row(1, [image()]), self.row(2, [text('What is it?'), image()])]))
        self.assertEqual([(t['text'], [a['image'][-1] for a in t['attachments']]) for t in chat['turns']], [('What is it?', ['1', '2'])])
        self.assertEqual(indexer.meta_of(chat, [])['first_prompt'], 'What is it?')

    def test_a_message_without_images_is_unchanged(self):
        chat = indexer.parse_claude(self.write('s.jsonl', [self.row(1, 'Plain'), self.answer(2)]))
        self.assertEqual(chat['turns'][0], {'role': 'user', 'text': 'Plain', 'ts': '2026-12-01T10:01:00.000Z'})


class CodexTests(Case):
    def message(self, second, *content, **payload):
        return {'type': 'response_item', 'timestamp': f'2026-12-01T10:00:0{second}.000Z',
                'payload': {'type': 'message', 'role': 'user', 'content': list(content), **payload}}

    def picture(self):  # as Codex 0.167 writes an attached file
        return ({'type': 'input_text', 'text': '<image name=[Image #1] path="/tmp/a b.png">'},
                {'type': 'input_image', 'image_url': 'data:image/png;base64,' + base64.b64encode(PNG).decode()},
                {'type': 'input_text', 'text': '</image>'})

    def turns(self, *rows):
        path = self.write('r.jsonl', rows)
        return path, [t for t in indexer.parse_codex_file(path)[1] if t['role'] == 'user']

    def test_an_attached_image_leaves_no_markup_in_the_text(self):
        path, turns = self.turns(self.message(1, {'type': 'input_text', 'text': 'look'}, *self.picture(), id='msg_01a2bfe7'),
                                 self.message(2, *self.picture(), id='msg_01a2bfe8'))
        self.assertEqual([(t['text'], t['attachments'][0]['image']) for t in turns], [('look', 'msg_01a2bfe7'), ('', 'msg_01a2bfe8')])
        self.assertEqual(chat_images.read([path], 'msg_01a2bfe7', 0), ('image/png', PNG))

    def test_two_messages_with_the_same_text_but_other_images_are_both_kept(self):
        other = {'type': 'input_image', 'image_url': 'data:image/jpeg;base64,' + base64.b64encode(JPEG).decode()}
        same = {'type': 'input_text', 'text': 'What is wrong?'}
        rows = [self.message(1, same, *self.picture(), id='msg_000000a1'), self.message(2, same, other, id='msg_000000a2'),
                self.message(3, *self.picture(), id='msg_000000a3'), self.message(4, other, id='msg_000000a4')]
        rows[2]['payload']['internal_chat_message_metadata_passthrough'] = rows[3]['payload']['internal_chat_message_metadata_passthrough'] = {'turn_id': 't'}
        path = self.write('rollout-2026-12-01T10-00-00-' + ID + '1.jsonl', rows)
        turns = indexer.parse_codex_group(ID + '1', [path], {})['turns']
        self.assertEqual([a['image'] for t in turns for a in t['attachments']], ['msg_000000a1', 'msg_000000a2', 'msg_000000a3', 'msg_000000a4'])

    def test_older_records_that_share_a_timestamp_keep_their_own_images(self):
        other = {'type': 'input_image', 'image_url': 'data:image/jpeg;base64,' + base64.b64encode(JPEG).decode()}
        path, turns = self.turns(self.message(1, {'type': 'input_text', 'text': 'first'}, *self.picture()), self.message(1, {'type': 'input_text', 'text': 'second'}, other))
        refs = [a for t in turns for a in t['attachments']]
        self.assertEqual([chat_images.read([path], a['image'], a['n']) for a in refs], [('image/png', PNG), ('image/jpeg', JPEG)])
        self.assertIsNone(chat_images.read([path], refs[0]['image'], 2))

    def test_text_that_only_looks_like_markup_stays(self):
        _, turns = self.turns(self.message(1, {'type': 'input_text', 'text': '<image>'}))
        self.assertEqual(turns, [{'role': 'user', 'text': '<image>', 'ts': '2026-12-01T10:00:01.000Z'}])

    def test_older_rollouts_with_user_message_events(self):
        event = {'type': 'event_msg', 'timestamp': '2026-12-01T10:00:01.500Z', 'payload': {'type': 'user_message', 'message': 'look', 'local_images': ['/tmp/a.png']}}
        plain = {'type': 'event_msg', 'timestamp': '2026-12-01T10:00:02.500Z', 'payload': {'type': 'user_message', 'message': 'next', 'images': []}}
        path, turns = self.turns(self.message(1, {'type': 'input_text', 'text': 'look'}, *self.picture()), event,
                                 self.message(2, {'type': 'input_text', 'text': 'next'}), plain)
        self.assertEqual([(t['text'], len(t.get('attachments', []))) for t in turns], [('look', 1), ('next', 0)])
        self.assertEqual(chat_images.read([path], turns[0]['attachments'][0]['image'], 0), ('image/png', PNG))


class ServeTests(Case):
    def setUp(self):
        super().setUp()
        self.path = self.write('s.jsonl', [{'type': 'user', 'uuid': ID + '1', 'message': {'content': [image(), image(b'<svg/>', 'image/svg+xml')]}}])
        self.other = self.write('other.jsonl', [{'type': 'user', 'uuid': ID + '2', 'message': {'content': [image()]}}])
        index = self.write('index.json', [{'claude-s': {'file': self.path, 'files_all': [self.path]}}])
        patcher = patch.dict(server.FILES, index=index)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.http = ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def get(self, query, host=None):
        connection = http.client.HTTPConnection('127.0.0.1', self.http.server_port, timeout=10)
        self.addCleanup(connection.close)
        connection.request('GET', '/api/chat/image?' + query, headers={'Host': host} if host else {})
        response = connection.getresponse()
        return response, response.read()

    def test_only_images_of_that_chat_are_served(self):
        response, body = self.get(f'key=claude-s&id={ID}1&n=0')
        self.assertEqual((response.status, response.getheader('Content-Type'), response.getheader('X-Content-Type-Options'), body), (200, 'image/png', 'nosniff', PNG))
        for query in (f'key=claude-s&id={ID}2&n=0', f'key=other&id={ID}1&n=0', f'key=claude-s&id={ID}1&n=1', f'key=claude-s&id={ID}1&n=-1',
                      f'key=claude-s&id={ID}1&n=x', 'key=claude-s&id=..%2F..&n=0', 'key=claude-s', ''):
            self.assertEqual(self.get(query)[0].status, 404, query)
        self.assertNotEqual(self.get(f'key=claude-s&id={ID}1&n=0', host='example.test')[0].status, 200)


class SavedRunTests(Case):
    def test_a_finished_run_shows_its_attachment_before_the_transcript_is_indexed(self):
        with patch.object(stream, 'CHATS', str(self.dir / 'chats')), patch.object(stream, 'INDEX', str(self.dir / 'index.json')):
            stream._persist('claude-s', 'claude', 's', '/w', '', 'Look', 'Done', True, '1', '2', [{'id': 'a1', 'name': 'Shot.png', 'mime': 'image/png'}])
            stream._persist('claude-s', 'claude', 's', '/w', '', 'Next', 'Done too', False, '3', '4', [])
            turns = json.loads((self.dir / 'chats' / 'claude-s.json').read_text())['turns']
        self.assertEqual([t.get('attachments') for t in turns if t['role'] == 'user'], [[{'id': 'a1', 'name': 'Shot.png', 'mime': 'image/png'}], None])


if __name__ == '__main__':
    unittest.main()
