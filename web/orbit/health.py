import json
import re
import threading
from collections import deque
from contextlib import closing
from pathlib import Path

from . import docker_monitor
from .device import host_file
from .storage import DBError, db

# Orbit Hub health monitor. Keep the last confirmed state through gaps in telemetry.
health_file = Path('/tmp/orbit-health.json')
health_lock = threading.RLock()
defaults = dict(
    cpu=[80, 95],
    memory=[85, 95],
    volume1=[80, 90],
    storage=[80, 90],
    temp=[75, 85],
    minutes=5,
    required=[],
    ignore=[],
)
health = dict(config=defaults, active={}, events=[], seq=0)
pending_events = deque(maxlen=4096)
timers = {}
sensors = {}


def check_limits(cfg):
    if type(cfg) is not dict or set(cfg) != set(defaults):
        raise ValueError
    for k, v in cfg.items():
        if k in ('required', 'ignore'):
            if (
                type(v) is not list
                or len(v) > 512
                or any(
                    type(n) is not str or not re.fullmatch('[a-zA-Z0-9_.-]{1,255}', n) for n in v
                )
            ):
                raise ValueError
        elif k == 'minutes':
            if type(v) is not int or not 1 <= v <= 60:
                raise ValueError
        elif (
            type(v) is not list
            or len(v) != 2
            or any(type(n) is not int for n in v)
            or not 1 <= v[0] < v[1] <= 100
        ):
            raise ValueError
    if set(cfg['required']) & set(cfg['ignore']):
        raise ValueError
    return cfg


def save_health():
    tmp = health_file.with_suffix('.tmp')
    tmp.write_text(json.dumps(health, separators=(',', ':')))
    tmp.replace(health_file)


def protection(now):
    out = {'at': now, 'security': None, 'tasks': None, 'blocked': None, 'sample': None}
    try:
        with closing(db()) as c:
            rows = c.execute(
                'SELECT at,source,result FROM events WHERE at BETWEEN ? AND ? ORDER BY id DESC',
                (now - 86400, now),
            ).fetchall()
        log = [
            dict(at=t, source=s, result=r)
            for t, s, r in rows
            if s in ('Hub', 'DSM') and r in ('성공', '실패', '거부', '인증 실패')
        ]
        failed = [v for v in log if v['result'] != '성공']
        out['security'] = dict(
            success=len(log) - len(failed),
            failed=len(failed),
            recent=sum(x['at'] > now - 600 for x in failed),
            events=log[:10],
            limited=len(rows) >= 500,
        )
    except DBError:
        pass
    try:
        obj = json.loads(host_file('ops.json').read_bytes())
        t = int(obj['at'])
        out['sample'] = t
        if not -60 <= now - t <= 900:
            return out
        if type(obj.get('blocked')) is int and obj['blocked'] >= 0:
            out['blocked'] = obj['blocked']
        tasks = []
        for item in obj['tasks']:
            name = str(item['name'])[:80]
            state = str(item['result']).lower()
            start = int(item.get('start') or 0)
            end = int(item.get('end') or 0)
            if not 0 < start <= now + 60:
                start = 0
            if not start <= end <= now + 60:
                end = 0
            status = (
                '실패'
                if state in ('fail', 'failed', 'error')
                else '중단'
                if state
                in ('interrupt', 'interrupted', 'cancel', 'cancelled', 'partial', 'warning')
                else '성공'
                if state in ('done', 'success', 'succeeded') and (start or end)
                else '확인 필요'
            )
            if (
                status == '성공'
                and name in ('Synology Photo', '사진 백업')
                and now - (end or start) > 172800
            ):
                status = '지연'
            tasks.append(dict(name=name, status=status, start=start, end=end))
        out['tasks'] = tasks
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError):
        pass
    return out


def protection_notes(o, note):
    s = o['security']
    if s:
        note(
            'ops:login',
            2 if s['recent'] >= 10 else int(s['recent'] >= 5),
            '로그인 실패 반복',
            'Orbit Hub에서 최근 10분간 인증 실패 또는 거부가 반복되었습니다.',
            '보안 모니터에서 로그인 이력을 확인하세요.',
        )
    tasks = o['tasks']
    if tasks is not None:
        level = max(
            [2 if x['status'] == '실패' else int(x['status'] != '성공') for x in tasks], default=1
        )
        note(
            'ops:backup',
            level,
            '백업 점검 필요',
            'Hyper Backup 작업 결과 또는 최근 백업 시각을 확인하세요.',
            '백업 모니터에서 해당 작업을 확인하세요.',
        )
    if o['sample'] or tasks is not None or health.get('ops_seen'):
        health['ops_seen'] = True
        note(
            'ops:feed',
            int(tasks is None),
            '백업 수집 지연',
            '최신 Hyper Backup 기록을 읽지 못했습니다.',
            'DSM 작업 스케줄러의 Orbit Agent를 확인하세요.',
        )


def hardware():
    def read(path):
        try:
            return path.read_text().strip()
        except OSError:
            return ''

    raids = {
        p.parent.parent.name: int(v)
        for p in Path('/sys/block').glob('md*/md/degraded')
        if (v := read(p)).isdigit()
    }
    disks = {
        p.parent.parent.name: v
        for p in Path('/sys/block').glob('*/device/state')
        if re.fullmatch(r'(sd[a-z]+|sata[0-9]+|sas[0-9]+)', p.parent.parent.name) and (v := read(p))
    }
    temps = []
    for p in Path('/sys/class/hwmon').glob('hwmon*'):
        if read(p / 'name') in ('coretemp', 'k10temp'):
            temps.extend(
                int(v) / 1000
                for f in p.glob('temp*_input')
                if (v := read(f)).isdigit() and 0 < int(v) < 130000
            )
    return dict(raid=raids, disk=disks, temp=max(temps, default=None))


def read_smart(now):
    path = host_file('smart.txt')
    try:
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 65536:
            return {}
        rows = path.read_text(errors='replace').splitlines()
        ts = int(rows[0])
        if rows[-1] != 'end' or not -10 <= now - ts <= 750:
            return {}
    except (ValueError, OSError, IndexError):
        return {}
    result = {}
    for part in re.split(r'(?m)^drive ', '\n'.join(rows))[1:]:
        slot, _, body = part.partition('\n')
        if not re.fullmatch(r'[1-9]\d?', slot):
            continue
        info = dict(time=ts, attrs={}, status='unknown', test='unknown', errors=None)
        result[slot] = info
        if re.search(r'\b(STANDBY|SLEEP)\b', body):
            info['status'] = 'sleep'
            continue
        m = re.search(r'(?im)^SMART (?:overall.*?|Health.*?)\s*:\s*(PASSED|OK|FAIL\w*)', body)
        if m:
            info['status'] = 'failed' if m[1].upper().startswith('FAIL') else 'passed'
        for line in body.splitlines():
            f = line.split()
            if (
                len(f) >= 10
                and f[0]
                in ('5', '9', '12', '184', '187', '188', '190', '194', '197', '198', '199', '200')
                and f[9].isdigit()
            ):
                info['attrs'][f[0]] = int(f[9])
                if f[8] == 'FAILING_NOW':
                    info['status'] = 'failed'
            if line.startswith('No Errors Logged'):
                info['errors'] = 0
            err = re.match(r'ATA Error Count:\s*(\d+)', line)
            if err:
                info['errors'] = int(err[1])
            if line.startswith('No self-tests'):
                info['test'] = 'none'
            if re.match(r'^#\s*1\s', line):
                for word, state in [
                    ('completed without error', 'passed'),
                    ('failure', 'failed'),
                    ('failed', 'failed'),
                    ('aborted', 'aborted'),
                    ('interrupted', 'aborted'),
                    ('in progress', 'running'),
                ]:
                    if word in line.lower():
                        info['test'] = state
                        break
                age = re.search(r'\d+%\s+(\d+)', line)
                if age:
                    info['testHour'] = int(age[1])
    return result


def smart_alerts(now, note):
    rows = read_smart(now)
    snapshots = health.setdefault('smart', {})
    output = {}
    # Every bay that reports, plus bays seen before, so that a vanished disk is still noticed.
    for slot in sorted(set(rows) | set(snapshots), key=int):
        key = 'smart:' + slot
        title = '디스크 ' + slot + ' · S.M.A.R.T.'
        row = rows.get(slot, dict(status='missing', attrs={}, test='unknown'))
        prev = snapshots.get(slot, {})
        a = row['attrs']
        sleep = row['status'] == 'sleep'
        complete = row['status'] == 'passed' and all(k in a for k in ('5', '197', '198'))
        output[slot] = dict(row, last=prev if sleep or row['status'] == 'missing' else None)
        note(
            key + ':read',
            0 if sleep or complete or row['status'] == 'failed' else 1,
            title + ' 수집',
            '절전 중'
            if sleep
            else '진단 파일 지연'
            if row['status'] == 'missing'
            else '진단 수신'
            if complete or row['status'] == 'failed'
            else '일부 진단값 미수신',
            'DSM 작업 스케줄러의 Orbit Agent와 드라이브 지원 항목을 확인하세요.',
        )
        if sleep or row['status'] == 'missing':
            continue
        issues = []
        if row['status'] == 'failed':
            issues.append('건강 상태 실패')
        for num, label in [('197', '보류 섹터'), ('198', '복구 불가 섹터')]:
            if a.get(num):
                issues.append(label + ' ' + str(a[num]))
        level = 2 if issues else 0
        if a.get('5'):
            issues.append('재할당 섹터 ' + str(a['5']))
            level = max(1, level)
        old = health['active'].get(key, {})
        if complete or level >= max(1, old.get('level', 0)):
            note(
                key,
                level,
                title,
                ' · '.join(issues) or '주요 진단 항목 정상',
                '중요 데이터를 먼저 백업하고 DSM 저장소 관리자에서 드라이브 상태와 교체 필요성을 확인하세요.',
            )
        if row['test'] in ('failed', 'passed'):
            note(
                key + ':test',
                2 if row['test'] == 'failed' else 0,
                title + ' 자체 검사',
                '최근 자체 검사 실패' if row['test'] == 'failed' else '최근 자체 검사 통과',
                '백업을 확인하고 DSM 저장소 관리자에서 자체 검사 기록을 확인하세요.',
            )
        if complete:
            if prev and prev.get('time') != row['time']:
                for num, label in [('199', '전송 CRC 오류'), ('187', '보고된 복구 불가 오류')]:
                    base = prev['attrs'].get(num)
                    if base is not None and num in a:
                        diff = a[num] - base
                        if diff > 0 or (key + ':' + num in health['active'] and diff == 0):
                            note(
                                key + ':' + num,
                                int(diff > 0),
                                title,
                                label
                                + (' ' + str(diff) + '건 증가' if diff else ' 추가 발생 없음'),
                                'DSM에서 드라이브 연결과 오류 이력을 확인하세요.',
                            )
            snapshots[slot] = row
    sensors['smart'] = output


def record_change(now, k, level, title, reason, advice):
    active = health['active']
    prev = active.get(k)
    if (prev or {}).get('level', 0) == level:
        # 같은 단계에서 원인이 달라져도 중복 알림 없이 현재 상태를 갱신합니다.
        if prev and k.startswith('app:') and prev['reason'] != reason:
            active[k] = dict(prev, reason=reason)
        return
    health['seq'] += 1
    item = dict(
        id=health['seq'],
        key=k,
        level=level,
        title=title,
        reason=reason,
        advice=advice,
        time=now,
        start=prev['start'] if prev else now,
    )
    if level:
        active[k] = item
    else:
        active.pop(k)
    pending_events.append(item)
    health['events'].insert(0, item)
    del health['events'][100:]


def duration(now, k, on):
    if not on:
        timers.pop(k, None)
        return 0
    return now - timers.setdefault(k, now)


def assess_metric(now, note, k, name, x, advice):
    cfg = health['config']
    active = health['active']
    if x is None:
        return
    a, b = cfg[k]
    unit = '°C' if k == 'temp' else '%'
    level = 2 if x >= b else 1 if x >= a else 0
    if k == 'cpu':
        delay = cfg['minutes'] * 60
        w = duration(now, 'warn', x >= a)
        c = duration(now, 'crit', x >= b)
        previous = active.get(k, {}).get('level', 0)
        level = (
            2
            if c >= delay or (previous == 2 and x >= b)
            else 1
            if w >= delay or (previous and x >= a)
            else 0
        )
    note(
        k,
        level,
        name,
        f'{x:.1f}{unit} · 주의 {a}{unit} / 위험 {b}{unit}'
        + (f' · {cfg["minutes"]}분 지속 기준' if k == 'cpu' else ''),
        advice,
    )


def assess_hardware(hw, now, note, metric):
    sensors.update(hw)
    if 'ops' in hw:
        protection_notes(hw['ops'], note)
    smart_alerts(now, note)
    metric('temp', 'CPU 온도', hw['temp'], '통풍구와 냉각 팬의 작동 상태를 확인하세요.')
    for name, n in hw['raid'].items():
        note(
            'raid:' + name,
            2 if n else 0,
            'RAID ' + name,
            '부족한 구성 장치 ' + str(n) + '개',
            'DSM 저장소 관리자에서 스토리지 풀 상태와 백업을 확인하세요.',
        )
    for name, state in hw['disk'].items():
        if state in ('offline', 'blocked', 'transport-offline', 'running'):
            note(
                'disk:' + name,
                0 if state == 'running' else 2,
                '디스크 ' + name,
                state,
                'DSM 저장소 관리자에서 드라이브 연결과 상태를 확인하세요.',
            )


def assess_containers(now, d, note):
    active = health['active']
    cfg = health['config']
    rows = d.get('containers')
    missing = not d.get('volume1') or rows is None
    wait = duration(now, 'host', missing)
    note(
        'host',
        1 if wait >= 15 else 0,
        'DSM 지표 수집',
        '볼륨 1 또는 Docker 정보 지연' if missing else '수집 재개',
        'DSM 작업 스케줄러에서 Orbit Agent 실행 결과를 확인하세요.',
    )
    if rows is None:
        return
    reasons = docker_monitor.evaluate(rows, d.get('measured') or now)
    states = {r['name']: r['state'] for r in rows}
    for name in sorted(
        set(states) | set(cfg['required']) | {k[4:] for k in active if k.startswith('app:')}
    ):
        state = states.get(name, '목록에 없음')
        level = (
            2
            if name in cfg['required'] and state != 'running'
            else int(
                (state in ('dead', 'restarting') or bool(reasons.get(name)))
                and name not in cfg['ignore']
            )
        )
        reason = {
            'running': '실행 중',
            'exited': '중지',
            'dead': '오류',
            'created': '생성됨',
            'paused': '일시 정지',
            'restarting': '재시작 중',
            'removing': '삭제 중',
        }.get(state, state)
        note(
            'app:' + name,
            level,
            name,
            'Docker · ' + ((reasons.get(name) if level else None) or reason),
            'Container Manager에서 실행 상태와 최근 로그를 확인하세요.',
        )


def assess(d, now, hw, db_notes=()):
    def note(*args):
        record_change(now, *args)

    def metric(*args):
        assess_metric(now, note, *args)

    for item in db_notes:
        note(*item)

    if hw is not None:
        assess_hardware(hw, now, note, metric)
    gap = duration(now, 'feed', not d)
    note(
        'feed',
        2 if gap >= 120 else 1 if gap >= 15 else 0,
        'NAS 상태 수집',
        '상태 데이터 수신 ' + ('지연' if not d else '재개'),
        'Orbit Hub 수집 컨테이너 상태를 확인하세요.',
    )
    if not d or d.get('cpu') is None or now - timers.get('last', now) > 20:
        timers.pop('warn', None)
        timers.pop('crit', None)
    if not d:
        return
    timers['last'] = now
    metric(
        'cpu',
        'CPU 사용률',
        d.get('cpu'),
        '리소스 모니터에서 CPU 사용량이 높은 프로세스를 확인하세요.',
    )
    for k, name in [('memory', '메모리'), ('volume1', '첫 번째 볼륨'), ('storage', '두 번째 볼륨')]:
        if d.get(k):
            used, total = d[k]
            metric(
                k,
                name + ' 사용률',
                100 * used / total,
                '실행 중인 패키지의 메모리 사용량을 확인하세요.'
                if k == 'memory'
                else '저장소 관리자에서 여유 공간과 스냅샷 사용량을 확인하세요.',
            )
    assess_containers(now, d, note)


def health_snapshot(admin):
    with health_lock:

        def visible(items):
            return [v for v in items if admin or not v['key'].startswith(('app:', 'ops:'))]

        return dict(
            active=visible(health['active'].values()),
            events=visible(health['events']),
            **(dict(config=health['config'], sensors=dict(sensors)) if admin else {}),
        )
