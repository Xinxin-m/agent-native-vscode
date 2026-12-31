import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
import projects_store

WRITER = """
import json, sys
sys.path.insert(0, %r)
import projects_store
data, key = sys.argv[1:]
for i in range(20):
    with projects_store.locked(data):
        state = json.load(open(data + '/projects.json'))
        state['assignments'][key + str(i)] = 'p'
        projects_store.save(data, state)
""" % str(HERE)


class ConcurrentWriters(unittest.TestCase):
    def test_two_processes_lose_no_assignment(self):
        with tempfile.TemporaryDirectory() as data:
            Path(data, 'projects.json').write_text(json.dumps({'projects': [], 'assignments': {}}))
            procs = [subprocess.Popen([sys.executable, '-c', WRITER, data, k]) for k in 'ab']
            self.assertEqual([p.wait() for p in procs], [0, 0])
            got = json.loads(Path(data, 'projects.json').read_text())['assignments']
            self.assertEqual(len(got), 40)
            self.assertEqual(len(list(Path(data, 'project-snapshots').iterdir())), projects_store.KEEP_SNAPSHOTS)


    def test_classify_save_keeps_update_made_during_model_calls(self):
        import classify
        with tempfile.TemporaryDirectory() as data:
            base = {'projects': [], 'assignments': {}}
            Path(data, 'projects.json').write_text(json.dumps(base))
            ours = {'projects': [{'id': 'n', 'name': 'N'}], 'assignments': {'c1': 'n'}}
            with projects_store.locked(data):
                state = json.loads(Path(data, 'projects.json').read_text())
                state['assignments']['other'] = 'p'
                projects_store.save(data, state)
            old = classify.PROJECTS
            classify.PROJECTS = data + '/projects.json'
            try:
                classify.save_projects(ours, base, {})
            finally:
                classify.PROJECTS = old
            got = json.loads(Path(data, 'projects.json').read_text())
            self.assertEqual(got['assignments'], {'other': 'p', 'c1': 'n'})


if __name__ == '__main__':
    unittest.main()
