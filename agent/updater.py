"""One-click update: installs only releases signed with the publisher's key, and rolls back on failure."""

import hashlib
import io
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener

VERSION = re.compile(r'\d{1,4}\.\d{1,4}\.\d{1,4}')
FILE_NAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.zip')
MAX_MANIFEST, MAX_ZIP, MAX_UNPACKED = 65536, 50 << 20, 200 << 20
TOP_FILES = ('VERSION', 'README.md', 'docker-compose.yml')
TOP_DIRS = ('web', 'collector', 'agent')
# The installer's own values. A release can never replace them.
KEEP = (
    'web/site.json',
    'web/oidc.json',
    'web/operators.json',
    'web/first-admin.json',
    'agent/config.json',
)


ORIGIN = 'https://github.com/G-LePiz/orbit-hub/releases/latest/download/latest.json'
MODES = ('auto', 'notify', 'manual', 'offline')


def trusted(url):
    parts = urlsplit(url)
    if parts.scheme != 'https' or parts.netloc not in (
        'github.com',
        'release-assets.githubusercontent.com',
        'objects.githubusercontent.com',
    ):
        raise ValueError('untrusted release address')
    return url


class ReleaseRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, trusted(newurl))


def fetch(url, limit):
    with build_opener(ReleaseRedirect()).open(trusted(url), timeout=60) as reply:
        trusted(reply.geturl())
        data = reply.read(limit + 1)
    if len(data) > limit:
        raise ValueError('download too large')
    return data


def short(version):
    return re.sub(r'^(\d+\.\d+)\.0$', r'\1', version)


def newer(a, b):
    return tuple(map(int, a.split('.'))) > tuple(map(int, b.split('.')))


def read(home, name):
    try:
        return (home / name).read_text(encoding='utf-8').strip()
    except OSError:
        return ''


def source(home):
    try:
        return str(json.loads(read(home, 'update.conf'))['url'])
    except (ValueError, KeyError, TypeError):
        return ''


def signed(home, data, signature):
    with tempfile.TemporaryDirectory(dir=str(home)) as tmp:
        (Path(tmp) / 'data').write_bytes(data)
        (Path(tmp) / 'sig').write_bytes(signature)
        done = subprocess.run(
            [
                'openssl',
                'dgst',
                '-sha256',
                '-verify',
                str(home / 'update.pub'),
                '-signature',
                str(Path(tmp) / 'sig'),
                str(Path(tmp) / 'data'),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=30,
        )
    return done.returncode == 0


def clean_history(value):
    """Keeps only the expected shape; the text is shown on the dashboard."""
    out = []
    for entry in value if isinstance(value, list) else []:
        if not isinstance(entry, dict) or not VERSION.fullmatch(str(entry.get('version'))):
            continue
        sections = entry.get('sections') if isinstance(entry.get('sections'), dict) else {}
        out.append(
            dict(
                version=entry['version'],
                sections={
                    str(title)[:30]: [str(i)[:200] for i in items[:30]]
                    for title, items in list(sections.items())[:6]
                    if isinstance(items, list)
                },
            )
        )
    return out[:12]


def latest(home):
    """The signed description of the newest release."""
    if mode(home) == 'offline':
        raise ValueError('offline')
    url = source(home)
    if url and url != ORIGIN:
        raise ValueError('unexpected release source')
    if not url or not (home / 'update.pub').is_file():
        return None
    raw = fetch(url, MAX_MANIFEST)
    return verified(home, raw, fetch(url + '.sig', 4096))


def verified(home, raw, signature):
    if not signed(home, raw, signature):
        raise ValueError('bad signature')
    info = json.loads(raw.decode('utf-8'))
    if not (
        VERSION.fullmatch(str(info.get('version')))
        and FILE_NAME.fullmatch(str(info.get('file')))
        and re.fullmatch(r'[0-9a-f]{64}', str(info.get('sha256')))
    ):
        raise ValueError('bad release description')
    return dict(
        version=info['version'],
        file=info['file'],
        sha256=info['sha256'],
        notes=str(info.get('notes', ''))[:2000],
        history=clean_history(info.get('history')),
        url=urljoin(ORIGIN, info['file']),
    )


def cache(home, found):
    seen = dict(version=found['version'], notes=found['notes'], history=found.get('history', []))
    (home / 'release.json').write_text(json.dumps(seen), encoding='utf-8')
    return seen


def status(home, cached=True):
    current = read(home, 'VERSION')
    if not current:
        return None
    policy = mode(home)
    store = home / 'release.json'
    seen = {}
    if policy != 'offline':
        try:
            seen = json.loads(read(home, 'release.json'))
            if not isinstance(seen, dict):
                seen = {}
        except ValueError:
            pass
        if policy in ('auto', 'notify') and (
            not cached or not store.exists() or time.time() - store.stat().st_mtime >= 600
        ):
            try:
                seen = cache(home, latest(home))
            except Exception as err:
                print('update check:', type(err).__name__, flush=True)
                seen = dict(error=True)
                store.write_text(json.dumps(seen), encoding='utf-8')
    version = seen.get('version', '')
    return dict(
        current=current,
        latest=version,
        notes=seen.get('notes', ''),
        history=seen.get('history', []),
        scheduled=(planned(home) or {}).get('at'),
        auto=policy == 'auto',
        mode=policy,
        error=bool(seen.get('error') or (policy == 'auto' and (home / 'stage.error').exists())),
        held=bool(version) and version == read(home, 'held.txt'),
        last=outcome(home),
        available=bool(version) and newer(version, current),
    )


def check(home):
    if mode(home) == 'offline':
        return dict(ok=False, message='오프라인에서는 파일로 설치하세요.')
    current = read(home, 'VERSION')
    if not current or not source(home) or not (home / 'update.pub').is_file():
        return dict(ok=False, message='업데이트 설정이 없습니다. 설치 작업을 다시 실행하세요.')
    found = latest(home)
    cache(home, found)
    if newer(found['version'], current):
        return dict(ok=True, message='새 버전 ' + short(found['version']) + '이 있습니다.')
    return dict(ok=True, message='최신 버전입니다 (' + current + ').')


def planned(home):
    try:
        plan = json.loads((home / 'schedule.json').read_text(encoding='utf-8'))
        return dict(at=int(plan['at']), version=str(plan['version']), auto=plan.get('auto') is True)
    except (OSError, ValueError, KeyError, TypeError):
        return None


def next_night(now):
    """The next 03:00 in the NAS's own time."""
    t = time.localtime(now)
    at = time.mktime((t.tm_year, t.tm_mon, t.tm_mday, 3, 0, 0, 0, 0, -1))
    return int(at if at > now else at + 86400)


def mode(home):
    # 이전 설치는 별도 설정 파일이 없으면 자동 설치가 기본이었다.
    try:
        config = json.loads((home / 'auto.json').read_text(encoding='utf-8'))
        if isinstance(config, dict):
            if 'mode' in config:
                return config['mode'] if config['mode'] in MODES else 'manual'
            if config.get('on') is False:
                return 'notify'
            if config.get('on') is True:
                return 'auto'
    except FileNotFoundError:
        return 'auto'
    except (OSError, ValueError):
        pass
    return 'manual'


def auto_on(home):
    return mode(home) == 'auto'


def outcome(home):
    try:
        last = json.loads((home / 'last.json').read_text(encoding='utf-8'))
        return dict(version=str(last['version']), ok=last['ok'] is True, at=int(last['at']))
    except (OSError, ValueError, KeyError, TypeError):
        return None


def remove(home, name):
    try:
        (home / name).unlink()
    except FileNotFoundError:
        pass


def set_mode(home, policy):
    if policy not in MODES:
        raise ValueError('unknown mode')
    tmp = home / 'auto.new'
    tmp.write_text(json.dumps(dict(mode=policy, on=policy == 'auto')), encoding='utf-8')
    os.replace(str(tmp), str(home / 'auto.json'))
    for filename in ('stage.try', 'stage.error', 'release.json'):
        remove(home, filename)
    if policy != 'auto':
        if policy in ('manual', 'offline') or (planned(home) or {}).get('auto'):
            unschedule(home)
        remove(home, 'staged.zip')
    print('update mode:', policy, flush=True)
    return dict(ok=True, message='업데이트 방식을 저장했습니다.')


def cancel(home):
    """The owner's "not this one": automatic updates leave that version alone."""
    plan = planned(home)
    if plan:
        (home / 'held.txt').write_text(plan['version'], encoding='utf-8')
    return unschedule(home)


def download(home, release):
    """The release archive: the copy fetched ahead of time if it is still the signed one."""
    try:
        data = (home / 'staged.zip').read_bytes()
        if hashlib.sha256(data).hexdigest() == release['sha256']:
            return data
    except OSError:
        pass
    return fetch(release['url'], MAX_ZIP)


def plan_auto(home, now=None):
    """Fetches a new release as soon as it appears and books it for the night."""
    if not auto_on(home):
        return None
    seen = status(home)
    if not seen or not seen['available'] or seen['held']:
        return None
    plan = planned(home)
    if plan and (not plan['auto'] or plan['version'] == seen['latest']):
        return None
    now = now or time.time()
    tried = home / 'stage.try'
    try:
        if read(home, 'stage.try') == seen['latest'] and now - tried.stat().st_mtime < 600:
            return None  # a failed download is retried every ten minutes, not every loop
    except OSError:
        pass
    tried.write_text(seen['latest'], encoding='utf-8')
    (home / 'stage.error').touch()
    release = latest(home)
    if not release or not newer(release['version'], seen['current']):
        return None
    data = download(home, release)
    if hashlib.sha256(data).hexdigest() != release['sha256']:
        raise ValueError('download does not match the signed description')
    remove(home, 'stage.error')
    (home / 'staged.new').write_bytes(data)
    os.replace(str(home / 'staged.new'), str(home / 'staged.zip'))
    plan = dict(at=next_night(now), version=release['version'], auto=True)
    (home / 'schedule.json').write_text(json.dumps(plan), encoding='utf-8')
    return plan


def selftest(home, fresh):
    """Runs the new agent against this NAS before anything is replaced."""
    try:
        done = subprocess.run(
            [sys.executable, str(fresh / 'agent' / 'agent.py'), '--selftest'],
            timeout=180,
            env=dict(os.environ, ORBIT_HOME=str(home), PYTHONDONTWRITEBYTECODE='1'),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
    except (OSError, subprocess.TimeoutExpired) as err:
        print('selftest:', type(err).__name__, flush=True)
        return False
    if done.returncode:
        print('selftest:', done.stdout[-600:].decode('utf-8', 'replace'), flush=True)
    return not done.returncode


def schedule(home, now=None):
    if mode(home) in ('manual', 'offline'):
        return dict(ok=False, message='현재 방식에서는 예약할 수 없습니다.')
    seen = status(home)
    if not seen or not seen['available']:
        return dict(ok=False, message='설치할 새 버전이 없습니다.')
    remove(home, 'held.txt')
    plan = dict(at=next_night(now or time.time()), version=seen['latest'])
    (home / 'schedule.json').write_text(json.dumps(plan), encoding='utf-8')
    return dict(ok=True, message='새벽 3시에 설치하도록 예약했습니다.')


def unschedule(home):
    try:
        (home / 'schedule.json').unlink()
    except FileNotFoundError:
        pass
    return dict(ok=True, message='예약을 취소했습니다.')


def run_due(home, docker, now=None):
    """Installs a scheduled update once its time has come. Runs at most once per booking."""
    plan = planned(home)
    now = now or time.time()
    if not plan or now < plan['at']:
        return None
    if mode(home) in ('manual', 'offline'):
        unschedule(home)
        return None
    if plan['auto']:
        if not auto_on(home):
            unschedule(home)
            return None
        if now - plan['at'] > 3600:  # the NAS was off at night: not in the middle of the day
            (home / 'schedule.json').write_text(
                json.dumps(dict(plan, at=next_night(now))), encoding='utf-8'
            )
            return None
    unschedule(home)
    # Automatic updates take whatever is newest; a manual booking only what the owner saw.
    return apply(home, docker, expected=None if plan['auto'] else plan['version'])


def unpack(data, folder):
    """Extracts a release, refusing anything that could write outside the expected places."""
    names = []
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if sum(i.file_size for i in archive.infolist()) > MAX_UNPACKED:
            raise ValueError('release too large')
        for item in archive.infolist():
            if item.is_dir():
                continue
            parts = item.filename.split('/')
            if (
                parts[0] != 'orbit-hub'
                or len(parts) < 2
                or '\\' in item.filename
                or any(p in ('', '.', '..') for p in parts)
            ):
                raise ValueError('unexpected path ' + item.filename)
            parts = parts[1:]
            if stat.S_ISLNK(item.external_attr >> 16):
                raise ValueError('link in release')
            if not (parts[0] in TOP_DIRS if len(parts) > 1 else parts[0] in TOP_FILES):
                continue
            name = '/'.join(parts)
            if name in KEEP:
                continue
            target = folder.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(archive.read(item))
            names.append(name)
    for needed in (
        'VERSION',
        'web/web.py',
        'agent/agent.py',
        'agent/updater.py',
        'docker-compose.yml',
    ):
        if needed not in names:
            raise ValueError('incomplete release')
    return names


def safe_target(app, name):
    """A link inside the shared folder must not send root's writes somewhere else."""
    target = app.joinpath(*name.split('/'))
    path = app
    for part in name.split('/'):
        path = path / part
        if os.path.islink(str(path)):
            raise ValueError('link in installation: ' + name)
    return target


def put(source_file, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(str(source_file), str(target))
    os.chmod(str(target), 0o644)


def web_project(docker, app):
    code, out = docker('ps', '-aq', '--filter', 'label=com.docker.compose.service=web')
    for ident in out.decode().split():
        code, info = docker('inspect', ident)
        item = json.loads(info)[0]
        if any(m.get('Source') == str(app / 'web') for m in item.get('Mounts') or []):
            return item['Config']['Labels']['com.docker.compose.project']
    raise ValueError('dashboard container not found')


def restart(docker, app, project, wait, started=None):
    command = [
        'compose',
        '-p',
        project,
        '--project-directory',
        str(app),
        '-f',
        str(app / 'docker-compose.yml'),
    ]
    if (app / 'docker-compose.override.yml').is_file():
        command += ['-f', str(app / 'docker-compose.override.yml')]
    pull = ['--pull', 'never'] if mode(Path(__file__).parent) == 'offline' else []
    if docker(*command, 'up', '-d', *pull, '--force-recreate', 'web', 'collector', timeout=900)[0]:
        return False
    if started:
        started()
    time.sleep(wait)
    for service in ('web', 'collector'):
        ident = docker(*command, 'ps', '-q', service)[1].decode().strip()
        if not ident:
            return False
        item = json.loads(docker('inspect', ident)[1])[0]
        if not item['State']['Running'] or item.get('RestartCount', 0):
            return False
    return True


def restore_files(targets, backup, added, override, old_override):
    for name, target in targets.items():
        saved = backup.joinpath(*name.split('/'))
        if saved.is_file():
            put(saved, target)
    for target in added:
        if target.is_file():
            target.unlink()
    if old_override is not None:
        override.write_bytes(old_override)


def offline_release(home, ident):
    if not re.fullmatch('[a-f0-9]{32}', ident):
        raise ValueError('bad id')
    path = home / 'control' / 'in' / (ident + '.orbit')
    try:
        fd = os.open(str(path), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, 'rb') as stream:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise ValueError('bad upload')
            if stream.read(4) != b'OH26':
                raise ValueError('bad package')
            size = int.from_bytes(stream.read(4), 'big')
            sigsize = int.from_bytes(stream.read(4), 'big')
            if not 0 < size <= MAX_MANIFEST or not 0 < sigsize <= 4096:
                raise ValueError('bad size')
            release = verified(home, stream.read(size), stream.read(sigsize))
            data = stream.read(MAX_ZIP + 1)
            if len(data) > MAX_ZIP:
                raise ValueError('bad zip')
            return release, data
    finally:
        remove(path.parent, path.name)


def apply(home, docker, wait=20, expected=None, report=None, upload=None):
    def step(name, percent):
        if report:
            try:
                report(name, percent)
            except OSError:
                pass  # Progress is only for show; never fail an update over it.

    app = Path(read(home, 'app.txt'))
    current = read(home, 'VERSION')
    if not current or not (app / 'web').is_dir():
        return dict(ok=False, message='설치 정보를 찾지 못했습니다. 설치 작업을 다시 실행하세요.')
    if (mode(home) == 'offline') != bool(upload):
        return dict(ok=False, message='업데이트 방식을 확인하세요.')
    release, data = offline_release(home, upload) if upload else (latest(home), None)
    if not release or not newer(release['version'], current):
        return dict(ok=False, message='설치할 새 버전이 없습니다.')
    if expected and release['version'] != expected:
        # Only what the owner saw when booking; a newer one waits for a new decision.
        return dict(ok=False, message='더 새로운 버전이 나와 예약 설치를 건너뛰었습니다.')
    step('download', 10)
    if data is None:
        data = download(home, release)
    step('verify', 40)
    if hashlib.sha256(data).hexdigest() != release['sha256']:
        return dict(ok=False, message='받은 파일이 서명된 내용과 달라 설치하지 않았습니다.')
    return install(home, docker, wait, app, release, data, step)


def install(home, docker, wait, app, release, data, step):
    project = web_project(docker, app)

    def failed(message):
        (home / 'held.txt').write_text(release['version'], encoding='utf-8')
        (home / 'last.json').write_text(
            json.dumps(dict(version=release['version'], ok=False, at=int(time.time()))),
            encoding='utf-8',
        )
        return dict(ok=False, message=message)

    with tempfile.TemporaryDirectory(dir=str(home)) as tmp:
        fresh = Path(tmp)
        names = unpack(data, fresh)
        if (fresh / 'VERSION').read_text().strip() != release['version']:
            return dict(ok=False, message='버전 정보가 맞지 않아 설치하지 않았습니다.')
        targets = {name: safe_target(app, name) for name in names}
        if not selftest(home, fresh):
            return failed(
                '새 버전의 NAS Agent가 이 NAS에서 정상 동작하지 않아 설치하지 않았습니다.'
            )
        step('backup', 50)
        backup = home / 'backup'
        shutil.rmtree(str(backup), ignore_errors=True)
        backup.mkdir()
        added = []
        for name, target in targets.items():
            if target.is_file():
                put(target, backup.joinpath(*name.split('/')))
            else:
                added.append(target)
        override = app / 'docker-compose.override.yml'
        old_override = override.read_bytes() if override.is_file() else None
        step('copy', 62)
        try:
            for name, target in targets.items():
                put(fresh.joinpath(*name.split('/')), target)
            if old_override is not None and (fresh / 'agent/compose.control.yml').is_file():
                put(
                    fresh / 'agent/compose.control.yml',
                    safe_target(app, 'docker-compose.override.yml'),
                )
            step('restart', 75)
            ok = restart(docker, app, project, wait, lambda: step('confirm', 88))
        except Exception as err:
            print('update:', type(err).__name__, err, flush=True)
            ok = False
        if not ok:
            step('rollback', 90)
            try:
                restore_files(targets, backup, added, override, old_override)
                restored = restart(docker, app, project, wait)
            except Exception as err:
                print('rollback:', type(err).__name__, flush=True)
                restored = False
            if restored:
                return failed('업데이트에 실패해 이전 버전으로 되돌렸습니다.')
            return failed(
                '이전 버전 복구를 확인하지 못했습니다. NAS에서 대시보드 상태와 백업을 확인하세요.'
            )
        # The agent replaces its own copy last, once the new dashboard is known to run.
        for name in ('agent.py', 'updater.py'):
            staged = home / (name + '.new')
            shutil.copyfile(str(fresh / 'agent' / name), str(staged))
            os.chmod(str(staged), 0o700)
            os.replace(str(staged), str(home / name))
    (home / 'VERSION').write_text(release['version'] + '\n', encoding='utf-8')
    remove(home, 'release.json')
    for name in ('held.txt', 'staged.zip', 'stage.try', 'stage.error'):
        remove(home, name)
    (home / 'last.json').write_text(
        json.dumps(dict(version=release['version'], ok=True, at=int(time.time()))), encoding='utf-8'
    )
    unschedule(home)
    return dict(ok=True, message=short(release['version']) + ' 버전으로 업데이트했습니다.')
