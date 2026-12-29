"""Portable backups restricted to a recently authenticated installation owner."""

import hashlib
import hmac
import json
import os
import secrets
import threading
import time
import zlib
from contextlib import closing

from . import accounts, archive, auth, history, maintenance, portable, portable_settings, runtime
from .storage import DBError, db

REQUEST_LOCK = threading.Lock()
PREVIEW_KEY = secrets.token_bytes(32)
MIME = 'application/vnd.orbit.backup'


def installation(c):
    return c.execute('SELECT installation FROM orbit_schema WHERE id=1').fetchone()[0]


def export(password):
    settings = portable_settings.current()
    with closing(db()) as c, c:
        c.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        return portable.package(
            password,
            settings,
            archive.pgrows(c),
            (runtime.ROOT / 'VERSION').read_text().strip(),
            installation(c),
        )


def protected():
    operators = accounts.operators_file()
    names = set(operators.get('local', []))
    names.add(accounts.hub_owner())
    names.update(name.lower() for name in auth.settings().get('users', {}))
    return names


def token(sid, blob, until):
    value = f'{sid}:{until}:{hashlib.sha256(blob).hexdigest()}'
    return hmac.digest(PREVIEW_KEY, value.encode(), 'sha256').hex()


def preview(sid, blob, header, stream):
    counts = dict.fromkeys(portable.TABLES, 0)
    admins = skipped = 0
    reserved = protected()
    with closing(db()) as c:
        foreign = installation(c) != header['source']
    for row in portable.records(stream):
        if row[0] == 'members':
            if row[1] in reserved:
                skipped += 1
                continue
            if row[2] == 'admin':
                admins += 1
        counts[row[0]] += 1
    until = int(time.time()) + 600
    return dict(
        counts=counts,
        admins=admins,
        skipped=skipped,
        foreign=foreign,
        version=header['version'],
        created=header['created'],
        until=until,
        token=token(sid, blob, until),
    )


def apply_rows(c, stream, reserved, foreign):
    # 쓰기 가능한 테이블과 열은 서버의 고정 목록으로 제한한다.
    c.execute('TRUNCATE events,usage,progress RESTART IDENTITY')
    batch = []
    count = 0
    for row in portable.records(stream):
        table, key = row[:2]
        if table == 'members':
            if key in reserved:
                continue
            if foreign and row[2] == 'admin':
                row[4] = 0
            c.execute('DELETE FROM members WHERE name=?', (key,))
            c.execute('DELETE FROM meta WHERE key=?', ('access:v1:' + key,))
        elif table == 'meta':
            if key.startswith('access:v1:') and key[10:] in reserved:
                continue
            c.execute('DELETE FROM meta WHERE key=?', (key,))
        if batch and (batch[0][0] != table or len(batch) >= 128):
            archive.insert(c, batch[0][0], batch)
            batch = []
        batch.append(row)
        if table == 'usage':
            count += 1
    if batch:
        archive.insert(c, batch[0][0], batch)
    if c.execute('SELECT count(*) FROM usage').fetchone()[0] != count:
        raise ValueError
    c.execute(
        "SELECT setval(pg_get_serial_sequence('events','id'),coalesce(max(id),0)+1,false) FROM events"
    )


def restore(header, stream, name):
    reserved = protected()
    original = portable_settings.current()
    settings = header['settings']
    # 다른 NAS의 컨테이너 이름과 보관 기간으로 이 장치의 감시 및 백업을 변경하지 않는다.
    with closing(db()) as target:
        if installation(target) != header['source']:
            for key in ('required', 'ignore'):
                settings['health'][key] = original['health'][key]
            settings['database']['days'] = original['database']['days']
    portable_settings.write_settings(settings, False)
    with history.history_lock, closing(db()) as c, c:
        c.execute('SET LOCAL lock_timeout = 10000')
        c.execute('LOCK TABLE ' + ','.join(archive.TABLES) + ' IN ACCESS EXCLUSIVE MODE')
        foreign = installation(c) != header['source']
        undo = portable_settings.snapshot(c, original)
        apply_rows(c, stream, reserved, foreign)
        portable_settings.queue(c, settings, undo)
        accounts.log_event(c, '시스템', name, '통합 백업 복원 요청')
    with auth.lock:
        auth.sessions.clear()
        auth.flows.clear()
    return undo


def perform(handler, sid, profile, body, blob):
    op = body.get('action')
    password = body.get('password')
    if op == 'last' and not blob:
        with closing(db()) as c:
            row = c.execute(
                'SELECT value FROM meta WHERE key=?', (portable_settings.LAST,)
            ).fetchone()
        return handler.response(last=json.loads(row[0]) if row else None)
    if op == 'export' and not blob:
        data = export(password)
        accounts.audit('시스템', profile['name'], '통합 백업 생성')
        return handler.reply(
            200,
            data,
            MIME,
            [('Content-Disposition', 'attachment; filename="orbit-hub.orbitbackup"')],
        )
    if op not in ('preview', 'restore'):
        return handler.reply(400)
    header, stream = portable.unpack(password, blob)
    if op == 'preview':
        return handler.response(**preview(sid, blob, header, stream))
    until = body.get('until')
    if (
        type(until) is not int
        or until < time.time()
        or body.get('confirm') != '복원'
        or not hmac.compare_digest(token(sid, blob, until), body.get('token', ''))
    ):
        return handler.response(409, error='파일을 다시 선택하고 내용을 확인하세요.')
    undo = restore(header, stream, profile['name'])
    try:
        handler.response(202, restarting=True, before=undo)
        handler.wfile.flush()
    finally:
        os._exit(0)


def action(handler):
    sid = handler.getcookie(auth.SID)
    with closing(db()) as c:
        profile = accounts.active_profile(sid, c)
    if not profile:
        return handler.reply(401)
    if profile.get('reset') or not accounts.owner(profile):
        return handler.reply(403)
    if time.time() - profile.get('at', 0) >= runtime.FRESH_LOGIN:
        return handler.response(403, error='다시 로그인한 뒤 30분 이내에 실행하세요.')
    if handler.headers.get_content_type() != MIME:
        return handler.reply(415)
    try:
        length = int(handler.headers.get('Content-Length', '0'))
        if not 0 < length <= portable.MAX_FILE + 4096:
            return handler.reply(413)
        if not REQUEST_LOCK.acquire(False):
            return handler.response(409, error='다른 백업 작업이 진행 중입니다.')
        try:
            raw = handler.rfile.readline(min(4096, length))
            body = json.loads(raw)
            if not raw.endswith(b'\n') or not isinstance(body, dict):
                return handler.reply(400)
            blob = handler.rfile.read(length - len(raw))
            if len(blob) + len(raw) != length:
                return handler.reply(400)
            with closing(db()) as c:
                if (
                    accounts.active_profile(sid, c) is not profile
                    or time.time() - profile['at'] >= runtime.FRESH_LOGIN
                ):
                    return handler.reply(403)
            if not accounts.owner(profile) or not maintenance._lock.acquire(False):
                return handler.response(409, error='백업 권한 또는 진행 중인 작업을 확인하세요.')
            try:
                return perform(handler, sid, profile, body, blob)
            finally:
                maintenance._lock.release()
        finally:
            REQUEST_LOCK.release()
    except (ValueError, KeyError, TypeError, RecursionError, zlib.error, AttributeError):
        return handler.response(
            400, error='백업 파일의 형식과 암호를 확인하세요. 손상된 파일은 사용할 수 없습니다.'
        )
    except OverflowError:
        return handler.response(413, error='통합 백업 크기 한도를 초과했습니다.')
    except (DBError, OSError, EOFError):
        return handler.response(
            503, error='백업 작업을 완료하지 못했습니다. DB 연결과 저장 공간을 확인하세요.'
        )
