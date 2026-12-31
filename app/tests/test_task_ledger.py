import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from task_capture import Capture, normalize_plan
from task_ledger import build, get_tasks


class TaskLedgerTests(unittest.TestCase):
    def test_plan_ids_follow_the_work_through_reordering(self):
        def plan(titles):
            return normalize_plan([{'step': title, 'status':'pending'} for title in titles])
        self.assertEqual(plan(['Audit', 'Verify'])[0]['id'], plan(['Verify','Audit'])[1]['id'])
        self.assertNotEqual(plan(['Audit','Audit'])[0]['id'], plan(['Audit','Audit'])[1]['id'])

    def test_codex_plan_requires_tool_receipt_and_remembers_turn(self):
        capture = Capture()
        capture.codex('turn_context', {'turn_id':'turn-1'}, '2026-12-03T00:01:00Z')
        capture.codex('response_item', {'type':'function_call','name':'update_plan','call_id':'one',
                      'arguments':'{"plan":[{"step":"Audit","status":"in_progress"}]}'}, '2026-12-03T00:01:01Z')
        self.assertNotIn('plan',capture.result())
        capture.codex('response_item', {'type':'function_call_output','call_id':'one','output':'Plan updated'},
                      '2026-12-03T00:01:02Z')
        plan=capture.result()['plan']
        self.assertEqual((plan['turn_id'],plan['items'][0]['status']),('turn-1','doing'))

    def test_claude_task_receipts_and_failed_todo_write(self):
        capture=Capture()
        capture.claude('user', [{'type':'text','text':'Please verify'}], '1','turn-created')
        capture.claude('assistant',[{'type':'tool_use','name':'TodoWrite','id':'no',
                   'input':{'todos':[{'content':'Invalid write','status':'pending'}]}}],
                   '2',None)
        capture.claude('user',[{'type':'tool_result','tool_use_id':'no','is_error':True}], '3',None)
        capture.claude('assistant',[{'type':'tool_use','name':'TaskCreate','id':'create',
                   'input':{'subject':'Verify figures'}}], '4',None)
        capture.claude('user',[{'type':'tool_result','tool_use_id':'create',
                    'content':'Task #5 created successfully: Verify figures'}], '5',None)
        capture.claude('assistant',[{'type':'tool_use','name':'TaskUpdate','id':'update',
                   'input':{'taskId':'5','status':'completed'}}], '6',None)
        capture.claude('user',[{'type':'tool_result','tool_use_id':'update',
                    'content':'Updated task #5 status'}], '7',None)
        evidence=capture.result()
        self.assertNotIn('plan',evidence)
        self.assertEqual(evidence['tasks']['5']['title'],'Verify figures')
        self.assertEqual(evidence['tasks']['5']['status'],'done')

    def test_ledger_deduplicates_session_evidence_preserves_scope_and_stale_truth(self):
        key='codex-native'
        tasks=normalize_plan([{'step':'Audit','status':'in_progress'}])
        native={'task_evidence':{'plan':{'items':tasks,'at':'2026-12-02T01:00:00Z','turn_id':'t'}}}
        index={key:dict(native,source='codex',node='sc',title_seed='Inventory'),
               'claude-unscoped':{'source':'claude'}}
        projects={'projects':[{'id':'p','name':'Research'}],'assignments':{key:'p'}}
        run=dict(id='r',session_id='native',key=key,host_id='sc',provider='codex',task_plan=tasks,
                 task_plan_at='2026-12-02T02:00:00Z',task_plan_turn='t',status='completed')
        rows=build(index,projects,[run],key)['tasks']
        self.assertEqual(len(rows),1)
        self.assertEqual((rows[0]['title'],rows[0]['project_label']),('Audit','Research'))
        self.assertEqual((rows[0]['availability'],rows[0]['live'],rows[0]['status']),('recorded',False,'doing'))
        self.assertEqual(build(index,projects,[run],'claude-unscoped')['tasks'],[])


    def test_repeated_title_in_distinct_turns_retains_distinct_ids_and_only_current_is_live(self):
        tasks=normalize_plan([{'step':'Verify','status':'in_progress'}])
        key='codex-native'
        run=dict(id='r',session_id='native',key=key,host_id='sc',provider='codex',status='running',
                 task_plan_turn='recent', task_plan_history={
                     'old':{'items':tasks,'turn_id':'old','at':'2026-12-01T00:00:00Z'},
                     'recent':{'items':tasks,'turn_id':'recent','at':'2026-12-03T00:00:00Z'}
                 })
        rows=build({key:{'source':'codex'}},{},[run],active_run_ids={'r'})['tasks']
        self.assertEqual([r['live'] for r in rows],[True,False])
        self.assertEqual(len({r['id'] for r in rows}),2)
        self.assertTrue(all(r['status']=='doing' for r in rows))

    def test_fallback_enrichment_and_only_overlapping_task_suppression(self):
        key='codex-native'
        items=normalize_plan([{'step':'Audit', 'status':'pending'}])
        index={key:{'source':'codex','root_key':'codex-root',
                    'task_evidence':{'plans':{'t':{'turn_id':'t','items':items}}}}}
        projects={'projects':[{'id':'p','name':'Research'}],'assignments':{'codex-root':'p'}}
        fallback=[{'id':'duplicate','session_key':key,'turn_id':'t','title':' Audit '},
                  {'id':'separate','session_key':key,'turn_id':'t','title':'Send figures'},
                  {'id':'other','session_key':key,'turn_id':'different','title':'Audit'}]
        rows=build(index,projects,[],session_key=key,turn_entries=fallback,
                   thread_links={key:{'thread_id':'registered','thread_title':'Thread'}})['tasks']
        self.assertEqual(len(rows),3)
        self.assertTrue(any(r['id']=='separate' for r in rows))
        self.assertFalse(any(r['id']=='duplicate' for r in rows))
        self.assertTrue(all(r['project_label']=='Research' and r['thread_id']=='registered' for r in rows))

    def test_indexer_reads_confirmed_codex_plan_from_sc_mirror(self):
        from indexer import parse_unit, meta_of
        key='codex-native'
        stamp='2026-12-03T00:05:00Z'
        records=[
            ('session_meta',{'id':'native','cwd':'/shared/project'}),
            ('event_msg',{'type':'user_message','message':'Audit reports'}),
            ('turn_context',{'turn_id':'t'}),
            ('response_item',{'type':'function_call','name':'update_plan','call_id':'c',
                 'arguments':json.dumps({'plan':[{'step':'Check facts','status':'pending'}]})}),
            ('response_item',{'type':'function_call_output','call_id':'c','output':'Plan updated'}),
            ('event_msg',{'type':'agent_message','message':'I will check the reports.'}),
        ]
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'rollout.jsonl'
            path.write_text(''.join(json.dumps({'type':kind,'timestamp':stamp,'payload':payload})+'\n'
                                    for kind,payload in records))
            result=parse_unit(key,'codex',{'sc':[str(path)]},{})
            row=build({key:meta_of(result)}, {}, [])['tasks'][0]
        self.assertEqual((row['title'],row['host_id'],row['turn_id']),('Check facts','sc','t'))
        self.assertFalse(row['live'])

    def test_route_reads_store_and_accepts_exact_session_only(self):
        import broker
        from threading import Lock
        key='codex-native'
        run=dict(id='r', key=key, provider='codex', task_plan=[{'title':'Review','status':'todo'}],status='running')
        with TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/'index.json').write_text(json.dumps({key:{'source':'codex','node':'mac'}}))
            (root/'projects.json').write_text('{}')
            controller=SimpleNamespace(lock=Lock(),active={'r':{}},
                        store=SimpleNamespace(list=lambda **kwargs:[run]))
            with patch.object(broker,'DATA',root),patch.object(broker,'instance',return_value=controller):
                self.assertEqual(get_tasks(None,{'session_key':key},None)['tasks'][0]['title'],'Review')
                self.assertEqual(get_tasks(None,{'session_key':'codex-other'},None)['tasks'],[])
                self.assertEqual(get_tasks(None,{'session_key':'../outside'},None)[1],400)

    def test_linked_session_refreshes_full_receipts_then_filters_to_provenance(self):
        import broker
        from threading import Lock
        from task_management import Management
        first='codex-10000000-1000-1000-1000-100000000000'
        second='claude-20000000-2000-2000-2000-200000000000'
        unrelated='codex-30000000-3000-3000-3000-300000000000'
        payload={'tasks':[
            {'id':'canonical','title':'Audit','status':'doing','updated_at':'2026-12-01T00:00:00Z',
             'session_key':first,'session_keys':[first],'project_id':'p','thread_id':'raw'},
            {'id':'later','title':'Audit','status':'done','updated_at':'2026-12-02T00:00:00Z',
             'session_key':second,'session_keys':[second],'project_id':'p','thread_id':'raw'},
            {'id':'other','title':'Other','status':'todo','session_key':unrelated,
             'project_id':'p','thread_id':'raw'}],
            'registered_threads':[{'id':'raw','project_id':'p','title':'Raw','section':'active',
                                   'session_keys':[first,second,unrelated]}]}
        projects={'projects':[{'id':'p','name':'Project'}]}
        with TemporaryDirectory() as tmp:
            root=Path(tmp)
            manager=Management(root/'task-management.json',root/'curation.json')
            manager.record({'action':'task_continue','task_id':'canonical','continuation_task_id':'later'},payload,projects)
            controller=SimpleNamespace(lock=Lock(),active={},store=SimpleNamespace(list=lambda **kwargs:[]))
            calls=[]
            def snapshot(scope):
                calls.append(scope)
                return payload,projects
            with patch.object(broker,'DATA',root),patch.object(broker,'instance',return_value=controller),\
                 patch('task_ledger.snapshot_tasks',side_effect=snapshot):
                result=get_tasks(None,{'session_key':first},None)
            self.assertEqual(calls,[None])
            self.assertEqual([(row['id'],row['status']) for row in result['tasks']],[('canonical','done')])
            self.assertEqual(result['tasks'][0]['session_keys'],sorted([first,second]))


if __name__=='__main__':
    unittest.main()
