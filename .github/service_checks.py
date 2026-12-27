"""Offline regression checks for the service monitor."""

import copy
import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


def run_checks():
    runpy.run_path('/app/web.py')
    from orbit import notice_rules as rules
    from orbit import service_checks as checks
    from orbit import service_history as history
    from orbit import services

    class ServiceTests(unittest.TestCase):
        def setUp(self):
            self.row = history.new_service('Hub', 'https://hub.example.org/')
            self.row['enabled'] = True
            self.now = 1800000000

        def test_scope(self):
            with patch.object(
                checks.auth, 'DSM_URL', 'https://demo.synology.me:5001/'
            ), patch.object(checks, 'trusted_origins', return_value=set()):
                checks.endpoint('https://photo.demo.synology.me/status')
                for url in [
                    'http://demo.synology.me',
                    'https://demo.synology.me.other.test',
                    'https://x.demo.synology.me:5000',
                    'https://user@demo.synology.me',
                    'https://demo.synology.me/../admin',
                    'https://demo.synology.me/?secret=1',
                    'https://demo.synology.me/#x',
                ]:
                    with self.assertRaises(ValueError):
                        checks.endpoint(url)

        def test_request(self):
            with patch.object(checks, 'HTTPSConnection') as client:
                conn = client.return_value
                conn.sock.getpeercert.return_value = {'notAfter': 'Dec 31 23:59:59 2030 GMT'}
                for status in (302, 503):
                    conn.getresponse.return_value.status = status
                    result = checks.sample(checks.auth.SITE)
                    self.assertEqual(result[2], status)
                    self.assertEqual(result[4], 'http' if status == 503 else None)
                    self.assertTrue(result[3])
                self.assertEqual(conn.request.call_count, 2)
                conn.getresponse.return_value.read.assert_not_called()
                conn.connect.side_effect = TimeoutError()
                self.assertEqual(checks.sample(checks.auth.SITE)[4], 'timeout')
                conn.connect.side_effect = checks.ssl.SSLCertVerificationError()
                self.assertEqual(checks.sample(checks.auth.SITE)[4], 'certificate')

        def test_history(self):
            row = self.row
            for i, state in enumerate(('retry', 'down', 'down', 'ok')):
                now = self.now + 300 * i
                history.record(
                    row, [now, 25, 200 if i == 3 else 503, None, None if i == 3 else 'http']
                )
                self.assertEqual(history.report('hub', row, now, 1)['state'], state)
            result = history.report('hub', row, now + 601, 1)
            self.assertEqual(
                (result['ok'], result['total'], result['average'], result['state']),
                (1, 4, 25, 'stale'),
            )
            self.assertEqual(len(result['events']), 2)
            self.assertEqual(history.report('hub', row, now + 86400, 1)['total'], 0)
            history.record(row, [now + history.RETENTION, 10, 200, None, None])
            self.assertEqual(len(row['points']), 1)
            self.assertFalse(row['events'])

        def test_gap(self):
            for delta in (0, 901):
                history.record(self.row, [self.now + delta, 5, None, None, 'timeout'])
            self.assertEqual(self.row['failures'], 1)

        def test_disabled_worker(self):
            from unittest.mock import MagicMock

            with patch.object(services, 'db'), patch.object(
                services,
                'read_all',
                return_value={'hub': history.new_service('Hub', 'https://hub.example.org/')},
            ), patch.object(services, 'sample') as sample, patch.object(
                services, 'wake', MagicMock()
            ) as wake:
                wake.is_set.return_value = False
                wake.wait.side_effect = StopIteration
                with self.assertRaises(StopIteration):
                    services.run()
                sample.assert_not_called()

        def test_levels(self):
            with patch.object(services, 'record_change') as change:
                for days, level in ((31, 0), (30, 1), (7, 2)):
                    self.row['points'] = [[self.now, 12, 200, self.now + days * 86400, None]]
                    services.alerts('hub', self.row, self.now)
                    self.assertEqual(change.call_args.args[2], level)
                    self.assertEqual(rules.group(change.call_args.args[1]), 'service')

        def test_upgrade(self):
            old = copy.deepcopy(rules.config)
            old['policy']['levels'].pop('service')
            old['policy']['quiet'] = True
            with tempfile.TemporaryDirectory() as td, patch.object(
                rules, 'FILE', Path(td) / 'notice.json'
            ), patch.object(rules, 'config', {}), patch.object(rules, 'progress', {}):
                rules.persist(old, {})
                rules.load()
                self.assertTrue(rules.config['policy']['quiet'])
                self.assertEqual(rules.config['policy']['levels']['service'], 1)

    suite = unittest.defaultTestLoader.loadTestsFromTestCase(ServiceTests)
    if not unittest.TextTestRunner().run(suite).wasSuccessful():
        raise SystemExit(1)


if __name__ == '__main__':
    run_checks()
