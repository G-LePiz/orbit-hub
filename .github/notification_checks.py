"""Exercise notification delivery in the disposable upgrade container without network traffic."""

import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


def run_checks():
    runpy.run_path('/app/web.py')
    import push
    from orbit import delivery
    from orbit import notice_rules as rules
    from orbit import notice_worker as worker

    def event(seq, level, key='cpu'):
        return dict(id=seq, key=key, level=level, time=seq, title='CPU', reason='테스트')

    class Notifications(unittest.TestCase):
        def test_hours(self):
            quiet = dict(rules.DEFAULT, quiet=True)
            self.assertTrue(rules.quiet(quiet, 13 * 3600))
            self.assertTrue(rules.quiet(quiet, 21 * 3600))
            self.assertFalse(rules.quiet(quiet, 22 * 3600))
            self.assertTrue(rules.quiet(dict(quiet, start='09:00', end='11:00'), 0))
            with self.assertRaises(ValueError):
                rules.checked_policy(dict(quiet, start='25:00'))

        def test_changes(self):
            state = {}

            def publish(i, level):
                return worker.plan(state, [event(i, level)], i, rules.DEFAULT, i)

            self.assertFalse(publish(1, 1))
            self.assertTrue(publish(2, 1))
            self.assertFalse(publish(3, 1))
            self.assertTrue(publish(4, 2))
            self.assertFalse(publish(5, 0))
            self.assertFalse(publish(6, 2))
            self.assertFalse(publish(7, 0))
            self.assertFalse(worker.plan(state, [], 7, rules.DEFAULT, 606))
            self.assertTrue(worker.plan(state, [], 7, rules.DEFAULT, 607))
            self.assertFalse(worker.plan(state, [], 7, rules.DEFAULT, 608))
            self.assertFalse(worker.plan(state, [event(9, 0), event(8, 2)], 9, rules.DEFAULT, 615))
            self.assertEqual(rules.group('ops:db:disk'), 'database')
            self.assertEqual(rules.group('ops:login'), 'security')

        def test_web_push(self):
            with tempfile.TemporaryDirectory() as td:
                service = push.Push(
                    Path(td) / 'web.json', 'https://hub.example.org', lambda sub: 'viewer'
                )
                service.state.update(cursor=0, subs={'id': dict(level=1, alerted={})})
                service.publish([event(1, 1)], 1, 1, minimum=lambda key: 2)
                service.publish([event(2, 2, 'ops:login')], 2, 2)
                self.assertTrue(service.jobs.empty())
                service.publish([event(3, 2)], 3, 3, quiet=True)
                self.assertTrue(service.jobs.empty())
                service.publish([], 3, 3)
                self.assertEqual(service.jobs.qsize(), 1)
                service.publish([event(4, 0)], 4, 4)
                service.publish([], 4, 605, recovery=False)
                self.assertEqual(service.jobs.qsize(), 1)

        def test_retry(self):
            route = {'telegram': {'enabled': True}}
            state = {'telegram': {'cursor': 0}}
            with patch.dict(rules.config, routes=route), patch.dict(
                rules.progress, state
            ), patch.object(rules, 'persist'), patch.dict(
                worker.health, events=[event(1, 2)], seq=1
            ), patch.object(worker, 'deliver', side_effect=[OSError(), None]) as send:
                for now in (1, 5, 31, 40):
                    worker.tick('telegram', now)
                self.assertEqual(send.call_count, 2)
                self.assertTrue(rules.progress['telegram']['status']['ok'])

        def test_outbound(self):
            telegram = dict(enabled=True, chat='-123', secret='123456:' + 'a' * 35)
            discord = dict(
                enabled=True, secret='https://discord.com/api/webhooks/' + '1' * 18 + '/' + 't' * 60
            )
            email = dict(
                enabled=True,
                sender='orbit@example.org',
                recipient='owner@example.org',
                provider='gmail',
                secret='test',
            )
            for name, row in [('telegram', telegram), ('discord', discord), ('email', email)]:
                self.assertEqual(delivery.checked_route(name, row, {}), row)
            with self.assertRaises(ValueError):
                delivery.checked_route('discord', dict(discord, secret='https://example.org'), {})
            with self.assertRaises(ValueError):
                delivery.checked_route('email', dict(email, secret='', provider='naver'), email)
            with patch.object(delivery, 'HTTPSConnection') as conn:
                client = conn.return_value
                client.getresponse.return_value.status = 200
                client.getresponse.return_value.read.return_value = b'{"ok":true}'
                delivery.deliver('telegram', telegram, 'test')
                self.assertEqual(conn.call_args.args[0], 'api.telegram.org')
                delivery.deliver('discord', discord, 'test')
                self.assertEqual(conn.call_args.args[0], 'discord.com')
                client.getresponse.return_value.status = 302
                with self.assertRaises(OSError):
                    delivery.deliver('discord', discord, 'test')
            with patch.object(delivery.smtplib, 'SMTP_SSL') as smtp, patch.object(
                delivery.smtplib, 'SMTP'
            ) as start:
                delivery.deliver('email', email, 'test')
                smtp.return_value.__enter__.return_value.send_message.assert_called_once()
                delivery.deliver('email', dict(email, provider='naver'), 'test')
                start.return_value.__enter__.return_value.starttls.assert_called_once()

    suite = unittest.defaultTestLoader.loadTestsFromTestCase(Notifications)
    if not unittest.TextTestRunner().run(suite).wasSuccessful():
        raise SystemExit(1)


if __name__ == '__main__':
    run_checks()
