#!/usr/bin/env python3
"""Orbit Hub NAS agent: collects NAS status and runs the few actions the dashboard may ask for.

Runs as root inside its own container (orbit-hub-agent), which Docker keeps alive; a DSM task
running this file once a minute also works and starts that container. The web container can only drop
request files into control/in; this script decides what is allowed (config.json).
"""

import json
import os
import re
import secrets
import shutil
import sqlite3
import stat
import subprocess
import sys
import threading
import time
from contextlib import closing
from pathlib import Path

try:
    import fcntl
except ImportError:  # tests on a non-Linux machine
    fcntl = None

HOME = Path(__file__).resolve().parent
CONTROL = HOME / 'control'
NAME = re.compile(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}')
REQUEST = re.compile(r'[0-9a-f]{32}\.json')
ACTIONS = ('start', 'stop', 'restart', 'logs')
WEB_USER = 65534
SCHEDTASK = '/usr/syno/bin/synoschedtask'
WEBAPI = '/usr/syno/bin/synowebapi'
VERSION_FILE = Path('/etc.defaults/VERSION')
CHECK_EVERY, RETRY_AFTER = 6 * 3600, 3600
FIELDS = {
    'ID': 'id',
    'Name': 'name',
    'State': 'state',
    'Type': 'type',
    'Next Trigger': 'next',
    'Last Run Time': 'last',
    'Status': 'status',
}
SERVICE, IMAGE, SPEC = 'orbit-hub-agent', 'python:3.12-alpine', '1'
# A backup must not die when the agent's container stops: move it out of the container's groups first.
DETACH = (
    [
        '/bin/sh',
        '-c',
        'for f in /sys/fs/cgroup/cgroup.procs /sys/fs/cgroup/*/cgroup.procs; do '
        '[ -f "$f" ] && echo $$ 2>/dev/null >"$f"; done; exec "$@"',
        'detach',
    ]
    if os.name == 'posix'
    else []
)
DOCKER = next(
    (p for p in ('/usr/local/bin/docker', '/usr/bin/docker') if os.path.exists(p)), 'docker'
)


def docker(*args, timeout=45):
    done = subprocess.run(
        [DOCKER, *args], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout
    )
    return done.returncode, done.stdout


def config():
    return json.loads((HOME / 'config.json').read_text(encoding='utf-8'))


def allowed_names():
    try:
        allow = config()['allow']
        return {n for n in allow if isinstance(n, str)}
    except (OSError, ValueError, KeyError, TypeError):
        print('config.json is missing or invalid: nothing is allowed', flush=True)
        return set()


def container_details(item):
    # 환경 변수, 마운트 경로, 상태 검사 출력은 전달하지 않습니다.
    state = item.get('State') or {}
    health = state.get('Health') or {}
    return dict(
        instance=str(item.get('Id', ''))[:12],
        image=str(item['Config'].get('Image') or '')[:255],
        started=state.get('StartedAt'),
        restarts=item.get('RestartCount'),
        limit=(item.get('HostConfig') or {}).get('Memory'),
        check=health.get('Status'),
        failures=health.get('FailingStreak') or 0,
        exitCode=state.get('ExitCode'),
        oom=bool(state.get('OOMKilled')),
    )


def containers(items=None):
    rows, own = [], set()
    for item in inspect_all() if items is None else items:
        project = (item['Config'].get('Labels') or {}).get('com.docker.compose.project')
        # The dashboard itself is never controllable: stopping it would cut off the way back.
        if (item['Config'].get('Labels') or {}).get('orbit.agent') or any(
            str(m.get('Source', '')).startswith(str(CONTROL)) for m in item.get('Mounts') or []
        ):
            own.add(project or item['Name'])
        rows.append(
            dict(
                name=item['Name'].lstrip('/'),
                state=item['State']['Status'],
                project=project,
                raw=item['Name'],
                detail=container_details(item),
            )
        )
    allow = allowed_names()
    for row in rows:
        protected = (row['project'] or row.pop('raw')) in own
        row.pop('raw', None)
        row['allowed'] = not protected and row['name'] in allow
    return sorted(rows, key=lambda r: r['name'])


# --- compose projects ------------------------------------------------------
PROJECT_NAME = re.compile(r'[a-z0-9][a-z0-9_-]{0,63}')
# Only folders below a shared folder, never a whole share or volume.
PROJECT_DIR = re.compile(r'/volume\d+/[^/@]+/[^@]*[^/@]')
COMPOSE_FILES = ('compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml')


def inspect_all():
    code, out = docker('ps', '-aq')
    if code:
        raise OSError('docker ps failed')
    ids = out.decode().split()
    if not ids:
        return []
    code, out = docker('inspect', *ids)
    if code:
        raise OSError('docker inspect failed')
    return json.loads(out)


def label(item, key):
    return (item['Config'].get('Labels') or {}).get('com.docker.compose.' + key)


def sources(item):
    return [os.path.realpath(m['Source']) for m in item.get('Mounts') or [] if m.get('Source')]


def inside(path, folder):
    return path.startswith(folder.rstrip(os.sep) + os.sep)


def overlaps(a, b):
    return a == b or inside(a, b) or inside(b, a)


def load_registry():
    try:
        data = json.loads((HOME / 'projects.json').read_text(encoding='utf-8'))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_registry(data):
    (HOME / 'projects.json').write_text(json.dumps(data), encoding='utf-8')


def project_allow():
    """config.json "projects": names, or {"name", "dir"} for one that has never been started."""
    allow = {}
    try:
        for entry in config().get('projects', []):
            if isinstance(entry, str):
                allow[entry] = None
            elif isinstance(entry, dict) and isinstance(entry.get('name'), str):
                allow[entry['name']] = entry.get('dir')
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    return allow


def projects(items=None):
    items = inspect_all() if items is None else items
    allow, registry = project_allow(), load_registry()
    before = json.dumps(registry, sort_keys=True)
    running = {}
    for item in items:
        name = label(item, 'project')
        if not name:
            continue
        running.setdefault(name, []).append(item)
        folder = label(item, 'project.working_dir')
        if folder:
            registry[name] = dict(
                dir=folder, files=(label(item, 'project.config_files') or '').split(',')
            )
    if json.dumps(registry, sort_keys=True) != before:
        save_registry(registry)
    control = os.path.realpath(str(CONTROL))
    own = {
        n
        for n, group in running.items()
        if any(overlaps(s, control) for i in group for s in sources(i))
    }
    found = {}
    for name in set(running) | set(allow) | set(registry):
        if not PROJECT_NAME.fullmatch(name):
            continue
        saved, wanted = registry.get(name) or {}, allow.get(name)
        folder = saved.get('dir') or wanted
        if not folder:
            continue
        real = os.path.realpath(folder)
        files = [f for f in saved.get('files') or [] if f and os.path.isfile(f)]
        if not files:
            files = [
                os.path.join(real, f)
                for f in COMPOSE_FILES
                if os.path.isfile(os.path.join(real, f))
            ][:1]
            extra = os.path.join(real, 'docker-compose.override.yml')
            if files and os.path.isfile(extra):
                files.append(extra)
        group = running.get(name, [])
        if not group and not files and name not in allow:
            continue
        found[name] = dict(
            name=name,
            dir=real,
            files=files,
            items=group,
            moved=bool(wanted) and os.path.realpath(wanted) != real,
        )
    dashboard = [
        p['dir'] for n, p in found.items() if n in own or 'orbit-hub' in Path(p['dir']).parts
    ]
    dashboard.append(os.path.realpath(str(HOME)))
    for name, p in found.items():
        others = [q['dir'] for n, q in found.items() if n != name]
        p['allowed'] = (
            name in allow
            and name not in own
            and not p['moved']
            and bool(PROJECT_DIR.fullmatch(Path(p['dir']).as_posix()))
            and not any(overlaps(p['dir'], d) for d in dashboard)
            # Never a folder that is, or holds, another project's folder.
            and not any(d == p['dir'] or inside(d, p['dir']) for d in others)
        )
    return found


def project_rows(items=None):
    data = load_images()
    rows = []
    for p in sorted(projects(items).values(), key=lambda p: p['name']):
        row = dict(
            name=p['name'],
            allowed=p['allowed'],
            present=bool(p['files']),
            containers=len(p['items']),
            running=sum(i['State']['Status'] == 'running' for i in p['items']),
        )
        found = data['projects'].get(p['name'])
        if found and p['items']:
            row.update(
                images=found['state'],
                new=[n['ref'] for n in found['new']],
                signature=' '.join(n['digest'][-12:] for n in found['new']),
            )
        if p['name'] in data['backups']:
            row['backup'] = data['backups'][p['name']]['at']
        rows.append(row)
    return rows


def compose(p, *args, timeout=600):
    command = ['compose', '-p', p['name'], '--project-directory', p['dir']]
    for f in p['files']:
        command += ['-f', f]
    return docker(*command, *args, timeout=timeout)


def make_plan(name):
    items = inspect_all()
    found = projects(items)
    p = found.get(name)
    if not p or not p['allowed']:
        raise PermissionError(name)
    mine = {i['Name'] for i in p['items']}
    elsewhere = [s for i in items if i['Name'] not in mine for s in sources(i)]
    elsewhere += [q['dir'] for n, q in found.items() if n != name]
    binds = {
        m['Source'] for i in p['items'] for m in i.get('Mounts') or [] if m.get('Type') == 'bind'
    }
    images = {i['Config'].get('Image') for i in p['items']}
    if p['files']:
        code, out = compose(p, 'config', '--format', 'json', timeout=60)
        if code:
            raise ValueError('compose config failed')
        text = out.decode('utf-8', 'replace')
        model = json.loads(text[text.index('{') :])
        for service in (model.get('services') or {}).values():
            images.add(service.get('image'))
            binds |= {
                v['source']
                for v in service.get('volumes') or []
                if v.get('type') == 'bind' and v.get('source')
            }
    compose_files = [os.path.realpath(f) for f in p['files']]
    data, settings, kept = [], [], []
    for source in sorted(binds):
        real = os.path.realpath(source)
        if not os.path.exists(real):
            continue
        # A link could point anywhere, so only real entries strictly inside the project folder count.
        if (
            os.path.islink(source)
            or not inside(real, p['dir'])
            or any(overlaps(real, other) for other in elsewhere)
            or (os.path.isdir(real) and any(inside(f, real) for f in compose_files))
        ):
            kept.append(source)
        elif os.path.isdir(real):
            if not any(inside(real, d) for d in data):
                data.append(real)
        else:
            settings.append(real)
    settings += [f for f in compose_files if inside(f, p['dir'])]
    env = os.path.join(p['dir'], '.env')
    if os.path.isfile(env) and not os.path.islink(env):
        settings.append(env)
    settings = sorted(f for f in set(settings) if not any(inside(f, d) for d in data))
    code, out = docker('volume', 'ls', '-q', '--filter', 'label=com.docker.compose.project=' + name)
    if code:
        raise OSError('docker volume ls failed')
    return p, dict(
        dir=p['dir'],
        volumes=out.decode().split(),
        data=data,
        files=settings,
        kept=kept,
        images=sorted(i for i in images if i),
    )


def delete_project(name, options):
    p, plan = make_plan(name)
    failed = []
    if p['files']:
        flags = (
            ['--remove-orphans']
            + (['-v'] if options['volumes'] else [])
            + (['--rmi', 'all'] if options['images'] else [])
        )
        code, _ = compose(p, 'down', *flags)
    else:
        code = (
            docker('rm', '-f', *[i['Name'].lstrip('/') for i in p['items']])[0] if p['items'] else 0
        )
    # Nothing on disk is touched while any container of the project may still be using it.
    if code or any(label(i, 'project') == name for i in inspect_all()):
        return dict(ok=False, message=name + ' 컨테이너를 내리지 못해 파일은 지우지 않았습니다.')
    if options['volumes']:
        code, out = docker(
            'volume', 'ls', '-q', '--filter', 'label=com.docker.compose.project=' + name
        )
        for volume in out.decode().split():
            if docker('volume', 'rm', volume)[0]:
                failed.append('볼륨 ' + volume)
    if options['data']:
        for folder in plan['data']:
            try:
                if (
                    os.path.islink(folder)
                    or os.path.realpath(folder) != folder
                    or not inside(folder, p['dir'])
                ):
                    raise OSError('moved')
                shutil.rmtree(folder)
            except OSError:
                failed.append(Path(folder).name)
    if options['files']:
        for path in plan['files']:
            try:
                if os.path.realpath(path) != path or not inside(path, p['dir']):
                    raise OSError('moved')
                os.unlink(path)
            except FileNotFoundError:
                pass
            except OSError:
                failed.append(Path(path).name)
        try:
            os.rmdir(p['dir'])  # only succeeds when nothing is left
        except OSError:
            pass
        registry = load_registry()
        registry.pop(name, None)
        save_registry(registry)
    chosen = [
        text
        for key, text in (
            ('volumes', '볼륨'),
            ('data', '데이터 폴더'),
            ('images', '이미지'),
            ('files', '설정 파일'),
        )
        if options[key]
    ]
    message = name + ' 삭제 완료' + (' (' + ', '.join(chosen) + ' 포함)' if chosen else '')
    if failed:
        message = name + ' 일부를 지우지 못했습니다: ' + ', '.join(failed)
    return dict(ok=not failed, message=message)


# --- image updates ---------------------------------------------------------
# A check only asks the registry which image a tag points to; nothing is downloaded.
IMAGES_EVERY, BACKUP_KEEP = 24 * 3600, 7 * 86400
SETTLE, HEALTH_LIMIT = 30, 180
ACCEPT = ', '.join(
    (
        'application/vnd.oci.image.index.v1+json',
        'application/vnd.docker.distribution.manifest.list.v2+json',
        'application/vnd.oci.image.manifest.v1+json',
        'application/vnd.docker.distribution.manifest.v2+json',
    )
)
FIXED_TAG = re.compile(r'v?\d+\.\d+\.\d+|RELEASE\..+')
images_lock = threading.Lock()


def split_ref(ref):
    """(registry, repository, tag) of an image as written in a compose file, or None if it cannot move."""
    if not ref or '@' in ref or ref.startswith('sha256:'):
        return None
    name, tag = ref, 'latest'
    if ':' in ref.rsplit('/', 1)[-1]:
        name, tag = ref.rsplit(':', 1)
    first, _, rest = name.partition('/')
    if rest and ('.' in first or ':' in first or first == 'localhost'):
        host, repo = first, rest
    else:
        host, repo = 'docker.io', name
    if host in ('docker.io', 'index.docker.io', 'registry-1.docker.io'):
        host, repo = 'registry-1.docker.io', repo if '/' in repo else 'library/' + repo
    if (
        not re.fullmatch(r'[A-Za-z0-9.-]+(:\d+)?', host)
        or not re.fullmatch(r'[a-z0-9._/-]+', repo)
        or not re.fullmatch(r'[A-Za-z0-9._-]{1,128}', tag)
    ):
        return None
    return host, repo, tag


def remote_digest(host, repo, tag):
    import urllib.error
    import urllib.parse
    import urllib.request

    url = 'https://%s/v2/%s/manifests/%s' % (host, repo, tag)

    def head(token):
        headers = {'Accept': ACCEPT}
        if token:
            headers['Authorization'] = 'Bearer ' + token
        with urllib.request.urlopen(
            urllib.request.Request(url, headers=headers, method='HEAD'), timeout=10
        ) as reply:
            return reply.headers.get('Docker-Content-Digest')

    try:
        return head(None)
    except urllib.error.HTTPError as err:
        auth = err.headers.get('WWW-Authenticate', '')
        if err.code != 401 or not auth.startswith('Bearer '):
            raise
    fields = dict(re.findall(r'(\w+)="([^"]*)"', auth))
    if not fields.get('realm', '').startswith('https://'):
        raise ValueError('no token server')
    query = urllib.parse.urlencode(
        {'service': fields.get('service', ''), 'scope': 'repository:%s:pull' % repo}
    )
    with urllib.request.urlopen(fields['realm'] + '?' + query, timeout=10) as reply:
        answer = json.loads(reply.read(65536))
    return head(answer.get('token') or answer.get('access_token'))


def local_digests(image):
    code, out = docker('image', 'inspect', '-f', '{{json .RepoDigests}}', image)
    return (
        set() if code else {d.rsplit('@', 1)[-1] for d in json.loads(out.decode() or 'null') or []}
    )


def load_images():
    try:
        data = json.loads((HOME / 'images.json').read_text(encoding='utf-8'))
        if not isinstance(data, dict):
            raise ValueError
    except (OSError, ValueError):
        data = {}
    data.setdefault('projects', {})
    data.setdefault('backups', {})
    return data


def save_images(data):
    tmp = HOME / 'images.tmp'
    tmp.write_text(json.dumps(data), encoding='utf-8')
    tmp.replace(HOME / 'images.json')


def project_images(p):
    """One entry per image a running service of the project uses."""
    found = {}
    for item in p['items']:
        service = label(item, 'service')
        if service and item['State']['Status'] == 'running':
            entry = found.setdefault(
                item['Config'].get('Image') or '', dict(id=item['Image'], services=set())
            )
            entry['services'].add(service)
    return found


def check_images():
    with images_lock:
        answers, rows = {}, {}
        for name, p in projects().items():
            # The dashboard updates itself, signed; it is never offered here.
            if (
                any(
                    label(i, 'project') == name
                    and (i['Config'].get('Labels') or {}).get('orbit.agent')
                    for i in p['items']
                )
                or 'orbit-hub' in Path(p['dir']).parts
                or any(
                    overlaps(src, os.path.realpath(str(CONTROL)))
                    for i in p['items']
                    for src in sources(i)
                )
            ):
                continue
            new, fixed, local, failed, total = [], 0, 0, 0, 0
            for ref, entry in sorted(project_images(p).items()):
                total += 1
                parts, have = split_ref(ref), local_digests(entry['id'])
                if not parts:
                    fixed += 1
                    continue
                if not have:
                    local += 1  # built on this NAS
                    continue
                try:
                    if ref not in answers:
                        answers[ref] = remote_digest(*parts)
                    digest = answers[ref]
                    if not digest:
                        raise ValueError('no digest')
                except (OSError, ValueError, KeyError, AttributeError):
                    failed += 1
                    continue
                if digest not in have:
                    new.append(dict(ref=ref, digest=digest))
                elif FIXED_TAG.match(parts[2]):
                    fixed += 1
            if not total:
                continue
            state = (
                'available'
                if new
                else 'unknown'
                if failed
                else 'local'
                if local == total
                else 'fixed'
                if fixed + local == total
                else 'current'
            )
            rows[name] = dict(state=state, new=new)
        data = load_images()
        data.update(at=int(time.time()), projects=rows)
        save_images(data)
    return rows


def forget_backup(data, name):
    for tag in (data['backups'].pop(name, None) or {}).get('tags', {}).values():
        docker('rmi', tag)  # only the extra name; an image still in use stays


def run_images(wait=False):
    """Daily, on the side: a slow registry must not hold up the dashboard."""
    data = load_images()
    old = [n for n, b in data['backups'].items() if time.time() - b.get('at', 0) > BACKUP_KEEP]
    if old and not images_lock.locked():
        for name in old:
            forget_backup(data, name)
        save_images(data)
    if time.time() - data.get('at', 0) < IMAGES_EVERY or images_lock.locked():
        return None

    def work():
        try:
            check_images()
        except (
            OSError,
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
            subprocess.TimeoutExpired,
        ) as err:
            print('image check:', type(err).__name__, err, flush=True)
            data = load_images()
            data['at'] = int(time.time()) - IMAGES_EVERY + 3600  # try again in an hour
            save_images(data)

    thread = threading.Thread(target=work, daemon=True)
    thread.start()
    if wait:
        thread.join()
    return thread


def healthy(name, services):
    """True once every service stays up (and passes its health check) for SETTLE seconds."""
    end, since, restarts = time.time() + HEALTH_LIMIT, None, None
    while True:
        items = [
            i
            for i in inspect_all()
            if label(i, 'project') == name and label(i, 'service') in services
        ]
        good = (
            bool(items)
            and {label(i, 'service') for i in items} == set(services)
            and all(
                i['State']['Status'] == 'running'
                and (i['State'].get('Health') or {}).get('Status', 'healthy') == 'healthy'
                for i in items
            )
        )
        counts = sorted((i['Name'], i.get('RestartCount', 0)) for i in items)
        if not good or (since is not None and counts != restarts):
            since = None
        elif since is None:
            since, restarts = time.time(), counts
        if since is not None and time.time() - since >= SETTLE:
            return True
        if time.time() >= end:
            return False
        time.sleep(min(3, SETTLE or 0.01))


def sharing(name, services):
    """The services plus those that borrow their network: left alone, they would lose their connection."""
    items = [i for i in inspect_all() if label(i, 'project') == name]
    wanted = set(services)
    while True:
        lent = {
            'container:' + i['Id'] for i in items if label(i, 'service') in wanted and i.get('Id')
        }
        more = {
            label(i, 'service')
            for i in items
            if (i.get('HostConfig') or {}).get('NetworkMode') in lent
        } - wanted
        if not more - {None}:
            return sorted(wanted)
        wanted |= more - {None}


def recreate(p, services):
    return compose(
        p, 'up', '-d', '--no-deps', '--force-recreate', '--pull', 'never', *services, timeout=600
    )


def put_back(p, backup):
    """Points the image names at the kept images again and recreates the services from them."""
    for ref, image in backup['refs'].items():
        if docker('tag', image, ref)[0]:
            return False
    return not recreate(p, backup['services'])[0] and healthy(p['name'], backup['services'])


def update_project(p):
    name = p['name']
    with images_lock:
        data = load_images()
        wanted = {n['ref'] for n in (data['projects'].get(name) or {}).get('new', [])}
        used = {ref: e for ref, e in project_images(p).items() if ref in wanted}
        if not used:
            return dict(
                ok=False, message=name + ' 업데이트할 이미지가 없습니다. 다시 확인해 주세요.'
            )
        services = sorted({s for e in used.values() for s in e['services']})
        forget_backup(data, name)
        tags = {}
        for number, ref in enumerate(sorted(used)):
            tags[ref] = 'orbit-backup/%s:%d' % (name, number)
            if docker('tag', used[ref]['id'], tags[ref])[0]:
                return dict(
                    ok=False, message=name + ' 지금 이미지를 보관하지 못해 업데이트하지 않았습니다.'
                )
        # Read now: once a container is replaced, nothing shows any more who borrowed its network.
        restart = sharing(name, services)
        backup = dict(
            at=int(time.time()),
            refs={r: e['id'] for r, e in used.items()},
            tags=tags,
            services=restart,
        )
        # Recorded before anything changes, so that the way back survives a restart.
        data['backups'][name] = backup
        save_images(data)
        code, out = compose(p, 'pull', *services, timeout=900)
        if code:
            forget_backup(data, name)
            save_images(data)
            return dict(
                ok=False,
                message=name + ' 새 이미지를 받지 못했습니다. 바뀐 것은 없습니다.',
                log=out[-4000:].decode('utf-8', 'replace'),
            )
        code, out = recreate(p, restart)
        if not code and healthy(name, restart):
            data['projects'][name] = dict(state='current', new=[])
            save_images(data)
            return dict(
                ok=True, message=name + ' 업데이트 완료. 7일 동안 이전 버전으로 되돌릴 수 있습니다.'
            )
        log = out if code else b''
        for service in services:
            log += compose(p, 'logs', '--tail', '30', service, timeout=45)[1]
        restored = put_back(p, backup)
        return dict(
            ok=False,
            message=name
            + (
                ' 새 버전이 정상 실행되지 않아 이전 버전으로 되돌렸습니다.'
                if restored
                else ' 업데이트와 복구에 모두 실패했습니다. Container Manager에서 확인하세요.'
            ),
            log=log[-4000:].decode('utf-8', 'replace'),
        )


def rollback_project(p):
    name = p['name']
    with images_lock:
        data = load_images()
        backup = data['backups'].get(name)
        if not backup:
            return dict(ok=False, message=name + ' 되돌릴 이전 버전이 없습니다.')
        if not put_back(p, backup):
            return dict(
                ok=False,
                message=name
                + ' 이전 버전으로 되돌리지 못했습니다. Container Manager에서 확인하세요.',
            )
        data['backups'].pop(name)
        data['at'] = 0  # look again: the newer image is once more an update
        for tag in backup['tags'].values():
            docker('rmi', tag)
        save_images(data)
    return dict(ok=True, message=name + ' 이전 버전으로 되돌렸습니다.')


def update_status():
    import updater

    return updater.status(HOME)


def update_action(ident=None, offline=False):
    def report(step, percent, **extra):
        if ident:
            write('progress-' + ident + '.json', dict(step=step, percent=percent, **extra))

    import updater

    try:
        print(time.strftime('%F %T'), 'update requested', flush=True)
        result = updater.apply(HOME, docker, report=report, upload=ident if offline else None)
    except Exception as err:
        print('update:', type(err).__name__, flush=True)
        result = dict(
            ok=False, message='업데이트를 받거나 확인하지 못했습니다. 기존 버전은 그대로입니다.'
        )
    try:
        report('done', 100, done=True, ok=result['ok'], message=result['message'])
    except OSError:
        pass
    return result


def check_action():
    import updater

    try:
        return updater.check(HOME)
    except Exception as err:
        print('update check:', type(err).__name__, flush=True)
        return dict(
            ok=False, message='새 버전을 확인하지 못했습니다. NAS의 인터넷 연결을 확인하세요.'
        )


def schedule_action(action):
    import updater

    if action.startswith('auto-'):
        return updater.set_mode(
            HOME,
            {
                'auto-on': 'auto',
                'auto-off': 'notify',
                'auto-manual': 'manual',
                'auto-offline': 'offline',
            }[action],
        )
    return updater.schedule(HOME) if action == 'schedule' else updater.cancel(HOME)


def run_scheduled():
    try:
        import updater

        result = updater.run_due(HOME, docker)
        if result:
            print(time.strftime('%F %T'), 'scheduled update:', result['message'], flush=True)
        elif updater.plan_auto(HOME):
            print(time.strftime('%F %T'), 'new release fetched, installing tonight', flush=True)
    except Exception as err:
        print('scheduled update:', type(err).__name__, flush=True)


def project_action(request):
    name, op = request.get('project'), request.get('op')
    if (
        not isinstance(name, str)
        or not PROJECT_NAME.fullmatch(name)
        or op not in ('plan', 'up', 'delete', 'update', 'rollback')
    ):
        return dict(ok=False, message='알 수 없는 요청입니다.')
    try:
        if op == 'plan':
            return dict(ok=True, message='삭제 대상을 확인하세요.', plan=make_plan(name)[1])
        if op == 'up':
            p = projects().get(name)
            if not p or not p['allowed'] or not p['files']:
                raise PermissionError(name)
            code, out = compose(p, 'up', '-d', timeout=900)
            print(time.strftime('%F %T'), 'up', name, 'ok' if not code else 'failed', flush=True)
            return dict(
                ok=not code,
                message=name + (' 추가 완료' if not code else ' 추가 실패'),
                log=None if not code else out[-4000:].decode('utf-8', 'replace'),
            )
        if op in ('update', 'rollback'):
            p = projects().get(name)
            if not p or not p['allowed'] or not p['files']:
                raise PermissionError(name)
            if request.get('confirm') != name:
                return dict(ok=False, message='확인 값이 맞지 않아 실행하지 않았습니다.')
            result = update_project(p) if op == 'update' else rollback_project(p)
            print(time.strftime('%F %T'), op, name, 'ok' if result['ok'] else 'failed', flush=True)
            return result
        options = request.get('options')
        keys = ('volumes', 'data', 'images', 'files')
        if (
            request.get('confirm') != name
            or not isinstance(options, dict)
            or any(type(options.get(k)) is not bool for k in keys)
        ):
            return dict(ok=False, message='확인 값이 맞지 않아 삭제하지 않았습니다.')
        print(time.strftime('%F %T'), 'delete', name, [k for k in keys if options[k]], flush=True)
        return delete_project(name, options)
    except PermissionError:
        return dict(ok=False, message='NAS에서 허용하지 않은 프로젝트입니다.')


def schedtask(*args, timeout=30):
    done = subprocess.run(
        [SCHEDTASK, *args], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout
    )
    return done.returncode, done.stdout.decode('utf-8', 'replace')


def parse_tasks(text):
    """Split `synoschedtask --get` into tasks. Commands are inspected here but never leave the NAS."""
    rows = []
    for block in re.split(r'(?m)^(?=\s*User: \[)', text):
        row = {}
        for line in block.splitlines():
            found = re.fullmatch(r'\s*([A-Za-z ]+): \[(.*)\]\s*', line)
            if found and found[1] in FIELDS:
                row.setdefault(FIELDS[found[1]], found[2])
        if row.get('id', '').isdigit() and 'name' in row:
            row['id'] = int(row['id'])
            # The dashboard's own tasks run with files the web side can influence: never offer them.
            row['own'] = 'orbit-agent' in block or 'orbit-air/agent' in block
            rows.append(row)
    return rows


def tasks():
    if not os.path.exists(SCHEDTASK):
        return []
    code, out = schedtask('--get')
    if code:
        raise OSError('synoschedtask failed')
    try:
        # Name and id must both match, so a reused id never inherits an old permission.
        allow = {(t['id'], t['name']) for t in config().get('tasks', [])}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        allow = set()
    rows = parse_tasks(out)
    for row in rows:
        row['allowed'] = not row.pop('own') and (row['id'], row['name']) in allow
    return sorted(rows, key=lambda r: (not r['allowed'], r['name'], r['id']))


def run_task(number):
    row = next((r for r in tasks() if r['id'] == number), None)
    if not row or not row['allowed']:
        return dict(ok=False, message='NAS에서 허용하지 않은 작업입니다.')
    if row.get('status') == 'Running':
        return dict(ok=False, message='이미 실행 중인 작업입니다.')
    # A backup can take hours, so leave it running and report through the task list.
    child = subprocess.Popen(
        DETACH + [SCHEDTASK, '--run', 'id=%d' % number],
        start_new_session=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        code = child.wait(timeout=5)
    except subprocess.TimeoutExpired:
        code = 0
    print(time.strftime('%F %T'), 'task', number, 'started' if not code else 'failed', flush=True)
    return dict(
        ok=not code,
        message=row['name']
        + (
            ' 실행을 시작했습니다. 결과는 잠시 후 목록에서 확인하세요.'
            if not code
            else ' 실행 실패. DSM 작업 스케줄러에서 확인하세요.'
        ),
    )


def installed_version():
    fields = dict(re.findall(r'(?m)^(\w+)="([^"]*)"', VERSION_FILE.read_text(encoding='utf-8')))
    text = fields['productversion'] + '-' + fields['buildnumber']
    return text + (
        ' Update ' + fields['smallfixnumber'] if fields.get('smallfixnumber', '0') != '0' else ''
    )


def find_version(data):
    """The new version's name, wherever the reply keeps it. Its layout differs between releases."""
    if isinstance(data, dict):
        for key in ('version', 'version_string'):
            value = data.get(key)
            if isinstance(value, str) and re.fullmatch(r'[0-9A-Za-z .()_-]{3,60}', value):
                return value
        data = list(data.values())
    if isinstance(data, list):
        for item in data:
            found = find_version(item)
            if found:
                return found
    return None


def ask_dsm():
    """Ask DSM whether an update exists. This only checks; it never downloads or installs."""
    done = subprocess.run(
        [WEBAPI, '--exec', 'api=SYNO.Core.Upgrade.Server', 'method=check', 'version=1'],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=60,
    )
    text = done.stdout.decode('utf-8', 'replace')
    reply = json.loads(text[text.index('\n{') + 1 if not text.startswith('{') else 0 :])
    if reply.get('success') is not True or type(reply['data'].get('available')) is not bool:
        raise ValueError('unexpected reply')
    if reply['data']['available']:
        (HOME / 'update.json').write_text(json.dumps(reply['data']), encoding='utf-8')
    return reply['data']['available'], find_version(reply['data']) if reply['data'][
        'available'
    ] else None


def dsm_info():
    version = installed_version()
    try:
        cache = json.loads((HOME / 'dsm.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        cache = {}
    now = int(time.time())
    # Check again at once after an upgrade, so the notice does not linger.
    if cache.get('version') != version or now >= cache.get('next', 0):
        if cache.get('version') != version:
            cache = dict(version=version, available=None, latest=None, checked=None)
        try:
            cache['available'], cache['latest'] = ask_dsm()
            cache.update(checked=now, next=now + CHECK_EVERY)
        except (
            OSError,
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
            subprocess.TimeoutExpired,
        ) as err:
            print('agent: update check', type(err).__name__, flush=True)
            cache['next'] = now + RETRY_AFTER
        (HOME / 'dsm.json').write_text(json.dumps(cache), encoding='utf-8')
    return {k: cache.get(k) for k in ('version', 'available', 'latest', 'checked')}


def write_text(name, text):
    path, tmp = CONTROL / 'out' / name, CONTROL / 'out' / ('.' + name + '.tmp')
    tmp.write_text(text, encoding='utf-8')
    os.chmod(tmp, 0o640)
    if hasattr(os, 'chown'):
        os.chown(tmp, 0, WEB_USER)
    os.replace(tmp, path)


def write(name, data):
    write_text(name, json.dumps(data))


# --- monitoring ------------------------------------------------------------
# Replaces the "Orbit Air Metrics" task. Files keep the format the dashboard already reads.
TOOL_ENV = dict(
    os.environ,
    LC_ALL='C',
    PATH='/usr/bin:/bin:/usr/sbin:/sbin:/usr/syno/bin:/usr/syno/sbin:/usr/local/bin',
)
SMART_LINE = re.compile(
    r'^SMART overall|^SMART Health|^ATA Error Count|^No Errors Logged|^No self-tests|^# *1 |'
    r'^ *([59]|12|18[478]|19[04789]|200|230|23[123]) +[A-Za-z_]|STANDBY|SLEEP|^smartctl [0-9]|'
    r'^Smartctl open device|^Read SMART|^SMART Status|^Device does not support'
)
AUTOBLOCK_DB = '/etc/synoautoblock.db'
BACKUP_API = [
    '/usr/syno/bin/synowebapi',
    '--exec',
    'api=SYNO.Backup.Task',
    'version=1',
    'method=list',
    'additional=["last_bkp_time","last_bkp_result"]',
]


def tool(args, timeout):
    done = subprocess.run(
        args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout, env=TOOL_ENV
    )
    return done.returncode, done.stdout.decode('utf-8', 'replace')


def volumes():
    return sorted(
        int(n[6:])
        for n in os.listdir('/')
        if re.fullmatch(r'volume\d+', n) and os.path.ismount('/' + n)
    )


def volume_line():
    # The dashboard shows the first two volumes.
    lines = []
    for key, number in zip(('vol', 'vol2'), volumes()):
        usage = shutil.disk_usage('/volume%d' % number)
        lines.append('%s %d %d' % (key, usage.used // 1024, usage.total // 1024))
    return lines


def metrics_text():
    lines = [str(int(time.time()))]
    try:
        lines += volume_line()
    except OSError:
        pass
    try:
        code, out = docker('ps', '-a', '--format', 'row {{.Names}} {{.State}}', timeout=12)
        if not code:
            lines += out.decode().splitlines() + ['listed']
        code, out = docker(
            'stats',
            '--no-stream',
            '--format',
            'stat {{.Name}} {{.CPUPerc}} {{.MemUsage}}|{{.NetIO}}|{{.BlockIO}}',
            timeout=25,
        )
        for line in out.decode().splitlines():
            if not line.startswith('stat '):
                continue
            stat, *totals = line.split('|')
            fields = stat.split()
            if len(fields) < 4:
                continue
            lines.append(' '.join(fields[:4]))
            counts = [v.strip() for pair in totals for v in pair.split('/')]
            if len(counts) == 4:
                lines.append('io ' + fields[1] + ' ' + ' '.join(counts))
    except (OSError, subprocess.TimeoutExpired) as err:
        print('monitor: docker', type(err).__name__, flush=True)
    return '\n'.join(lines) + '\n'


def disks():
    """(bay, device) for each internal disk. DSM names them sata1.. on some models and sda.. on others."""
    names = os.listdir('/dev')
    found = sorted((int(n[4:]), '/dev/' + n) for n in names if re.fullmatch(r'sata[1-9]\d?', n))
    if not found:
        letters = sorted(
            n
            for n in names
            if re.fullmatch(r'sd[a-z]', n) and 'usb' not in os.path.realpath('/sys/block/' + n)
        )
        found = [(ord(n[2]) - ord('a') + 1, '/dev/' + n) for n in letters]
    return found


def smart_text():
    lines = [str(int(time.time()))]
    for slot, device in disks():
        lines.append('drive %d' % slot)
        try:
            # -n standby: never spin up a sleeping disk just to read it.
            _, out = tool(
                [
                    'smartctl',
                    '-d',
                    'sat',
                    '-n',
                    'standby',
                    '-H',
                    '-A',
                    '-l',
                    'selftest',
                    '-l',
                    'error',
                    device,
                ],
                12,
            )
        except (OSError, subprocess.TimeoutExpired):
            continue
        lines += [line[:160] for line in out.splitlines() if SMART_LINE.search(line)]
    return '\n'.join(lines + ['end']) + '\n'


def synoinfo(key):
    for path in ('/etc/synoinfo.conf', '/etc.defaults/synoinfo.conf'):
        try:
            match = re.search(r'(?m)^%s="([^"]*)"' % key, Path(path).read_text(errors='replace'))
        except OSError:
            continue
        if match:
            return match[1]
    return None


def device_text():
    bays = synoinfo('maxdisks')
    return json.dumps(
        dict(
            model=synoinfo('upnpmodelname') or 'Synology NAS',
            bays=int(bays) if bays and bays.isdigit() else None,
            volumes=volumes(),
        )
    )


def stamp(value):
    try:
        if str(value).isdigit():
            return int(value)
        return int(time.mktime(time.strptime(str(value).replace('-', '/'), '%Y/%m/%d %H:%M:%S')))
    except (ValueError, OverflowError):
        return 0


def ops_text():
    now = int(time.time())
    result = {'at': now}
    try:
        with closing(sqlite3.connect('file:%s?mode=ro' % AUTOBLOCK_DB, uri=True, timeout=1)) as con:
            result['blocked'] = con.execute(
                'SELECT count(*) FROM AutoBlockIP WHERE Deny=1 AND (ExpireTime=0 OR ExpireTime>?)',
                (now,),
            ).fetchone()[0]
    except sqlite3.Error:
        pass
    try:
        _, out = tool(BACKUP_API, 12)
        reply = json.JSONDecoder().raw_decode(
            out[out.index('\n{') + 1 if not out.startswith('{') else 0 :]
        )[0]
        result['tasks'] = [
            dict(
                name=str(t['name'])[:80],
                result=str(t.get('last_bkp_result', ''))[:24],
                start=stamp(t.get('last_bkp_time')),
                end=stamp(t.get('last_bkp_end_time')),
            )
            for t in reply['data']['task_list']
        ]
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.TimeoutExpired):
        pass
    return json.dumps(result)


# name, how often in seconds, how to build it
FEEDS = (
    ('metrics.txt', 45, metrics_text),
    ('smart.txt', 300, smart_text),
    ('ops.json', 300, ops_text),
    ('device.json', 600, device_text),
)


def collect():
    for name, every, build in FEEDS:
        path = CONTROL / 'out' / name
        try:
            if path.exists() and time.time() - path.stat().st_mtime < every:
                continue
            content = build()
            if name == 'metrics.txt' and DEVICE_ID:
                content = content.rstrip() + '\ndevice ' + DEVICE_ID + '\n'
            write_text(name, content)
        except Exception as err:  # one failing source must not stop the others
            print('monitor:', name, type(err).__name__, flush=True)


# 설치된 Agent는 이전 업데이터도 교체할 수 있도록 이 파일 하나로 실행합니다.
def storage_settings():
    raw = config().get('storage', {})
    if not isinstance(raw, dict):
        raise ValueError
    paths = raw.get('shares', [])
    hour = raw.get('hour', 3)
    if (
        type(hour) is not int
        or not 0 <= hour < 24
        or not isinstance(paths, list)
        or len(paths) > 32
    ):
        raise ValueError
    for path in paths:
        if not isinstance(path, str) or not re.fullmatch(
            r'/volume[1-9]\d?/[^.@#/\x00-\x1f][^/\x00-\x1f]{0,254}', path
        ):
            raise ValueError
    return sorted(set(paths)), hour, raw.get('filenames') is True


def count_storage(row, info, label, recycle, filenames):
    size = info.st_size
    row['bytes'] += size
    if recycle:
        row['trash'] += size
    elif size >= 1024**3:
        row['large'] += 1
        if filenames:
            name = label.encode('utf-8', 'replace').decode('utf-8')[-240:]
            files = row['files']
            files.append([size, name])
            files.sort(reverse=True)
            del files[5:]


def storage_mounts():
    # 같은 장치에 속한 bind mount도 별도 경로로 취급합니다.
    with open('/proc/self/mountinfo', encoding='utf-8', errors='replace') as f:
        return {re.sub(r'\\([0-7]{3})', lambda m: chr(int(m[1], 8)), line.split()[4]) for line in f}


def walk_storage(fd, row, stop, deadline, filenames, root, mounts, prefix='', depth=0):
    # 디렉터리 핸들 기준으로 열어 검사 도중 링크로 바뀌어도 따라가지 않습니다.
    device = os.fstat(fd).st_dev
    with os.scandir(fd) as entries:
        for i, item in enumerate(entries):
            if stop.is_set() or time.monotonic() >= deadline:
                raise TimeoutError
            if i and i % 512 == 0:
                stop.wait(0.02)
            name = item.name
            if name.startswith('@') or name in ('#snapshot', '#snapshots'):
                continue
            try:
                info = item.stat(follow_symlinks=False)
                if info.st_dev != device:
                    continue
                if stat.S_ISREG(info.st_mode):
                    count_storage(
                        row, info, prefix + name, prefix.startswith('#recycle/'), filenames
                    )
                elif stat.S_ISDIR(info.st_mode):
                    if root + '/' + prefix + name in mounts:
                        continue
                    if depth >= 60:
                        row['partial'] = True
                        continue
                    child = os.open(name, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY, dir_fd=fd)
                    try:
                        if os.fstat(child).st_dev == device:
                            walk_storage(
                                child,
                                row,
                                stop,
                                deadline,
                                filenames,
                                root,
                                mounts,
                                prefix + name + '/',
                                depth + 1,
                            )
                    finally:
                        os.close(child)
            except TimeoutError:
                raise
            except OSError:
                row['partial'] = True


def scan_share(path, stop, deadline, filenames):
    row = dict(bytes=0, trash=0, large=0, files=[], partial=False)
    try:
        if time.monotonic() >= deadline or stop.is_set():
            raise TimeoutError
        parent = os.path.dirname(path)
        if not os.path.ismount(parent) or os.path.islink(parent):
            raise OSError
        mounts = storage_mounts()
        fd = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
        try:
            walk_storage(fd, row, stop, deadline, filenames, path, mounts)
        finally:
            os.close(fd)
    except TimeoutError:
        row['partial'] = True
    except OSError:
        return dict(error=True)
    return row


def storage_feed(paths, hour, filenames, stop, seconds, previous, now):
    local = time.localtime(now)
    today = time.strftime('%Y-%m-%d', local)
    old = previous.get('rows', {})
    result = dict(hour=hour, filenames=filenames, rows={})
    deadline = time.monotonic() + seconds
    pending = sum(old.get(path, {}).get('date') != today for path in paths)
    for path in paths:
        past = dict(old.get(path, {}))
        if not filenames and 'files' in past:
            past.pop('files')
        if local.tm_hour != hour or past.get('date') == today:
            result['rows'][path] = past
            continue
        # 앞쪽의 큰 폴더가 뒤쪽 폴더의 분석 시간을 모두 쓰지 않도록 나눕니다.
        start = time.monotonic()
        until = start + (deadline - start) / pending
        pending -= 1
        row = scan_share(path, stop, until, filenames)
        history = [v for v in past.get('history', []) if 0 < now - v[0] <= 31 * 86400]
        if not row.get('error') and not row['partial']:
            history.append([now, row['bytes']])
        row.update(date=today, at=now, history=history[-32:])
        result['rows'][path] = row
    return result


def storage_monitor(stop, service):
    path = CONTROL / 'out' / 'storage.json'
    while not stop.is_set():
        try:
            try:
                paths, hour, filenames = storage_settings()
            except (ValueError, OSError, AttributeError):
                paths, hour, filenames = [], 3, False
            if not paths:
                if path.exists():
                    path.unlink()
            else:
                try:
                    previous = json.loads(path.read_bytes())
                    if not isinstance(previous, dict) or not isinstance(previous.get('rows'), dict):
                        previous = {}
                except (ValueError, OSError):
                    previous = {}
                if previous and (
                    set(previous['rows']) - set(paths)
                    or (not filenames and previous.get('filenames'))
                ):
                    previous['rows'] = {k: v for k, v in previous['rows'].items() if k in paths}
                    if not filenames:
                        for row in previous['rows'].values():
                            row.pop('files', None)
                        previous['filenames'] = False
                    write('storage.json', previous)
                result = storage_feed(
                    paths,
                    hour,
                    filenames,
                    stop,
                    1200 if service else 42,
                    previous,
                    int(time.time()),
                )
                if not stop.is_set() and (paths, hour, filenames) == storage_settings():
                    if result != previous:
                        write('storage.json', result)
        except Exception as err:
            print('storage:', type(err).__name__, flush=True)
        if stop.wait(60):
            break


def monitor(stop):
    while True:
        collect()
        if stop.wait(5):
            return


# root 전용 설치 경로에서 잠금을 얻은 뒤 한 번만 생성합니다.
DEVICE_ID = None


def installation_id(home):
    path = home / 'device-id'
    if not path.exists():
        value = secrets.token_hex(16)
        tmp = home / '.device-id.new'
        tmp.write_text(value, encoding='ascii')
        tmp.replace(path)
    value = path.read_text(encoding='ascii').strip()
    if not re.fullmatch('[0-9a-f]{32}', value):
        raise ValueError('invalid device-id')
    return value


def install_status(items):
    # 관리 화면에 필요한 이 설치의 경로와 포트만 추려낸다. Docker 원본은 전달하지 않는다.
    app = Path((HOME / 'app.txt').read_text(encoding='utf-8').strip())
    if not app.is_absolute():
        raise ValueError('missing application path')
    result = dict(
        app=str(app),
        agent=str(HOME),
        files=all(
            (app / name).is_file()
            for name in (
                'docker-compose.yml',
                'docker-compose.override.yml',
                'web/web.py',
                'collector/collector.py',
            )
        ),
        writable=os.access(str(app), os.W_OK) and os.access(str(HOME), os.W_OK),
    )
    for item in items:
        mounts = {m.get('Destination'): m.get('Source') for m in item.get('Mounts') or []}
        service = (item['Config'].get('Labels') or {}).get('com.docker.compose.service')
        if service == 'web' and mounts.get('/app') == str(app / 'web'):
            ports = (item.get('NetworkSettings', {}).get('Ports') or {}).get('8080/tcp') or []
            result['port'] = (
                len(ports) == 1
                and ports[0].get('HostIp') == '127.0.0.1'
                and ports[0].get('HostPort') == '18761'
            )
            result['mounts'] = all(
                mounts.get('/control/' + side) == str(CONTROL / side) for side in ('in', 'out')
            )
            result['branding'] = mounts.get('/tmp')
        if service == 'postgres' and mounts.get('/orbit-pg') == str(app / 'web/postgres'):
            result['postgres'] = mounts.get('/var/lib/postgresql/data')
    try:
        result['checked'] = int((HOME / 'release.json').stat().st_mtime)
    except OSError:
        pass
    return result


def publish_state():
    state = dict(at=int(time.time()), protocol=1, deviceId=DEVICE_ID)
    try:
        items = inspect_all()
    except (OSError, ValueError, subprocess.TimeoutExpired):
        items = []
    for key, collect in (
        ('containers', lambda: containers(items)),
        ('installation', lambda: install_status(items)),
        ('tasks', tasks),
        ('projects', project_rows),
        ('update', update_status),
    ):
        try:  # one broken tool must not hide the other list
            state[key] = collect()
        except (
            OSError,
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
            ImportError,
            subprocess.TimeoutExpired,
        ) as err:
            print('agent:', key, type(err).__name__, flush=True)
            state[key] = []
    try:
        state['dsm'] = dsm_info()
    except (OSError, ValueError, KeyError) as err:
        print('agent: dsm', type(err).__name__, flush=True)
    write('state.json', state)


def read_request(path):
    # The web container owns this folder, so trust nothing: no links, pipes or large files.
    flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
    fd = os.open(path, flags)  # requests are small
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise ValueError('not a file')
        return json.loads(os.read(fd, 1024))
    finally:
        os.close(fd)


def perform(request):
    # 구버전 웹은 대상 ID가 없습니다. ID가 지정된 요청은 해당 설치에서만 처리합니다.
    if 'deviceId' in request and (not DEVICE_ID or request['deviceId'] != DEVICE_ID):
        return dict(ok=False, message='요청한 NAS와 연결된 장치가 다릅니다.')
    action, name = request.get('action'), request.get('name')
    if action == 'task':
        number = request.get('task')
        if type(number) is not int:
            return dict(ok=False, message='알 수 없는 요청입니다.')
        if not -10 <= time.time() - float(request.get('at', 0)) <= 60:
            return dict(ok=False, message='요청 시간이 지나 실행하지 않았습니다.')
        return run_task(number)
    if action == 'check':
        return check_action()
    if action == 'images':
        if not -10 <= time.time() - float(request.get('at', 0)) <= 60:
            return dict(ok=False, message='요청 시간이 지나 실행하지 않았습니다.')
        found = check_images()
        count = sum(r['state'] == 'available' for r in found.values())
        return dict(
            ok=True,
            message='새 이미지가 있는 프로젝트 %d개' % count if count else '모두 최신입니다.',
        )
    if action in ('schedule', 'unschedule', 'auto-on', 'auto-off', 'auto-manual', 'auto-offline'):
        if not -10 <= time.time() - float(request.get('at', 0)) <= 60:
            return dict(ok=False, message='요청 시간이 지나 실행하지 않았습니다.')
        return schedule_action(action)
    if action in ('update', 'offline-install'):
        if not -10 <= time.time() - float(request.get('at', 0)) <= 60:
            return dict(ok=False, message='요청 시간이 지나 실행하지 않았습니다.')
        return update_action(request.get('id'), action == 'offline-install')
    if action == 'project':
        if not -10 <= time.time() - float(request.get('at', 0)) <= 60:
            return dict(ok=False, message='요청 시간이 지나 실행하지 않았습니다.')
        return project_action(request)
    if action not in ACTIONS or not isinstance(name, str) or not NAME.fullmatch(name):
        return dict(ok=False, message='알 수 없는 요청입니다.')
    if not -10 <= time.time() - float(request.get('at', 0)) <= 60:
        return dict(ok=False, message='요청 시간이 지나 실행하지 않았습니다.')
    row = next((r for r in containers() if r['name'] == name), None)
    if not row or not row['allowed']:
        return dict(ok=False, message='NAS에서 허용하지 않은 컨테이너입니다.')
    if action == 'logs':
        code, out = docker('logs', '--tail', '200', '--timestamps', name)
        text = out[-40000:].decode('utf-8', 'replace')
        text = re.sub(r'\x1b\[[0-9;?]*[a-zA-Z]|[\x00-\x08\x0b-\x1f\x7f]', '', text)
        return dict(
            ok=not code,
            message='최근 로그 200줄' if not code else '로그를 읽지 못했습니다.',
            log=text,
        )
    code, _ = docker(action, name)
    done = dict(start='시작', stop='중지', restart='재시작')[action]
    print(time.strftime('%F %T'), action, name, 'ok' if not code else 'failed', flush=True)
    return dict(
        ok=not code,
        message=name
        + ' '
        + done
        + (' 완료' if not code else ' 실패. Container Manager에서 확인하세요.'),
    )


def handle_requests():
    handled = False
    for index, path in enumerate(sorted((CONTROL / 'in').iterdir())):
        if not REQUEST.fullmatch(path.name):
            continue
        request = None
        try:
            if index < 20:
                request = read_request(path)
        except (OSError, ValueError):
            pass
        try:
            path.unlink()  # before running it, so a request never runs twice
        except OSError:
            continue
        if not isinstance(request, dict):
            continue
        try:
            request['id'] = path.stem  # from the file name, never from the request itself
            result = perform(request)
        except (
            OSError,
            ValueError,
            TypeError,
            KeyError,
            AttributeError,
            subprocess.TimeoutExpired,
        ):
            result = dict(ok=False, message='실행 중 오류가 발생했습니다.')
        write('result-' + path.name, result)
        handled = True
    return handled


def clean():
    for folder, pattern in (
        ('out', 'result-*.json'),
        ('out', 'progress-*.json'),
        ('out', '.*.tmp'),
        ('in', '.*.tmp'),
        ('in', '*.orbit'),
    ):
        for path in (CONTROL / folder).glob(pattern):
            try:
                if time.time() - path.lstat().st_mtime > 600:
                    path.unlink()
            except OSError:
                pass


def service_command():
    """A container that does nothing but step onto the NAS and run this very file there.
    It is described here, in a folder only root can write, not by a compose file in a share."""
    start = (
        'PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/usr/syno/bin:/usr/syno/sbin; '
        'export PATH HOME=/root PYTHONIOENCODING=utf-8; exec python3 "$0" --service'
    )
    return [
        'run',
        '-d',
        '--name',
        SERVICE,
        '--restart',
        'unless-stopped',
        '--privileged',
        '--pid=host',
        '--network',
        'none',
        '--label',
        'orbit.agent=' + SPEC,
        '--log-driver',
        'json-file',
        '--log-opt',
        'max-size=1m',
        '--log-opt',
        'max-file=2',
        IMAGE,
        'nsenter',
        '-t',
        '1',
        '-m',
        '-u',
        '-i',
        '-n',
        '--',
        '/usr/bin/env',
        '-i',
        '/bin/sh',
        '-c',
        start,
        str(HOME / 'agent.py'),
    ]


def ensure_service():
    """Creates or starts the agent container. "service": false in config.json keeps the DSM task only."""
    try:
        if config().get('service') is False:
            return False
    except (OSError, ValueError, AttributeError):
        pass
    code, out = docker(
        'inspect', '-f', '{{index .Config.Labels "orbit.agent"}} {{.State.Status}}', SERVICE
    )
    if not code:
        spec, _, status = out.decode().strip().partition(' ')
        if spec == SPEC:
            if status not in ('running', 'restarting'):
                return not docker('start', SERVICE)[0]
            return True
        docker('rm', '-f', SERVICE)
    code, out = docker(*service_command(), timeout=300)
    if code:
        print('agent container:', out[-300:].decode('utf-8', 'replace'), flush=True)
    return not code


def selftest():
    """Run by the updater on a new release: collect everything once, change nothing."""
    global HOME, CONTROL, write
    HOME = Path(os.environ.get('ORBIT_HOME') or HOME)
    CONTROL = HOME / 'control'

    def write(name, value):
        return None

    import updater

    updater.status = lambda *args, **kwargs: None
    publish_state()
    if os.path.exists(DOCKER):
        containers()
    if os.path.exists(SCHEDTASK):
        tasks()


def program_stamp():
    return [
        (HOME / n).stat().st_mtime_ns for n in ('agent.py', 'updater.py') if (HOME / n).is_file()
    ]


def main(duration=57, service=False):
    lock = open(HOME / 'agent.lock', 'w')
    if fcntl:
        try:
            # The container waits for a running DSM task to finish; a task never waits.
            fcntl.flock(lock, fcntl.LOCK_EX if service else fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return
    if not service:
        try:
            ensure_service()
        except Exception as err:  # whatever happens, this run still serves the dashboard
            print('agent container:', type(err).__name__, err, flush=True)
    global DEVICE_ID
    DEVICE_ID = installation_id(HOME)
    stamp = program_stamp()
    clean()
    cleaned = time.time()
    end, refresh = None if service else time.time() + duration, 0
    # Collected on the side, so that a slow action never leaves the dashboard without data.
    stop = threading.Event()
    collector = threading.Thread(target=monitor, args=(stop,), daemon=True)
    collector.start()
    threading.Thread(target=storage_monitor, args=(stop, service), daemon=True).start()
    while True:
        try:
            if handle_requests():
                refresh = 0
            run_scheduled()
            if service:
                run_images()
            if time.time() >= refresh:
                publish_state()
                refresh = time.time() + 6
        except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as err:
            print('agent:', type(err).__name__, err, flush=True)
            refresh = time.time() + 6
        if service:
            if program_stamp() != stamp:
                break  # updated: exit, and Docker starts the new program
            if time.time() - cleaned > 600:
                clean()
                cleaned = time.time()
        elif time.time() >= end:
            break
        time.sleep(2)
    stop.set()
    collector.join(60)


if __name__ == '__main__':
    if '--selftest' in sys.argv:
        selftest()
        sys.exit(0)
    if '--ensure' in sys.argv:
        sys.exit(0 if ensure_service() else 1)
    main(service='--service' in sys.argv)
