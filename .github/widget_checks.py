"""Run in the disposable upgrade test container after the database is ready."""

import runpy
import unittest
from contextlib import closing


def run_checks():
    runpy.run_path('/app/web.py')
    from orbit import storage, widgets

    class WidgetChecks(unittest.TestCase):
        def test_roles_and_screen_rules(self):
            rows = [
                dict(id=name, hidden=False, size='normal')
                for name in ('overview', 'launcher', 'traffic')
            ]
            widgets.validate(rows, 'viewer', 'desktop')
            for invalid in (
                [],
                rows * 2,
                rows[:-1],
                rows + [dict(id='docker', size='normal', hidden=False)],
                [dict(row, hidden=True) for row in rows],
            ):
                with self.assertRaises(ValueError):
                    widgets.validate(invalid, 'viewer', 'desktop')
            with self.assertRaises(ValueError):
                widgets.validate(rows, 'user', 'mobile')
            rows[-1]['size'] = 'wide'
            widgets.validate(rows, 'viewer', 'desktop')
            with self.assertRaises(ValueError):
                widgets.validate(rows, 'viewer', 'mobile')

        def test_isolation(self):
            import json

            first = dict(key='fixture', role='user')
            rows = [dict(id=name, hidden=False, size='normal') for name in ('launcher', 'overview')]
            with closing(storage.db()) as c:
                c.execute(
                    'INSERT INTO meta (key,value) VALUES (?,?)',
                    (widgets.layout_key(first, 'mobile'), json.dumps(rows)),
                )
                self.assertEqual(widgets.layouts(c, first), {'mobile': rows})
                self.assertEqual(widgets.layouts(c, dict(first, key='other')), {})
                self.assertEqual(widgets.layouts(c, dict(first, role='admin')), {})

    suite = unittest.defaultTestLoader.loadTestsFromTestCase(WidgetChecks)
    if not unittest.TextTestRunner().run(suite).wasSuccessful():
        raise SystemExit(1)


if __name__ == '__main__':
    run_checks()
