"""Rename, Move to Trash, dropped-file upload and removing a workspace from the list."""
import base64
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import file_service as fs


class FileActions(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        self.root = self.base / 'workspace'
        (self.root / 'folder').mkdir(parents=True)
        (self.root / 'a.txt').write_text('a')
        (self.root / 'b.txt').write_text('b')
        self.home = self.base / 'home'
        (self.home / '.Trash').mkdir(parents=True)
        env = mock.patch.dict(os.environ, {'HOME': str(self.home)})
        env.start(); self.addCleanup(env.stop)
        self.service = fs.FileService(self.base / 'data', default_root=str(self.root))
        self.rid = self.service.register('mac', str(self.root), 'write')['id']

    def test_rename_never_replaces_and_allows_case_change(self):
        self.assertEqual(self.service.rename(self.rid, 'a.txt', 'c.txt')['path'], 'c.txt')
        self.assertEqual((self.root / 'c.txt').read_text(), 'a')
        with self.assertRaises(fs.FileError) as caught:
            self.service.rename(self.rid, 'c.txt', 'b.txt')
        self.assertEqual(caught.exception.code, 'destination_exists')
        self.assertEqual((self.root / 'b.txt').read_text(), 'b')
        self.service.rename(self.rid, 'c.txt', 'C.txt')
        self.assertIn('C.txt', os.listdir(self.root))
        self.assertEqual(self.service.rename(self.rid, 'folder', 'renamed')['path'], 'renamed')
        for bad in ('', '..', 'x/y'):
            with self.subTest(bad=bad), self.assertRaises(fs.FileError):
                self.service.rename(self.rid, 'b.txt', bad)

    def test_trash_moves_to_trash_with_unique_names(self):
        (self.home / '.Trash' / 'a.txt').write_text('older')
        result = self.service.trash(self.rid, ['a.txt', 'folder'])
        self.assertFalse((self.root / 'a.txt').exists()); self.assertFalse((self.root / 'folder').exists())
        self.assertEqual((self.home / '.Trash' / 'a.txt').read_text(), 'older')
        self.assertEqual((self.home / '.Trash' / 'a copy.txt').read_text(), 'a')
        self.assertTrue((self.home / '.Trash' / 'folder').is_dir())
        self.assertEqual([row['path'] for row in result['trashed']], ['a.txt', 'folder'])

    def test_write_actions_refuse_read_only_remote_and_root(self):
        read = self.service.register('mac', str(self.root), 'read')['id']
        remote = {'id': 'sc', 'root_id': 'sc', 'host_id': 'sc', 'path': '/home/example', 'access': 'read', 'label': 'x'}
        self.service.roots['sc'] = remote
        for rid in (read, 'sc'):
            with self.subTest(rid=rid):
                with self.assertRaises(fs.FileError): self.service.rename(rid, 'b.txt', 'z.txt')
                with self.assertRaises(fs.FileError): self.service.trash(rid, ['b.txt'])
                with self.assertRaises(fs.FileError): self.service.upload(rid, '', 'z.txt', '')
        with self.assertRaises(fs.FileError): self.service.trash(self.rid, [''])
        with self.assertRaises(fs.FileError): self.service.rename(self.rid, '../b.txt', 'z')
        self.assertEqual((self.root / 'b.txt').read_text(), 'b')

    def test_upload_keeps_both(self):
        data = base64.b64encode(b'dropped').decode()
        self.assertEqual(self.service.upload(self.rid, 'folder', 'new.txt', data)['path'], 'folder/new.txt')
        self.assertEqual(self.service.upload(self.rid, '', 'b.txt', data)['path'], 'b copy.txt')
        self.assertEqual((self.root / 'folder/new.txt').read_bytes(), b'dropped')
        self.assertEqual((self.root / 'b.txt').read_text(), 'b')

    def test_remove_workspace_keeps_files_and_persists(self):
        other = self.base / 'other'; other.mkdir(); (other / 'keep.txt').write_text('k')
        rid = self.service.register('mac', str(other), 'write')['id']
        self.service.unregister(rid)
        self.assertTrue((other / 'keep.txt').exists())
        again = fs.FileService(self.base / 'data', default_root=None)
        self.assertNotIn(rid, again.roots)
        with self.assertRaises(fs.FileError) as caught:
            self.service.unregister(self.rid)
        self.assertEqual(caught.exception.code, 'default_root')

    def test_routes_are_registered(self):
        for path in ('/api/files/rename', '/api/files/trash', '/api/files/upload', '/api/files/roots/remove'):
            self.assertIn(('POST', path), fs.ROUTES)


if __name__ == '__main__':
    unittest.main()
