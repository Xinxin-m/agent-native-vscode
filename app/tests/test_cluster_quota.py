import time
import unittest
from unittest.mock import patch
import host_connector

class ClusterQuotaTests(unittest.TestCase):
    def test_codex_refuses_an_unmapped_model_bucket(self):
        data={'accountId':'owner','rateLimits':{'primary':{'usedPercent':3,'windowDurationMins':300}},
              'rateLimitsByLimitId':{'codex':{},'preview-only':{}}}
        with self.assertRaises(ValueError):
            host_connector._codex_quota_windows(data,'owner')

    def test_codex_prefers_the_identified_account_and_active_window(self):
        data={'accountId':'owner','rateLimits':{'primary':{'usedPercent':92,'windowDurationMins':300,'resetsAt':10000}}}
        with self.assertRaises(ValueError):
            host_connector._codex_quota_windows(data,'someone-else')
        self.assertEqual(host_connector._codex_quota_windows(data,'owner'),[{'kind':'5h','percent':92,'resets_at':10000}])

    def test_claude_model_specific_limit_does_not_apply_to_another_model(self):
        windows=host_connector._claude_quota_windows({'five_hour':{'utilization':14},'seven_day_opus':{'utilization':100}})
        usage=dict(logged_in=True,fetched_at=time.time(),windows=windows)
        self.assertEqual(host_connector._quota_status(usage,'sonnet',time.time(),600),(14,'known'))
        self.assertEqual(host_connector._quota_status(usage,'opus',time.time(),600),(100,'known'))

    def test_new_remote_auto_launch_uses_fresh_cluster_quota(self):
        def row(name,percent):
            return {'id':name,'tool':'codex','logged_in':True,
                    'usage':{'logged_in':True,'fetched_at':time.time(),'windows':[{'kind':'5h','percent':percent}]}}
        host=dict(id='sc',kind='slurm',transport='ssh',can_execute=True,machine_id='node',job_id='1',
                  execution_alias='compute',connector_path='/connector',capabilities=['account-management'],
                  accounts=[row('codex-default',100),row('codex-other',10)])
        import hosts
        with patch.object(hosts,'get_host',return_value=host), patch.object(hosts,'ensure_account_quotas',return_value=host):
            auto=host_connector.build_cli_launch('sc','codex','/workspace',model='gpt-test')
            explicit=host_connector.build_cli_launch('sc','codex','/workspace',account_id='codex-default',model='gpt-test')
        self.assertEqual(auto['account_id'],'codex-other')
        self.assertEqual(explicit['account_id'],'codex-default')
