import hashlib
import hmac
import json
import re
import secrets
import threading
import time
from contextlib import closing

from . import access, auth
from .auth import (
    CALLBACK,
    SID,
    _site,
    challenge,
    cookie,
    flows,
    lock,
    purge,
    remote,
    saved_sso,
    sessions,
    settings,
    sso_ready,
    use_sso,
)
from .runtime import FRESH_LOGIN, ROOT
from .storage import DBError, db

APP_IDS = (0, 1, 3, 5, 6, 7, 8)
work = threading.BoundedSemaphore(2)


def init_accounts():
    seed_admin()
    linked = None if (ROOT / 'oidc.json').is_file() else saved_sso()
    if linked:
        use_sso(linked['sso'])


def seed_admin():
    """Creates the installer's administrator, only while there is no account at all."""
    try:
        first = json.loads((ROOT / 'first-admin.json').read_text())
        name, secret = str(first['name']), str(first['secret'])
    except (OSError, ValueError, KeyError, TypeError):
        return
    if not re.fullmatch(r'[a-z0-9][a-z0-9._-]{2,39}', name) or not re.fullmatch(
        r'[0-9a-f]{32}:[0-9a-f]{64}', secret
    ):
        return
    with closing(db()) as c, c:
        if c.execute('SELECT 1 FROM members').fetchone():
            return
        # reset=1: the temporary password must be changed at the first login.
        c.execute(
            'INSERT INTO members VALUES(?,?,?,?,?,?,?,?)',
            (name, 'admin', json.dumps(list(APP_IDS)), 1, secret, 1, 1, 0),
        )


def modes(c):
    m = {k: bool(v) for k, v in dict(c.execute('SELECT dsm,local FROM modes').fetchone()).items()}
    m['dsm'] = m['dsm'] and sso_ready()
    return m


def log_event(c, source, name, result):
    c.execute(
        'INSERT INTO events(at,source,name,result) VALUES(?,?,?,?)',
        (int(time.time()), source, name[:80], result),
    )
    c.execute('DELETE FROM events WHERE id<=(SELECT max(id)-500 FROM events)')


def audit(source, name, result):
    with closing(db()) as c, c:
        log_event(c, source, name, result)


def hash_password(p, old=''):
    salt = bytes.fromhex(old.split(':')[0]) if old else secrets.token_bytes(16)
    return salt.hex() + ':' + hashlib.pbkdf2_hmac('sha256', p.encode(), salt, 600000).hex()


def valid_password(p):
    return isinstance(p, str) and 8 <= len(p) <= 128 and p.strip() and len(set(p)) >= 5


def member_info(row):
    return dict(
        name=row['name'],
        role=row['role'],
        apps=json.loads(row['apps']),
        active=bool(row['active']),
        version=row['version'],
        reset=bool(row['reset']),
        verified=bool(row['verified']),
    )


def member(c, name):
    return c.execute('SELECT * FROM members WHERE name=?', (name,)).fetchone()


def active_profile(sid, c):
    with lock:
        purge()
        p = sessions.get(sid)
    if not p:
        return None
    if p.get('local'):
        u = member(c, p['name'])
        if u and u['active'] and u['version'] == p['version'] and modes(c)['local']:
            return p
    elif modes(c)['dsm'] and settings()['users'].get(p['name']) == p['role']:
        return p
    return None


def operators_file():
    try:
        data = json.loads((ROOT / 'operators.json').read_text())
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def hub_owner():
    """Named in operators.json, or else whoever created the first account."""
    named = operators_file().get('owner')
    if named:
        return named
    try:
        with closing(db()) as c:
            row = c.execute("SELECT value FROM meta WHERE key='owner'").fetchone()
    except DBError:
        return None
    return row[0] if row else None


def setup_needed(c):
    """A new installation: a setup code was issued and there is no account yet."""
    return bool(operators_file().get('setup')) and not c.execute('SELECT 1 FROM members').fetchone()


def owner(p):
    """The DSM owner, or the Hub administrator the installer created."""
    if p['role'] != 'admin':
        return False
    if p.get('local'):
        return p['name'] == hub_owner()
    return p['name'] == settings().get('owner')


def operator(p):
    """Who may control the NAS: the DSM owner, and Hub admins named in operators.json."""
    if owner(p):
        return True
    if not p.get('local') or p['role'] != 'admin':
        return False
    try:
        names = json.loads((ROOT / 'operators.json').read_text())['local']
    except (OSError, ValueError, KeyError, TypeError):
        return False
    return isinstance(names, list) and p['name'] in names


def checked_modes(c):
    m = modes(c)
    return m['dsm'] or (
        m['local']
        and c.execute(
            "SELECT 1 FROM members WHERE active=1 AND verified=1 AND role='admin'"
        ).fetchone()
    )


def require(condition, msg='입력값을 확인하세요.'):
    if not condition:
        raise ValueError(msg)


def login_modes():
    with closing(db()) as c:
        return modes(c)


class Accounts:
    def response(self, status=200, **data):
        return self.reply(status, json.dumps(data).encode(), 'application/json')

    def accounts(self):
        try:
            if self.headers.get_content_type() != 'application/json':
                return self.reply(415)
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 8192:
                return self.reply(413)
            raw = self.rfile.read(length)
            a = json.loads(raw)
            if not isinstance(a, dict):
                return self.reply(400)
            sid = self.getcookie(SID)
            with closing(db()) as c, c:
                p = active_profile(sid, c)
                if self.path == '/auth/setup':
                    return self.first_account(c, a, sid)
                if self.path == '/auth/local':
                    return self.local_login(c, a, sid)
                if not p:
                    return self.reply(401)
                if self.path == '/api/sessions':
                    return access.manage(self, c, sid, p, a, owner(p), log_event)
                if self.path == '/api/password':
                    if not p.get('local'):
                        return self.reply(403)
                    return self.password_change(c, p, a)
                if p['role'] != 'admin':
                    return self.reply(403)
                if self.path == '/api/sso':
                    return self.sso_settings(c, p, a)
                if self.path == '/api/accounts/list':
                    users = [
                        dict(member_info(r), menus=access.decode_menus(r['menu_data']))
                        for r in c.execute(
                            'SELECT m.*, a.value AS menu_data FROM members m LEFT JOIN meta a ON a.key=(? || m.name) ORDER BY m.name',
                            (access.PREFIX,),
                        )
                    ]
                    events = [
                        dict(r)
                        for r in c.execute('SELECT * FROM events ORDER BY id DESC LIMIT 100')
                    ]
                    return self.response(users=users, events=events, modes=modes(c), owner=owner(p))
                c.execute('SELECT pg_advisory_xact_lock(19001)')
                if not active_profile(sid, c):
                    return self.reply(401)
                if self.path == '/api/accounts/modes':
                    return self._update_login_modes(c, p, a)
                return self._save_member(c, p, a)
        except (ValueError, TypeError, RecursionError) as err:
            return self.response(
                400,
                error=str(err)
                if type(err) is ValueError and str(err)[:1] in '아입계임로비D'
                else '입력값을 확인하세요.',
            )
        except (DBError, OSError):
            return self.reply(503)

    def _update_login_modes(self, c, p, a):
        m = modes(c)
        if type(a.get('dsm')) is not bool or type(a.get('local')) is not bool:
            return self.reply(400)
        if not owner(p) and not (p.get('local') and a['dsm'] and a['local'] == m['local']):
            return self.reply(403)
        c.execute('UPDATE modes SET dsm=?,local=?', (a['dsm'], a['local']))
        require(
            checked_modes(c),
            '로그인을 완료한 자체 관리자를 먼저 준비하세요. 두 방식을 모두 끌 수 없습니다.',
        )
        log_event(c, '관리', p['name'], '로그인 방식 변경')
        c.commit()
        with lock:
            for k, v in list(sessions.items()):
                if not a['local' if v.get('local') else 'dsm']:
                    sessions.pop(k, None)
            if not a['dsm']:
                flows.clear()
        return self.response(reload=not a['local' if p.get('local') else 'dsm'])

    def _save_member(self, c, p, a):
        name = a.get('name')
        require(
            isinstance(name, str) and re.fullmatch(r'[a-z0-9][a-z0-9._-]{2,39}', name),
            '아이디는 영문 소문자 또는 숫자로 시작하는 3~40자입니다.',
        )
        require(
            name not in [n.lower() for n in settings()['users']],
            'DSM 등록 계정과 다른 아이디를 사용하세요.',
        )
        old = member(c, name)
        role = a.get('role')
        require(role in ('admin', 'user', 'viewer') and type(a.get('active')) is bool)
        if (role == 'admin' or (old and old['role'] == 'admin')) and not owner(p):
            return self.reply(403)
        require(
            a.get('version') == (old['version'] if old else 0),
            '계정 정보가 변경됐습니다. 목록을 다시 열어주세요.',
        )
        apps = a.get('apps')
        require(isinstance(apps, list) and all(type(i) is int and i in APP_IDS for i in apps))
        pw = a.get('password', '')
        require(
            type(pw) is str and ((old and not pw) or valid_password(pw)),
            '임시 비밀번호는 8~128자로 서로 다른 문자 5개 이상을 사용하세요.',
        )
        secret = hash_password(pw) if pw else old['secret']
        verified = int(
            bool(old and old['verified'] and not pw and role == old['role'] and a['active'])
        )
        c.execute(
            'INSERT INTO members VALUES(?,?,?,?,?,?,?,?) ON CONFLICT (name) DO UPDATE SET role=excluded.role,apps=excluded.apps,active=excluded.active,secret=excluded.secret,reset=excluded.reset,version=excluded.version,verified=excluded.verified',
            (
                name,
                role,
                json.dumps(sorted(set(apps))),
                a['active'],
                secret,
                1 if pw else old['reset'],
                a['version'] + 1,
                verified,
            ),
        )
        require(
            checked_modes(c),
            'DSM 로그인을 먼저 켜세요. 마지막 자체 관리자를 변경할 수 없습니다.',
        )
        changed = access.save_menus(c, a, old)
        summary = access.member_summary(old, a, changed)
        log_event(c, '관리', p['name'], summary)

        c.commit()
        access.invalidate_member(name, a['version'] + 1)
        return self.response()

    def _sso_summary(self, from_file, linked):
        if from_file:
            # What is connected, for reading only. The secret stays in the file.
            try:
                app = str(settings().get('id') or '')
            except (OSError, ValueError, AttributeError):
                app = ''
            return self.response(
                source='file',
                callback=CALLBACK,
                sso=auth.SSO,
                id=app,
                ready=bool(app) and sso_ready(),
            )
        names = (linked or {}).get('users', {})
        boss = (linked or {}).get('owner') or ''
        return self.response(
            source='screen' if linked else '',
            callback=CALLBACK,
            sso=(linked or {}).get('sso') or _site['sso'] or _site['dsm'],
            id=(linked or {}).get('id', ''),
            owner=boss,
            users=sorted(n for n in names if n != boss),
        )

    def sso_settings(self, c, p, a):
        """Connects DSM sign-in from the settings screen. Owner only; the secret is never sent back."""
        if not owner(p):
            return self.response(403, error='DSM 로그인 연결은 소유자만 할 수 있습니다.')
        action = a.get('action')
        from_file = (ROOT / 'oidc.json').is_file()
        linked = None if from_file else saved_sso()
        if action == 'get':
            return self._sso_summary(from_file, linked)
        if action not in ('save', 'remove'):
            return self.reply(400)
        if from_file:
            return self.response(
                409, error='설정 파일(web/oidc.json)로 연결되어 있어 여기서는 바꾸지 않습니다.'
            )
        if time.time() - p.get('at', 0) >= FRESH_LOGIN:
            return self.response(
                403, error='로그인 후 30분이 지났습니다. 다시 로그인한 뒤 저장하세요.'
            )
        if action == 'remove':
            if not (
                modes(c)['local']
                and c.execute(
                    "SELECT 1 FROM members WHERE active=1 AND verified=1 AND role='admin'"
                ).fetchone()
            ):
                return self.response(
                    400,
                    error='Orbit Hub 관리자 계정 로그인이 켜져 있어야 연결을 해제할 수 있습니다.',
                )
            c.execute("DELETE FROM meta WHERE key='sso'")
            log_event(c, '관리', p['name'], 'DSM 로그인 연결 해제')
            c.commit()
            use_sso(_site['sso'])
        else:

            def text(key):
                return a.get(key).strip() if isinstance(a.get(key), str) else ''

            url = text('sso').rstrip('/')
            app = text('id')
            secret = text('secret') or (linked or {}).get('secret', '')
            boss = text('owner')
            others = a.get('users')
            name = r'[^\s,:/]{1,64}'
            if not re.fullmatch(r'https://[A-Za-z0-9.-]+(:\d{1,5})?', url):
                return self.response(400, error='DSM 주소는 https://이름:포트 형식으로 입력하세요.')
            if not re.fullmatch(r'\S{1,128}', app) or not re.fullmatch(r'\S{1,256}', secret):
                return self.response(400, error='애플리케이션 ID와 비밀 키를 입력하세요.')
            if (
                not re.fullmatch(name, boss)
                or not isinstance(others, list)
                or len(others) > 50
                or not all(isinstance(n, str) and re.fullmatch(name, n) for n in others)
            ):
                return self.response(400, error='DSM 아이디를 확인하세요.')
            try:
                found = remote(url + '/webman/sso/.well-known/openid-configuration', base=url)
                if found['issuer'] != url + '/webman/sso':
                    raise ValueError('issuer')
            except Exception as err:
                print('sso check', type(err).__name__, flush=True)
                return self.response(
                    400,
                    error='이 주소에서 SSO Server를 찾지 못했습니다. SSO Server의 OIDC 사용 설정, 서버 URL, 인증서를 확인하세요.',
                )
            users = {n: 'user' for n in others}
            users[boss] = 'admin'
            c.execute(
                "INSERT INTO meta VALUES('sso',?) ON CONFLICT (key) DO UPDATE SET value=excluded.value",
                (json.dumps(dict(sso=url, id=app, secret=secret, owner=boss, users=users)),),
            )
            c.execute('UPDATE modes SET dsm=1')
            log_event(c, '관리', p['name'], 'DSM 로그인 연결 저장')
            c.commit()
            use_sso(url)
        with lock:
            flows.clear()
            # Whoever signed in through the old connection signs in again, except the one saving.
            for key, value in list(sessions.items()):
                if not value.get('local') and key != self.getcookie(SID):
                    sessions.pop(key, None)
        return self.response()

    def first_account(self, c, a, sid):
        """Creates the owner of a new installation. Works only while there is no account at all."""
        if not setup_needed(c):
            return self.reply(403)
        now = int(time.time())
        tries = c.execute(
            "SELECT count(*) FROM events WHERE source='Hub' AND name='-setup' AND at>?",
            (now - 300,),
        ).fetchone()[0]
        if tries >= 6 or not work.acquire(False):
            return self.reply(429)
        try:
            code = re.sub(r'[^A-Z0-9]', '', str(a.get('code', ''))[:32].upper())
            if not hmac.compare_digest(
                hashlib.sha256(code.encode()).hexdigest(), str(operators_file().get('setup'))
            ):
                log_event(c, 'Hub', '-setup', '실패')
                c.commit()
                return self.response(401, error='설치 코드를 확인하세요.')
            name = a.get('name').strip().lower() if isinstance(a.get('name'), str) else ''
            require(
                re.fullmatch(r'[a-z0-9][a-z0-9._-]{2,39}', name),
                '아이디는 영문 소문자 또는 숫자로 시작하는 3~40자입니다.',
            )
            require(
                valid_password(a.get('password')),
                '비밀번호는 8~128자로 서로 다른 문자 5개 이상을 사용하세요.',
            )
            secret = hash_password(a['password'])
            c.execute('SELECT pg_advisory_xact_lock(19001)')
            if not setup_needed(c):
                return self.reply(403)
            c.execute(
                'INSERT INTO members VALUES(?,?,?,?,?,?,?,?)',
                (name, 'admin', json.dumps(list(APP_IDS)), 1, secret, 0, 1, 1),
            )
            c.execute(
                "INSERT INTO meta VALUES('owner',?) ON CONFLICT (key) DO UPDATE SET value=excluded.value",
                (name,),
            )
            info = member_info(member(c, name))
            log_event(c, 'Hub', name, '성공')
            c.commit()
            key = secrets.token_urlsafe(32)
            with lock:
                sessions.pop(sid, None)
                sessions[key] = dict(
                    **info,
                    device=access.device_label(self.headers),
                    key=challenge('local|' + name),
                    local=True,
                    migrate=False,
                    at=now,
                    until=now + 28800,
                )
            return self.reply(204, headers=[('Set-Cookie', cookie(SID, key))])
        finally:
            work.release()

    def local_login(self, c, a, sid):
        if not modes(c)['local']:
            return self.reply(403)
        name = a.get('name', '').strip().lower() if isinstance(a.get('name'), str) else ''
        if not re.fullmatch('[a-z0-9][a-z0-9._-]{2,39}', name):
            name = '-'
        pw = a.get('password')
        require(isinstance(pw, str) and len(pw) <= 128)
        now = int(time.time())
        n, g = c.execute(
            "SELECT count(CASE WHEN name=? AND at>? THEN 1 END),count(CASE WHEN at>? THEN 1 END) FROM events WHERE source='Hub' AND result='실패'",
            (name, now - 300, now - 60),
        ).fetchone()
        if n >= 6 or g >= 35 or not work.acquire(False):
            return self.reply(429)
        try:
            u = member(c, name)
            digest = hash_password(pw, u['secret'] if u else '')
            if not u or not u['active'] or not hmac.compare_digest(digest, u['secret']):
                log_event(c, 'Hub', name, '실패')
                return self.reply(401)
            if u['reset']:
                if not a.get('new'):
                    return self.reply(428)
                require(
                    valid_password(a['new']) and a['new'] != pw,
                    '임시 비밀번호와 다른 8~128자를 입력하세요.',
                )
                digest = hash_password(a['new'])
            c.execute('SELECT pg_advisory_xact_lock(19001)')
            if not modes(c)['local'] or member(c, name)['version'] != u['version']:
                return self.reply(401)
            c.execute(
                'UPDATE members SET verified=1,secret=?,version=version+reset,reset=0 WHERE name=?',
                (digest, name),
            )
            info = member_info(member(c, name))
            if info['role'] == 'viewer':
                info['menus'] = access.read_menus(c, name)
            log_event(c, 'Hub', name, '성공')
            c.commit()
            remember = a.get('remember') is True
            duration = 604800 if remember else 28800
            key = secrets.token_urlsafe(32)
            with lock:
                sessions.pop(sid, None)
                sessions[key] = dict(
                    **info,
                    device=access.device_label(self.headers),
                    key=challenge('local|' + name),
                    local=True,
                    migrate=False,
                    at=now,
                    until=now + duration,
                )
            return self.reply(
                204, headers=[('Set-Cookie', cookie(SID, key, duration if remember else None))]
            )
        finally:
            work.release()

    def password_change(self, c, p, a):
        pw = a.get('password')
        require(
            isinstance(pw, str)
            and len(pw) <= 128
            and valid_password(a.get('new'))
            and pw != a['new'],
            '새 비밀번호는 기존과 다른 8~128자로 입력하세요.',
        )
        u = member(c, p['name'])
        if not hmac.compare_digest(hash_password(pw, u['secret']), u['secret']):
            log_event(c, 'Hub', p['name'], '비밀번호 변경 실패')
            with lock:
                sessions.pop(self.getcookie(SID), None)
            return self.reply(401)
        changed = c.execute(
            'UPDATE members SET secret=?,version=version+1 WHERE name=? AND version=?',
            (hash_password(a['new']), p['name'], p['version']),
        )
        require(changed.rowcount == 1)
        log_event(c, 'Hub', p['name'], '비밀번호 변경')
        c.commit()
        access.invalidate_member(p['name'], p['version'] + 1)
        return self.reply(204, headers=[('Set-Cookie', cookie(SID, '', 0))])
