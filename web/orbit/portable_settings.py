"""Apply validated configuration at startup before any background writer starts."""

import json
import os
import tempfile
import time
from contextlib import closing
from copy import deepcopy
from pathlib import Path

from . import archive, branding, dbwatch, health, notice_rules, portable
from .storage import db

PENDING = 'portable:apply:v1'
LAST = 'portable:result:v1'


def current():
    with branding.brand_lock:
        try:
            brand = json.loads(branding.BRAND_FILE.read_bytes())
        except FileNotFoundError:
            brand = branding.BRAND_DEFAULT
    with health.health_lock:
        limits = deepcopy(health.health['config'])
    with notice_rules.LOCK:
        policy = deepcopy(notice_rules.config['policy'])
    with dbwatch.lock:
        database = deepcopy(dbwatch.state['config'])
    return portable.checked(
        dict(brand=brand, health=limits, database=database, notifications=policy)
    )


def queue(c, settings, undo=''):
    c.execute(
        'INSERT INTO meta VALUES(?,?)', (PENDING, json.dumps(dict(settings=settings, undo=undo)))
    )


def snapshot(c, settings):
    # DB 관리에서 '복원 직전' 파일로 되돌릴 때 설정도 함께 복원한다.
    queue(c, settings)
    path = archive.save(archive.pgrows(c), 'before')
    c.execute('DELETE FROM meta WHERE key=?', (PENDING,))
    return path.name


def documents(settings):
    yield branding.BRAND_FILE, settings['brand']
    for path, key, value, default in (
        (health.health_file, 'config', settings['health'], health.health),
        (dbwatch.FILE, 'config', settings['database'], dbwatch.state),
        (
            notice_rules.FILE,
            'policy',
            settings['notifications'],
            dict(config=notice_rules.config, progress={}),
        ),
    ):
        try:
            doc = json.loads(path.read_bytes())
        except FileNotFoundError:
            doc = deepcopy(default)
        if key == 'policy':
            doc['config']['policy'] = value
            doc['config']['revision'] += 1
        else:
            doc[key] = value
        yield path, doc


def write_settings(settings, commit):
    staged = []
    try:
        for path, doc in documents(portable.checked(settings)):
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
                staged.append((Path(stream.name), path))
                stream.write(json.dumps(doc).encode())
                stream.flush()
                os.fsync(stream.fileno())
        if commit:
            for tmp, path in staged:
                tmp.replace(path)
    finally:
        for tmp, _ in staged:
            tmp.unlink(missing_ok=True)


def finish():
    # 재시작 중 중단되면 DB에 남은 적용 요청을 다시 처리한다.
    with closing(db()) as c, c:
        row = c.execute('SELECT value FROM meta WHERE key=? FOR UPDATE', (PENDING,)).fetchone()
        if not row:
            return
        change = json.loads(row[0])
        success = True
        try:
            write_settings(change['settings'], True)
        except (ValueError, KeyError, OSError, TypeError):
            if not change['undo']:
                raise
            success = False
            archive.restore(c, change['undo'])
            old = json.loads(
                c.execute('SELECT value FROM meta WHERE key=?', (PENDING,)).fetchone()[0]
            )
            write_settings(old['settings'], True)
            print('Orbit Hub settings failed, restored previous snapshot', flush=True)
        c.execute('DELETE FROM meta WHERE key=?', (PENDING,))
        c.execute(
            'INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
            (LAST, json.dumps(dict(ok=success, at=int(time.time())))),
        )
