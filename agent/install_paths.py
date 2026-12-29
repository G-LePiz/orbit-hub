"""Resolve the NAS installation before writing account or Agent settings."""

import os
import re
import shutil
import socket
import sys
from pathlib import Path

VOLUME = re.compile(r'volume[1-9][0-9]*')
AGENT = '@orbit-agent'
OVERRIDE = 'docker-compose.override.yml'


def existing_agent(app, candidate):
    if candidate.is_symlink():
        raise ValueError('Agent 폴더에 심볼릭 링크를 사용할 수 없습니다: ' + str(candidate))
    if not candidate.exists():
        return False
    if not candidate.is_dir():
        raise ValueError('Agent 폴더를 확인하세요: ' + str(candidate))
    if hasattr(os, 'geteuid') and os.geteuid() == 0 and candidate.stat().st_uid != 0:
        raise ValueError('Agent 폴더 소유자를 확인하세요: ' + str(candidate))
    for name in (
        'control',
        'control/in',
        'control/out',
        'agent.py',
        'updater.py',
        'update.conf',
        'update.pub',
        'VERSION',
        'auto.json',
        'config.json',
    ):
        if (candidate / name).is_symlink():
            raise ValueError('Agent 설치 경로에 링크가 있습니다: ' + name)
    marker = candidate / 'app.txt'
    if marker.is_symlink():
        raise ValueError('Agent 설치 기록이 링크입니다.')
    if not marker.is_file():
        if any(candidate.iterdir()):
            raise ValueError('기존 Agent 설치 기록을 확인하세요: ' + str(candidate))
        return False
    saved = Path(marker.read_text(encoding='utf-8').rstrip('\r\n'))
    if not saved.is_absolute() or saved.resolve() != app:
        raise ValueError('다른 설치 기록이 있습니다. 기존 설치 위치를 확인하세요: ' + str(marker))
    return True


def agent_home(app, requested='', root=Path('/')):
    relative = app.relative_to(root)
    if len(relative.parts) < 2 or not VOLUME.fullmatch(relative.parts[0]):
        raise ValueError('설치 폴더는 /volume번호 아래에 있어야 합니다.')
    volume = root / relative.parts[0]
    if root == Path('/') and not os.path.ismount(str(volume)):
        raise ValueError('설치 볼륨이 마운트되지 않았습니다: ' + str(volume))
    candidates = {
        v / AGENT
        for v in root.iterdir()
        if VOLUME.fullmatch(v.name) and v.is_dir() and not v.is_symlink()
    }
    dest = volume / AGENT
    if requested:
        dest = Path(requested)
        if not dest.is_absolute() or dest.resolve() != dest or not dest.parent.is_dir():
            raise ValueError('ORBIT_DEST의 절대 경로와 상위 폴더를 확인하세요.')
        candidates.add(dest)
    matches = [path for path in candidates if existing_agent(app, path)]
    if len(matches) > 1 or (requested and matches and dest != matches[0]):
        raise ValueError('Agent 경로가 충돌합니다. 기존 설정을 확인하세요.')
    selected = matches[0] if matches else dest
    if (
        root == Path('/')
        and VOLUME.fullmatch(selected.parent.name)
        and not os.path.ismount(str(selected.parent))
    ):
        raise ValueError('기존 Agent 볼륨의 마운트를 확인하세요.')
    return selected


def check_storage(app, home):
    if app == home or app in home.parents or home in app.parents:
        raise ValueError('Agent와 설치 폴더를 분리하세요.')
    if any(c in str(app) for c in '\r\n') or str(app) != str(app).strip():
        raise ValueError('설치 경로 끝의 공백이나 줄 바꿈을 제거하세요.')
    for folder in (
        app,
        app / 'agent',
        app / 'web',
        app / 'collector',
        home if home.exists() else home.parent,
    ):
        if (
            not folder.is_dir()
            or folder.is_symlink()
            or not os.access(str(folder), os.W_OK | os.X_OK)
        ):
            raise ValueError('폴더와 쓰기 권한을 확인하세요: ' + str(folder))
        if getattr(os, 'statvfs', None) and os.statvfs(str(folder)).f_flag & getattr(
            os, 'ST_RDONLY', 1
        ):
            raise ValueError('읽기 전용 볼륨입니다: ' + str(folder))
    # 설치된 파일 크기를 기준으로 다음 업데이트 배포본과 이전 파일을 보관할 공간을 점검한다.
    size = sum(
        p.stat().st_size
        for name in ('agent', 'web', 'collector')
        for p in (app / name).rglob('*')
        if p.is_file() and not p.is_symlink()
    )
    agent_volume = home if home.exists() else home.parent
    if (
        shutil.disk_usage(str(agent_volume)).free < 2 * size
        or shutil.disk_usage(str(app)).free < size
    ):
        raise ValueError('프로그램 설치 및 업데이트 백업을 위한 여유 공간이 부족합니다.')


def control_config(app, home, install=False):
    # 기존 버전이 배포 파일을 override에 그대로 복사하지 않도록 템플릿 파일명을 구분한다.
    template = (app / 'agent' / 'control.template.yml').read_text(encoding='utf-8')
    source = home.as_posix()
    if re.search(r'[\r\n:$#]', source.replace(home.drive, '', 1)):
        raise ValueError('Agent 경로에 사용할 수 없는 문자가 있습니다.')
    if template.count('__ORBIT_AGENT__') != 2:
        raise ValueError('Agent 연결 템플릿을 확인하세요.')
    content = template.replace('__ORBIT_AGENT__', source)
    target = app / OVERRIDE
    if target.is_symlink():
        raise ValueError('Compose 설정 파일이 링크입니다.')
    if target.exists():
        if target.read_text(encoding='utf-8') != content:
            raise ValueError('기존 Compose 연결 설정이 다릅니다. 덮어쓰지 않습니다.')
    elif install:
        with target.open('x', encoding='utf-8', newline='\n') as output:
            output.write(content)


def check_port():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind(('127.0.0.1', 18761))
    except OSError as err:
        raise ValueError(
            '127.0.0.1의 18761 포트를 사용할 수 없습니다. Container Manager에서 포트 사용 현황을 확인하세요.'
        ) from err


def main():
    app = Path(__file__).resolve().parent.parent
    home = agent_home(app, os.environ.get('ORBIT_DEST', ''))
    if '--check-port' in sys.argv:
        check_port()
    check_storage(app, home)
    control_config(app, home, '--install' in sys.argv)
    print(home)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError) as error:
        sys.exit('설치 경로 점검 실패: ' + str(error))
