# ruff: noqa: E402
# 격리 모드에서는 내장 의존성 경로를 먼저 등록해야 합니다.
"""Container entry point. Keep python -IB /app/web.py compatible."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / 'vendor'))
sys.path.insert(1, str(ROOT))

sys.path.insert(0, str(ROOT / 'vendor' / 'pgdriver.zip'))
import json
import os
import ssl
import threading
from contextlib import closing
from http.server import ThreadingHTTPServer

import certifi
from orbit import archive, dbwatch, maintenance, notice_rules, notice_worker, runtime, services
from orbit.accounts import init_accounts
from orbit.auth import SITE
from orbit.branding import BRAND_DEFAULT, BRAND_FILE, save_brand
from orbit.health import check_limits, health, health_file
from orbit.monitor import watch_health
from orbit.pages import page_template
from orbit.pwa import PUSH_FILE, push_role
from orbit.server import Web
from orbit.storage import DBError, db

APP_VERSION = (ROOT / 'VERSION').read_text().strip()


def main():
    os.umask(0o077)
    # Catch missing release fragments before reporting a healthy startup.
    for template in ('home.html', 'login.html', 'db-unavailable.html'):
        page_template(template)
    if len(sys.argv) > 1:
        if len(sys.argv) == 2 and sys.argv[1] == 'backups':
            for p in archive.listing():
                print(p.name)
            return
        if len(sys.argv) == 3 and sys.argv[1] == 'restore':
            archive.initialize(APP_VERSION, sys.argv[2])
            print('Restore verified')
            return
        raise SystemExit('web.py [backups | restore BACKUP_NAME]')
    if archive.MARK.exists():
        # Keep a DB-independent page available during a database restart.
        class Waiting(Web):
            def do_GET(self):
                return self.unavailable()

            do_POST = do_HEAD = do_GET

        waiting = None
        while True:
            try:
                with closing(db()) as c:
                    c.execute('SELECT 1')
                break
            except DBError:
                if waiting is None:
                    waiting = ThreadingHTTPServer(('0.0.0.0', 8080), Waiting)
                    waiting.timeout = 2
                waiting.handle_request()
        if waiting:
            waiting.server_close()
    archive.initialize(APP_VERSION)
    from orbit import portable_settings

    portable_settings.finish()
    dbwatch.read_state()
    init_accounts()
    threading.Thread(target=maintenance.automatic, daemon=True).start()
    if health_file.exists():
        try:
            state = json.loads(health_file.read_bytes())
            check_limits(state['config'])
            health.update(state)
        except (ValueError, OSError, KeyError, TypeError):
            print('health state unavailable', flush=True)
    notice_rules.load()
    for channel in notice_rules.CHANNELS:
        threading.Thread(target=notice_worker.run, args=(channel,), daemon=True).start()
    if runtime.push:
        try:
            runtime.push_service = runtime.push.Push(
                PUSH_FILE, SITE, push_role, ssl.create_default_context(cafile=certifi.where())
            )
            threading.Thread(target=runtime.push_service.run, daemon=True).start()
        except (OSError, ValueError, KeyError, TypeError):
            print('push unavailable', flush=True)
    threading.Thread(target=watch_health, daemon=True).start()
    threading.Thread(target=services.run, daemon=True).start()
    if not BRAND_FILE.exists():
        try:
            save_brand(BRAND_DEFAULT)
            print('Brand storage initialized', flush=True)
        except OSError:
            print('Brand storage unavailable', flush=True)
    ThreadingHTTPServer(('0.0.0.0', 8080), Web).serve_forever()


if __name__ == '__main__':
    main()
