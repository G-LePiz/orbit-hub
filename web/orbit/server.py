import hmac
import html
import json
import re
import secrets
import time
from contextlib import closing
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlencode, urlsplit

from . import (
    access,
    auth,
    docker_monitor,
    fleet,
    notice_rules,
    portable_api,
    reports,
    runtime,
    services,
    storage_analysis,
    system_check,
    timeline_api,
    widgets,
)
from .accounts import Accounts, active_profile, audit, login_modes, owner, setup_needed
from .agent_link import read_status
from .auth import (
    CALLBACK,
    DEVICE,
    DSM_URL,
    FLOW,
    SID,
    SITE,
    challenge,
    cookie,
    discovery,
    exchange,
    flows,
    lock,
    purge,
    sessions,
    settings,
)
from .branding import branded, check_brand, save_brand
from .control import ControlRoutes, dsm_status
from .device import app_version, device_info, product_style
from .health import check_limits, health, health_lock, health_snapshot, save_health, timers
from .history import usage_report
from .maintenance import BackupRoutes
from .metrics import app_status, host_metrics
from .pages import page_template
from .pwa import STATIC, PushRoutes, manifest
from .runtime import CONTROL, ROOT
from .storage import DBError, db


class Web(BackupRoutes, Accounts, PushRoutes, ControlRoutes, BaseHTTPRequestHandler):
    def handle_one_request(self):
        try:
            super().handle_one_request()
        except DBError:
            self.close_connection = True
            self.unavailable()

    def unavailable(self):
        headers = [('Retry-After', '10'), ('X-Orbit-Database', 'offline')]
        if self.command == 'GET' and not self.path.startswith('/api/'):
            return self.reply(
                503, page_template('db-unavailable.html').encode(), 'text/html', headers
            )
        return self.reply(503, b'{}', 'application/json', headers)

    def log_message(self, *args):
        pass

    def getcookie(self, key):
        try:
            return SimpleCookie(self.headers.get('Cookie', ''))[key].value
        except Exception:
            return ''

    def reply(self, status, data=b'', mime='text/plain', headers=()):
        self.send_response(status)
        for key, value in headers:
            self.send_header(key, value)
        self.send_header(
            'Cache-Control',
            'public, max-age=31536000, immutable' if mime == 'font/woff2' else 'private, no-store',
        )
        self.send_header('Content-Length', str(len(data)))
        self.send_header(
            'Content-Type',
            mime if mime in ('font/woff2', 'image/png') else mime + '; charset=utf-8',
        )
        self.send_header('Referrer-Policy', 'same-origin')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header(
            'Content-Security-Policy',
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; manifest-src 'self'; worker-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' "
            + auth.SSO,
        )
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(data)

    def redirect(self, url, *cookies):
        return self.reply(303, headers=[('Location', url)] + [('Set-Cookie', c) for c in cookies])

    def login(self, msg=''):
        with closing(db()) as c:
            first = '1' if setup_needed(c) else ''
        return self.reply(
            200,
            branded(page_template('login.html'))
            .replace('{{setup}}', first)
            .replace('{{sso}}', auth.SSO)
            .replace('{{modes}}', json.dumps(login_modes()))
            .replace('{{message}}', msg)
            .encode(),
            'text/html',
        )

    def do_POST(self):
        if self.headers.get('Origin') != SITE:
            return self.reply(403, b'Origin rejected')
        if self.path in (
            '/auth/setup',
            '/auth/local',
            '/api/password',
            '/api/sessions',
            '/api/accounts/list',
            '/api/accounts/modes',
            '/api/accounts/save',
            '/api/sso',
        ):
            return self.accounts()
        if self.path == '/api/fleet':
            return fleet.action(self)
        if self.path == '/api/services':
            return services.action(self)
        if self.path == '/api/notifications':
            return notice_rules.action(self)
        if self.path == '/api/layout':
            return widgets.save_layout(self)
        if self.path == '/api/portable':
            return portable_api.action(self)
        if self.path == '/api/system-check':
            return system_check.action(self)
        if self.path == '/api/database':
            return self.database_action()
        if self.path == '/api/push':
            return self.push_action()
        if self.path == '/api/control':
            return self.control_action()
        if self.path == '/api/health':
            return self._admin_settings(65536, self._update_limits)
        if self.path == '/api/branding':
            return self._admin_settings(185000, self._update_brand)
        if self.path == '/logout':
            with lock:
                sessions.pop(self.getcookie(SID), None)
            device = self.getcookie(DEVICE)
            if device and runtime.push_service:
                try:
                    runtime.push_service.remove(device)
                except OSError:
                    print('push storage unavailable', flush=True)
            return self.redirect(
                '/login', cookie(SID, '', 0), cookie(FLOW, '', 0), cookie(DEVICE, '', 0)
            )
        return self._start_sso()

    def _start_sso(self):
        if self.path != '/auth/start':
            return self.reply(404)
        if not login_modes()['dsm']:
            return self.reply(403)
        size = int(self.headers.get('Content-Length', '0'))
        if not 0 <= size <= 100:
            return self.reply(400)
        remember = parse_qs(self.rfile.read(size).decode()).get('remember') == ['yes']
        try:
            cfg = discovery()
            app = settings()
            key = secrets.token_urlsafe(32)
            flow = dict(
                state=secrets.token_urlsafe(32),
                nonce=secrets.token_urlsafe(32),
                verifier=secrets.token_urlsafe(48),
                remember=remember,
                until=time.time() + 600,
            )
            with lock:
                purge()
                if len(flows) >= 512:
                    return self.reply(429)
                flows[key] = flow
            params = dict(
                response_type='code',
                scope='openid',
                client_id=app['id'],
                redirect_uri=CALLBACK,
                state=flow['state'],
                nonce=flow['nonce'],
                code_challenge_method='S256',
                code_challenge=challenge(flow['verifier']),
            )
            target = cfg['authorization_endpoint'] + '?' + urlencode(params)
            if self.headers.get('X-Orbit-Login') == 'start':
                return self.reply(
                    200,
                    json.dumps({'target': target}).encode(),
                    'application/json',
                    [('Set-Cookie', cookie(FLOW, key, 600))],
                )
            return self.redirect(target, cookie(FLOW, key, 600))
        except Exception as err:
            print('discovery', type(err).__name__, flush=True)
            return self.login('인증 서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.')

    def _admin_settings(self, limit, save):
        with closing(db()) as c:
            profile = active_profile(self.getcookie(SID), c)
        if not profile:
            return self.reply(401)
        if profile['role'] != 'admin':
            return self.reply(403)
        if self.headers.get_content_type() != 'application/json':
            return self.reply(415)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= limit:
                return self.reply(413)
            save(json.loads(self.rfile.read(size)))
            try:
                audit(
                    '관리',
                    profile['name'],
                    '회사 브랜딩 변경' if self.path == '/api/branding' else '감지 설정 변경',
                )
            except DBError:
                # 설정 파일은 이미 저장됐으므로 재시도를 유도하지 않습니다.
                print('Orbit Hub: could not record settings audit', flush=True)
        except (ValueError, RecursionError):
            return self.reply(400)
        except (OSError, DBError):
            return self.reply(503)
        return self.reply(204)

    @staticmethod
    def _update_brand(data):
        save_brand(check_brand(data))

    @staticmethod
    def _update_limits(data):
        cfg = check_limits(data)
        with health_lock:
            old = health['config']
            health['config'] = cfg
            try:
                save_health()
            except OSError:
                health['config'] = old
                raise
            if old['cpu'] != cfg['cpu']:
                timers.pop('warn', None)
                timers.pop('crit', None)

    def callback(self, query):
        if not login_modes()['dsm']:
            return self.reply(403)
        with lock:
            purge()
            flow = flows.pop(self.getcookie(FLOW), None)
        if (
            not flow
            or not hmac.compare_digest(query.get('state', [''])[0].encode(), flow['state'].encode())
            or len(query.get('code', [])) != 1
        ):
            return self.redirect('/?expired=1', cookie(FLOW, '', 0))
        try:
            app = settings()
            user, uid = exchange(app, flow, query['code'][0])
            role = app['users'].get(user)
            if role not in ('admin', 'user') or not uid:
                audit('DSM', user, '거부')
                return self.redirect('/?denied=1', cookie(FLOW, '', 0))
            audit('DSM', user, '성공')
            duration = 604800 if flow['remember'] else 28800
            sid = secrets.token_urlsafe(32)
            profile = dict(
                name=user,
                device=access.device_label(self.headers),
                key=challenge(auth.ISSUER + '|' + str(uid)),
                role=role,
                migrate=user == app['owner'],
                at=int(time.time()),
                until=int(time.time()) + duration,
            )
            with lock:
                sessions.pop(self.getcookie(SID), None)
                sessions[sid] = profile
            return self.redirect(
                '/', cookie(SID, sid, duration if flow['remember'] else None), cookie(FLOW, '', 0)
            )
        except Exception as err:
            audit('DSM', '-', '인증 실패')
            print(
                'verification',
                type(err).__name__,
                getattr(err, 'code', 0),
                str(err) if str(err) in ('nonce', 'azp', 'key', 'issuer', 'identity') else '',
                flush=True,
            )
            return self.redirect('/?failed=1', cookie(FLOW, '', 0))

    def do_GET(self):
        if self.path == '/Pretendard-1.3.9.woff2':
            return self.reply(200, (ROOT / 'Pretendard-1.3.9.woff2').read_bytes(), 'font/woff2')
        if self.path == '/Pretendard-LICENSE.txt':
            return self.reply(200, (ROOT / 'Pretendard-LICENSE.txt').read_bytes())
        if self.path == fleet.PATH:
            return fleet.summary(self)
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        # Public on purpose: browsers fetch these without the session, and they hold no NAS data.
        if url.path == '/manifest.webmanifest':
            return self.reply(200, json.dumps(manifest()).encode(), 'application/manifest+json')
        if url.path in STATIC:
            name, mime = STATIC[url.path]
            try:
                return self.reply(200, (ROOT / name).read_bytes(), mime)
            except OSError:
                return self.reply(404)
        if url.path == '/api/update-progress':
            # No session here: the restart signs the owner out while they watch.
            # The id is the random request number only that owner was given.
            key = query.get('id', [''])[0]
            if not re.fullmatch('[0-9a-f]{32}', key):
                return self.reply(404)
            try:
                data = (CONTROL / 'out' / ('progress-' + key + '.json')).read_bytes()
            except OSError:
                return self.response(step='wait', percent=2)
            return self.reply(200, data, 'application/json')
        if url.path == '/auth/callback':
            return self.callback(query)
        if url.path not in (
            '/',
            '/api/status',
            '/login',
            '/api/history',
            '/api/report',
            '/api/container',
            '/api/timeline',
            '/api/storage',
        ):
            return self.reply(404)
        with closing(db()) as c:
            profile = active_profile(self.getcookie(SID), c)
            if profile and url.path in ('/', '/login'):
                profile = dict(profile, layouts=widgets.layouts(c, profile))
        if not profile:
            if url.path in (
                '/api/status',
                '/api/history',
                '/api/report',
                '/api/container',
                '/api/timeline',
                '/api/storage',
            ):
                return self.reply(401)
            msg = (
                '로그인 시간이 만료됐습니다. 다시 로그인하세요.'
                if 'expired' in query
                else '접근이 허용되지 않은 계정입니다.'
                if 'denied' in query
                else '인증에 실패했습니다. 다시 로그인하세요.'
                if 'failed' in query
                else ''
            )
            return self.login(msg)
        if url.path == '/api/storage':
            return storage_analysis.respond(self, profile, query)
        if url.path == '/api/timeline':
            if not access.permitted(profile, 'timeline'):
                return self.reply(403)
            return timeline_api.respond(self, profile, query)
        if url.path == '/api/container':
            return docker_monitor.respond(self, profile, query)
        if url.path == '/api/report':
            return reports.respond(self, profile, query)
        if url.path == '/api/history':
            return self.history_data(profile, query)
        if url.path == '/api/status':
            return self.status_data(profile['role'], profile['key'])
        info = device_info()
        page = (
            page_template('home.html')
            .replace('{{version}}', app_version())
            .replace('{{dsm}}', DSM_URL)
            .replace('{{model}}', info['model'])
            .replace('{{volcount}}', str(len(info['volumes'])))
            .replace('/* {{product}} */', product_style(info['model'], info['bays']))
        )
        for i, n in enumerate(info['volumes']):
            page = page.replace('{{vol%d}}' % (i + 1), str(n))
        data = branded(page.replace('{{vol1}}', '1').replace('{{vol2}}', '2')).replace(
            '{{account}}', html.escape(json.dumps(dict(profile, dbOwner=owner(profile))))
        )
        return self.reply(200, data.encode(), 'text/html')

    def history_data(self, profile, query):
        if not access.permitted(profile, 'statistics'):
            return self.reply(403)
        try:
            days = int(query.get('days', ['1'])[0])
            offset = int(query.get('offset', ['0'])[0])
            if days not in (1, 7, 30) or offset < 0 or offset * days >= 365:
                return self.reply(400)
        except ValueError:
            return self.reply(400)
        headers = [('X-Orbit-User', profile['key'])]
        try:
            result = usage_report(days, offset, profile['role'] == 'admin', int(time.time()))
            return self.reply(
                200,
                json.dumps(result, separators=(',', ':')).encode(),
                'application/json',
                headers,
            )
        except (ValueError, DBError, OSError):
            return self.reply(503, headers=headers)

    def status_data(self, role, key):
        headers = [('X-Orbit-User', key)]
        if role not in ('admin', 'viewer'):
            return self.reply(200, b'{}', 'application/json', headers)
        try:
            payload = read_status(time.time())
            payload.update(host_metrics())
            # "storage" is the second volume; a NAS with one volume has none.
            second = payload.pop('volume2', None)
            payload['storage'] = second if len(device_info()['volumes']) > 1 else None
            payload['dsm'] = dsm_status(time.time())
            payload['app'] = app_status(time.time()) if role == 'admin' else None
            payload['health'] = health_snapshot(role == 'admin')
            if role == 'viewer':
                payload['containers'] = None
            return self.reply(200, json.dumps(payload).encode(), 'application/json', headers)
        except (OSError, ValueError, KeyError):
            pass
        return self.reply(
            503,
            json.dumps(dict(health=health_snapshot(role == 'admin'))).encode(),
            'application/json',
            headers,
        )

    do_HEAD = do_GET
