import hashlib
import json
import re
import secrets
import threading
import time
from collections import OrderedDict
from contextlib import closing

from . import runtime
from .accounts import active_profile, audit, operator, owner
from .agent_link import agent_id, connected, read_state
from .auth import SID
from .metrics import app_status
from .runtime import CONTROL, FRESH_LOGIN
from .storage import DBError, db

# Docker 제어와 같은 큐를 사용하므로 결과 조회에는 서버가 기록한 요청만 허용한다.
UPDATE_ACTIONS = ('check', 'update', 'schedule', 'unschedule')
_update_requests = OrderedDict()
_update_lock = threading.Lock()


def remember_update(key, sid, command):
    with _update_lock:
        _update_requests[key] = (hashlib.sha256(sid.encode()).digest(), command)
        if len(_update_requests) > 512:
            _update_requests.popitem(last=False)


def update_result_allowed(key, sid, profile):
    if not isinstance(key, str):
        return False
    with _update_lock:
        session, command = _update_requests.get(key, (None, None))
    return session == hashlib.sha256(sid.encode()).digest() and (
        command == 'check' or owner(profile)
    )


def dsm_status(now):
    """DSM version and update notice from the NAS agent; None when it has nothing recent."""
    try:
        d = read_state(CONTROL)['dsm']
        fresh = type(d['checked']) is int and now - d['checked'] < 2 * 86400
        latest = d.get('latest')
        return dict(
            version=str(d['version'])[:60],
            available=d['available'] is True and fresh,
            latest=str(latest)[:60] if latest else None,
            checked=d['checked'] if fresh else None,
        )
    except (OSError, ValueError, KeyError, TypeError):
        return None


class ControlRoutes:
    def control_action(self):
        with closing(db()) as c:
            profile = active_profile(self.getcookie(SID), c)
        if not profile:
            return self.reply(401)
        if not operator(profile):
            return self.reply(403)
        if self.headers.get_content_type() == 'application/vnd.orbit.update':
            return self._upload_release(profile)
        if self.headers.get_content_type() != 'application/json':
            return self.reply(415)
        # Installed only when the NAS agent folders are mounted.
        if not (CONTROL / 'in').is_dir():
            return self.reply(404)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 1024:
                return self.reply(413)
            a = json.loads(self.rfile.read(size))
            if not isinstance(a, dict):
                return self.reply(400)
            action = a.get('action')
            fresh = time.time() - profile.get('at', 0) < FRESH_LOGIN
            try:
                state = read_state(CONTROL)
                alive = connected(state, time.time())
                device = agent_id(state)
                rows = state['containers']
                jobs = state.get('tasks', [])
                stacks = state.get('projects', [])
            except (OSError, ValueError, KeyError, TypeError):
                alive, rows, jobs, stacks, device = False, [], [], [], None
            if action == 'state':
                return self.response(
                    agent=alive,
                    deviceId=device,
                    fresh=fresh,
                    containers=rows,
                    tasks=jobs,
                    projects=stacks,
                )
            update_request = action == 'run' and a.get('command') in UPDATE_ACTIONS
            if action == 'result' and not fresh:
                update_request = update_result_allowed(a.get('id'), self.getcookie(SID), profile)
            if not fresh and not update_request:
                return self.response(
                    403, error='로그인 후 30분이 지났습니다. 다시 로그인한 뒤 실행하세요.'
                )
            if action == 'result':
                key = a.get('id')
                if not isinstance(key, str) or not re.fullmatch('[0-9a-f]{32}', key):
                    return self.reply(400)
                try:
                    data = (CONTROL / 'out' / ('result-' + key + '.json')).read_bytes()
                except FileNotFoundError:
                    return self.response(pending=True)
                return self.reply(200, data, 'application/json')
            if action != 'run':
                return self.reply(400)
            if 'deviceId' in a and a['deviceId'] != device:
                return self.response(409, error='연결된 NAS가 변경되었습니다. 다시 확인하세요.')
            return self._run_command(profile, a, alive, rows, jobs, stacks, device)
        except (ValueError, TypeError, AttributeError, RecursionError):
            return self.reply(400)
        except (DBError, OSError):
            return self.reply(503)

    def _upload_release(self, profile):
        if not owner(profile):
            return self.response(403, error='소유자 계정으로 다시 로그인하세요.')
        if (app_status(time.time()) or {}).get('mode') != 'offline':
            return self.response(409, error='오프라인 방식에서만 파일을 설치할 수 있습니다.')
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 12 < size <= (50 << 20) + 65536 + 4096 + 12:
                return self.reply(413)
            folder = CONTROL / 'in'
            if len(list(folder.iterdir())) >= 9:
                return self.reply(429)
            key = secrets.token_hex(16)
            package = folder / (key + '.orbit')
            with package.open('xb') as dest:
                while size:
                    chunk = self.rfile.read(min(size, 65536))
                    if not chunk:
                        raise ValueError('incomplete upload')
                    dest.write(chunk)
                    size -= len(chunk)
            return self._queue_command(profile, 'Orbit Hub', dict(action='offline-install'), key)
        except ValueError:
            return self.reply(400)
        except (DBError, OSError):
            return self.reply(503)

    def _run_command(self, profile, a, alive, rows, jobs, stacks, device=None):
        command, name = a.get('command'), a.get('name')
        if command not in (
            'start',
            'stop',
            'restart',
            'logs',
            'task',
            'project',
            'images',
            'update',
            'check',
            'schedule',
            'unschedule',
            'auto-on',
            'auto-off',
            'auto-manual',
            'auto-offline',
        ):
            return self.reply(400)
        if not alive:
            return self.response(503, error='NAS Agent의 응답이 없습니다.')
        if command == 'task':
            number = a.get('task')
            if type(number) is not int:
                return self.reply(400)
            job = next((r for r in jobs if r.get('id') == number and r.get('allowed')), None)
            if not job:
                return self.response(403, error='NAS에서 허용하지 않은 작업입니다.')
            name, order = str(job['name']), dict(action=command, task=number)
        elif command == 'check':
            name, order = 'Orbit Hub', dict(action=command)
        elif command == 'images':
            name, order = '이미지 확인', dict(action=command)
        elif command in (
            'schedule',
            'unschedule',
            'auto-on',
            'auto-off',
            'auto-manual',
            'auto-offline',
        ):
            if not owner(profile):
                return self.response(403, error='업데이트는 소유자만 할 수 있습니다.')
            name, order = 'Orbit Hub', dict(action=command)
        elif command == 'update':
            # Replaces the software itself, so only the owner.
            if not owner(profile):
                return self.response(403, error='업데이트는 소유자만 할 수 있습니다.')
            info = app_status(time.time())
            if not info or not info['available']:
                return self.response(409, error='설치할 새 버전이 없습니다.')
            name, order = 'Orbit Hub ' + info['latest'], dict(action=command)
        elif command == 'project':
            op, name = a.get('op'), a.get('project')
            if op not in ('plan', 'up', 'delete', 'update', 'rollback'):
                return self.reply(400)
            if not any(r.get('name') == name and r.get('allowed') for r in stacks):
                return self.response(403, error='NAS에서 허용하지 않은 프로젝트입니다.')
            order = dict(action=command, project=name, op=op)
            if op in ('update', 'rollback'):
                if a.get('confirm') != name:
                    return self.response(400, error='확인 값이 맞지 않습니다.')
                order['confirm'] = name
            if op == 'delete':
                picked = a.get('options')
                keys = ('volumes', 'data', 'images', 'files')
                if a.get('confirm') != name:
                    return self.response(400, error='프로젝트 이름이 맞지 않습니다.')
                if not isinstance(picked, dict) or any(
                    type(picked.get(k)) is not bool for k in keys
                ):
                    return self.reply(400)
                order.update(confirm=name, options={k: picked[k] for k in keys})
        elif any(r.get('name') == name and r.get('allowed') for r in rows):
            order = dict(action=command, name=name)
        else:
            return self.response(403, error='NAS에서 허용하지 않은 컨테이너입니다.')
        if device:
            order['deviceId'] = device
        return self._queue_command(profile, name, order)

    def _queue_command(self, profile, name, order, key=None):
        command = order['action']
        if len(list((CONTROL / 'in').iterdir())) >= 10:
            return self.reply(429)
        key = key or secrets.token_hex(16)
        tmp = CONTROL / 'in' / ('.' + key + '.tmp')
        detail = command + ' ' + name
        if command == 'project':
            detail = (
                'project '
                + order['op']
                + ' '
                + name
                + ''.join(' +' + k for k, v in order.get('options', {}).items() if v)
            )
        audit('제어', profile['name'], detail)
        tmp.write_text(json.dumps(dict(order, at=time.time())))
        tmp.replace(CONTROL / 'in' / (key + '.json'))
        if (
            command not in ('logs', 'check', 'images')
            and order.get('op') != 'plan'
            and runtime.push_service
        ):
            label = dict(
                start='컨테이너 시작',
                stop='컨테이너 중지',
                restart='컨테이너 재시작',
                task='작업 실행',
                up='프로젝트 추가',
                delete='프로젝트 삭제',
                update='업데이트',
                schedule='업데이트 예약',
                unschedule='업데이트 예약 취소',
                rollback='이전 버전으로 되돌리기',
                **{
                    'auto-on': '자동 업데이트 켜기',
                    'auto-off': '업데이트 알림만 받기',
                    'auto-manual': '수동 업데이트로 전환',
                    'auto-offline': '오프라인으로 전환',
                    'offline-install': '파일로 설치',
                },
            ).get(order.get('op', command), command)
            runtime.push_service.notify(
                dict(
                    title=label + ' 요청',
                    body=runtime.push.clip(name + ' · ' + profile['name'], 200),
                    tag='control-' + key,
                )
            )
        if command in UPDATE_ACTIONS or command == 'offline-install':
            remember_update(key, self.getcookie(SID), command)
        return self.response(id=key)
