import json
import sys
import tempfile
import unittest
from pathlib import Path

import remote_task_observer as observer
import task_ledger

class WorklogCards(unittest.TestCase):
    def test_completed_history_and_requested_vs_owned(self):
        requester='claude-aaaaaaaa-0000-0000-0000-000000000001'
        worker='codex-bbbbbbbb-0000-0000-0000-000000000002'
        with tempfile.TemporaryDirectory() as d:
            base=Path(d)
            todo=base/'TODO.md';todo.write_text('## Thread: sample\n### T-101 · OPEN · Verify current sample\n- Asked: 2026-12-01 · '+requester.replace('claude-','claude:')+'\n- Owner: unclaimed (expired)\n### T-103 · CLAIMED · Rerun sample\n- Owner: '+worker+' (claimed 2026-11-17 11:20)\n')
            (base/'DONE-2026-11.md').write_text('### T-100 · DONE 2026-11-30 14:00 · Verify old sample\n- What changed: Published table\n### T-101 · DONE 2026-11-30 14:05 · Old copy\n')
            source='worklog:demo'
            cfg={'sources':{source:{'project_id':'demo','path':str(todo),'history':True}}}
            import subprocess
            def poll():
                arg=json.dumps(cfg);return json.loads(subprocess.check_output([sys.executable,'-c',observer.REMOTE,arg]))[source]
            first=poll();rows={r['task_id']:r for r in first['rows']}
            self.assertEqual({k:v['status'] for k,v in rows.items()},{'T-100':'done','T-101':'todo','T-103':'doing'})
            self.assertEqual(rows['T-100']['evidence'],'Published table')
            cfg['sources'][source]['signature']=first['signature']
            self.assertEqual(poll(),{'unchanged':True})
            observed={'host_id':'sc','registered_threads':[],'links':{},'coverage':{},'worklogs':[dict(r,id='worklog:demo:'+k,host_id='sc',source='project-worklog') for k,r in rows.items()],'receipts':[]}
            empty={'tasks':[],'coverage':{}}
            def project(scope):
                return task_ledger.merge_observations(dict(empty),observed,scope,{},known_sessions={requester,worker})['tasks']
            req=project(requester);self.assertEqual(len(req),1);self.assertEqual(req[0]['source_session_key'],requester);self.assertIsNone(req[0]['session_key'])
            own=project(worker);self.assertEqual(len(own),1);self.assertEqual(own[0]['session_key'],worker)

if __name__=='__main__':unittest.main()
