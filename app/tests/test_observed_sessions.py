from pathlib import Path
import json
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from remote_task_observer import REMOTE
from turn_ledger import observations, observed_sessions

SID = '9eaeb43e-053e-4c12-a84f-9894a43ed9c1'
KEY = 'claude-'+SID


def event(phase,turn,second,n,**extra):
    return dict(schema=1,phase=phase,provider='claude',session=SID,turn_id=turn,items=[],
                ts=f'2026-12-03T12:00:{second:02}Z',event_id=f'{n:016x}',**extra)


def view(records,now='2026-12-03T12:01:00Z',**kw):
    return observed_sessions(records,kw.get('index',{}),kw.get('projects',{}),kw.get('links',{}),now)


class ObservedSessionTest(unittest.TestCase):
    def test_late_stop_never_closes_newer_identified_turn(self):
        one=event('started','first',1,1)
        two=event('started','next',10,2)
        stop=event('answered','first',15,3)
        rows=view({'mac':[stop,two,one,two]})
        self.assertEqual(len(rows),1)
        self.assertEqual((rows[0]['turn_id'],rows[0]['status'],rows[0]['live']),('next','reported',False))
        current_stop=event('answered','next',18,4)
        self.assertEqual(view({'mac':[current_stop,stop,two,one]}),[])

    def test_same_session_is_scoped_by_host_and_stale_uses_observed_timestamp(self):
        earlier=event('started','t',1,1,observed_at='2026-12-03T03:59:59-08:00')
        stopped=event('answered','t',2,2)
        rows=view({'mac':[earlier,stopped],'sc':[earlier]},now='2026-12-03T12:05:00+00:00',
                  index={KEY:{'title':'Observed dialogue','title_seed':'An inferred title','root_key':KEY}},
                  projects={'projects':[{'id':'p','name':'Program'}]},
                  links={'sc':{KEY:{'thread_id':'thread','thread_title':'Registry title','project_id':'p'}}})
        self.assertEqual(len(rows),1)
        row=rows[0]
        self.assertEqual((row['host_id'],row['status'],row['session_title']),('sc','stale','Observed dialogue'))
        self.assertEqual((row['project_label'],row['thread_label']),('Program','Registry title'))

    def test_unidentified_receipts_do_not_close_identified_turn(self):
        start=event('started','exact',1,1)
        self.assertEqual(view({'mac':[start,event('answered',None,2,2)]})[0]['turn_id'],'exact')
        unidentified=event('started',None,3,3)
        self.assertEqual(view({'mac':[unidentified,event('answered',None,4,4)]}),[])

    def test_remote_passes_plainless_phase_and_skips_unknown_schema(self):
        unknown={**event('started','future',1,1),'schema':2}
        start=event('started','known',3,5)
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'receipts.jsonl'
            path.write_text(''.join(json.dumps(row)+'\n' for row in [unknown,start]))
            setting={'sources':{'transitions':{'path':str(path)}}}
            result=subprocess.run([sys.executable,'-c',REMOTE,json.dumps(setting)],capture_output=True,text=True,check=True)
            feed=json.loads(result.stdout)['transitions']['rows']
        self.assertEqual(len(feed),1)
        self.assertEqual((feed[0]['phase'],feed[0]['items']),('started',[]))
        self.assertEqual(view({'sc':feed})[0]['turn_id'],'known')

    def test_api_adapter_includes_exact_session_only(self):
        start=event('started','known',3,5)
        remote={'host_id':'sc','receipts':[start],'links':{}}
        with patch('turn_ledger.local_receipts',return_value=[start]):
            rows=observations({}, {}, remote, {}, KEY)
            self.assertEqual({r['host_id'] for r in rows},{'mac','sc'})
            self.assertEqual(observations({}, {}, remote, {}, 'claude-other'),[])
