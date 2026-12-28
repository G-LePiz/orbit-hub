#!/usr/bin/env python3
"""Run on the publisher's PC.  python release.py keygen  |  python release.py build 1.2.0     (the text comes from CHANGELOG.md)"""

import hashlib
import json
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
KEY = Path.home() / '.orbit-hub' / 'release-key.pem'  # never inside the project or a share
# Not shipped: this tool, and the maker's product photo.
SKIP = re.compile(
    r'^(frontend/.*|AGENTS\.md|CLAUDE\.md|CONTRIBUTING\.md|pyproject\.toml|\.editorconfig|release\.py|\.git.*|web/models/DS220\+\..*)$'
)


def openssl(*args):
    exe = shutil.which('openssl') or r'C:\Program Files\Git\usr\bin\openssl.exe'
    subprocess.run([exe, *args], check=True)


def keygen():
    if KEY.exists():
        sys.exit('이미 키가 있습니다: %s (덮어쓰지 않습니다)' % KEY)
    KEY.parent.mkdir(exist_ok=True)
    openssl('genrsa', '-out', str(KEY), '3072')
    openssl('rsa', '-in', str(KEY), '-pubout', '-out', str(ROOT / 'agent' / 'update.pub'))
    print('개인 키: %s  (안전한 곳에 백업하고 누구에게도 주지 마세요)' % KEY)


def files():
    out = subprocess.check_output(
        ['git', '-c', 'safe.directory=*', '-C', str(ROOT), 'ls-files', '-z']
    )
    return [n for n in out.decode('utf-8').split('\0') if n and not SKIP.match(n)]


def changelog():
    """CHANGELOG.md as [{version, sections: {title: [items]}}], newest first."""
    entries, section = [], None
    for line in (ROOT / 'CHANGELOG.md').read_text(encoding='utf-8').splitlines():
        if re.fullmatch(r'## \d+\.\d+\.\d+', line.strip()):
            entries.append(dict(version=line.split()[1], sections={}))
            section = None
        elif entries and line.startswith('### '):
            section = entries[-1]['sections'].setdefault(line[4:].strip(), [])
        elif section is not None and line.startswith('- '):
            section.append(line[2:].strip())
    return entries


def build(version, out=None):
    if not re.fullmatch(r'\d+\.\d+\.\d+', version):
        sys.exit('버전은 1.2.3 형식입니다.')
    if not KEY.is_file() or not (ROOT / 'agent' / 'update.pub').is_file():
        sys.exit('먼저 python release.py keygen 을 실행하세요.')
    # 개발 도구와 검사 결과는 NAS에 배포하지 않습니다.
    for args in (('format', '--check', '.'), ('check', '.')):
        subprocess.run([sys.executable, '-m', 'ruff', *args], cwd=ROOT, check=True)
    # The NAS uses prebuilt scripts. Never sign a release with stale output.
    subprocess.run(
        [shutil.which('npm') or 'npm', 'run', 'check'], cwd=ROOT / 'frontend', check=True
    )
    history = [e for e in changelog()][:12]
    if not history or history[0]['version'] != version or not history[0]['sections']:
        sys.exit('CHANGELOG.md 맨 위에 "## %s" 항목을 먼저 적으세요.' % version)

    def number(v):
        return tuple(map(int, v.split('.')))

    if len(history) > 1 and number(version) <= number(history[1]['version']):
        sys.exit('새 버전은 직전 버전 %s 보다 커야 합니다.' % history[1]['version'])
    # Plain text as well, for installations that only know "notes".
    notes = '\n'.join(
        '[%s]\n%s' % (title, '\n'.join('- ' + i for i in items))
        for title, items in history[0]['sections'].items()
    )
    (ROOT / 'VERSION').write_text(version + '\n', encoding='utf-8', newline='\n')
    (ROOT / 'web' / 'VERSION').write_text(version + '\n', encoding='utf-8', newline='\n')
    out = out or ROOT.parent / 'orbit-hub-release'
    out.mkdir(exist_ok=True)
    name = 'orbit-hub-%s.zip' % version
    with zipfile.ZipFile(out / name, 'w', zipfile.ZIP_DEFLATED) as archive:
        for item in sorted(set(files()) | {'VERSION', 'agent/update.pub'}):
            data = (ROOT / item).read_bytes()
            if item.endswith(('.py', '.sh', '.yml')) and not item.startswith('web/vendor/'):
                data = data.replace(b'\r\n', b'\n')
            archive.writestr('orbit-hub/' + item, data)
    digest = hashlib.sha256((out / name).read_bytes()).hexdigest()
    manifest = out / 'latest.json'
    manifest.write_text(
        json.dumps(
            dict(version=version, file=name, sha256=digest, notes=notes, history=history),
            ensure_ascii=False,
            indent=2,
        ),
        encoding='utf-8',
        newline='\n',
    )
    openssl(
        'dgst', '-sha256', '-sign', str(KEY), '-out', str(out / 'latest.json.sig'), str(manifest)
    )
    raw = manifest.read_bytes()
    sig = (out / 'latest.json.sig').read_bytes()
    archive_path = out / name
    if len(raw) > 65536 or len(sig) > 4096 or archive_path.stat().st_size > 50 << 20:
        sys.exit('업데이트 파일 크기 제한을 초과했습니다.')
    header = b'OH26' + len(raw).to_bytes(4, 'big') + len(sig).to_bytes(4, 'big')
    archive_path.with_suffix('.orbit').write_bytes(header + raw + sig + archive_path.read_bytes())
    print('배포 ZIP, 오프라인 패키지와 서명 생성 완료', out)


if __name__ == '__main__':
    if sys.argv[1:] == ['keygen']:
        keygen()
    elif len(sys.argv) == 3 and sys.argv[1] == 'build':
        build(sys.argv[2])
    else:
        sys.exit(__doc__)
