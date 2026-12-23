#!/usr/bin/env python3
"""Run on the publisher's PC.  python release.py keygen  |  python release.py build 1.1.0 "what changed" """
import hashlib, json, re, shutil, subprocess, sys, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
KEY = Path.home() / '.orbit-hub' / 'release-key.pem'   # never inside the project or a share
# Not shipped: this tool, and the maker's product photo.
SKIP = re.compile(r'^(release\.py|\.git.*|web/models/DS220\+\..*)$')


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
    out = subprocess.check_output(['git', '-c', 'safe.directory=*', '-C', str(ROOT), 'ls-files', '-z'])
    return [n for n in out.decode('utf-8').split('\0') if n and not SKIP.match(n)]


def build(version, notes, out=None):
    if not re.fullmatch(r'\d+\.\d+\.\d+', version):
        sys.exit('버전은 1.2.3 형식입니다.')
    if not KEY.is_file() or not (ROOT / 'agent' / 'update.pub').is_file():
        sys.exit('먼저 python release.py keygen 을 실행하세요.')
    (ROOT / 'VERSION').write_text(version + '\n', encoding='utf-8', newline='\n')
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
    manifest.write_text(json.dumps(dict(version=version, file=name, sha256=digest, notes=notes),
                                   ensure_ascii=False, indent=2), encoding='utf-8', newline='\n')
    openssl('dgst', '-sha256', '-sign', str(KEY), '-out', str(out / 'latest.json.sig'), str(manifest))
    print('만든 파일: %s, latest.json, latest.json.sig  (%s)' % (name, out))


if __name__ == '__main__':
    if sys.argv[1:] == ['keygen']:
        keygen()
    elif len(sys.argv) == 4 and sys.argv[1] == 'build':
        build(sys.argv[2], sys.argv[3])
    else:
        sys.exit(__doc__)
