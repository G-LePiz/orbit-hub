"""No live Docker, private NAS accounts or external requests are needed."""

import json
import runpy
import socket
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

sys.path[:0] = [
    str(Path('web', suffix).resolve()) for suffix in ('vendor/pgdriver.zip', 'vendor', '')
]
from orbit import runtime  # noqa: E402


def check_install(root):
    port = runpy.run_path('agent/install_paths.py')['check_port']
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 18761))
        sock.listen()
        try:
            port()
        except ValueError:
            pass
        else:
            raise AssertionError('missed port in use')
    port()
    inspect = runpy.run_path('agent/agent.py')['install_status']
    app = root / 'volume2' / 'docker' / 'hub'
    (root / 'app.txt').write_text(str(app))

    def item(service, mounts):
        return dict(
            Config=dict(Labels={'com.docker.compose.service': service}, Env=['SECRET']),
            Mounts=[dict(Destination=k, Source=str(v)) for k, v in mounts.items()],
        )

    web = item(
        'web',
        {
            '/app': app / 'web',
            '/tmp': '/data/branding',
            '/control/in': root / 'in',
            '/control/out': root / 'out',
        },
    )
    binding = dict(HostIp='127.0.0.1', HostPort='18761')
    web['NetworkSettings'] = dict(Ports={'8080/tcp': [binding]})
    database = item(
        'postgres',
        {'/orbit-pg': app / 'web/postgres', '/var/lib/postgresql/data': '/data/postgres'},
    )
    other = item('web', {'/app': '/other', '/tmp': 'PRIVATE'})
    with patch.dict(inspect.__globals__, HOME=root, CONTROL=root):
        info = inspect([web, database, other])
        assert info['mounts'] and info['port'] and info['postgres'] == '/data/postgres'
        assert 'PRIVATE' not in str(info) and 'SECRET' not in str(info)
        binding['HostIp'] = '0.0.0.0'
        info = inspect([web, database, other])
        assert not info['port']
    return info


def check_report(root, info):
    now = int(time.time())
    (root / 'in').mkdir()
    (root / 'out').mkdir()
    state = dict(at=now, installation=info, update=dict(mode='offline'))
    data = root / 'out/state.json'
    data.write_text(json.dumps(state))
    with patch.object(runtime, 'CONTROL', root), patch.object(
        socket, 'create_connection', side_effect=AssertionError('unexpected connection')
    ):
        rows = system.agent_rows(now)
        assert rows[0]['level'] == 'ok' and rows[1]['level'] == 'warn'
        assert rows[2]['action'] == '' and rows[2]['value'] == '오프라인'
        assert system.agent_rows(now + 91)[0]['level'] == 'warn'
        assert system.update_row(dict(mode='auto', error=True), {})['action'] == 'check'
        with patch.object(system, 'DATA', root), patch.object(
            system.archive, 'listing', return_value=[]
        ):
            assert system.backup_row()['action'] == 'backup'


def check_tls():
    for days, level in [(4, 'warn'), (55, 'ok')]:
        system._tls_cache.clear()
        with patch.object(system.ssl, 'create_default_context') as context, patch.object(
            socket, 'create_connection'
        ) as connect:
            conn = context.return_value.wrap_socket.return_value.__enter__.return_value
            conn.getpeercert.return_value = {
                'notAfter': time.strftime(
                    '%b %d %H:%M:%S %Y GMT', time.gmtime(time.time() + days * 86400)
                )
            }
            assert system.certificate()['level'] == level
            assert system.certificate()['level'] == level
            connect.assert_called_once_with(('local.example.org', 443), timeout=4)
    system._tls_cache.clear()
    with patch.object(
        socket, 'create_connection', side_effect=system.ssl.SSLCertVerificationError()
    ):
        assert system.certificate()['level'] == 'warn'


with tempfile.TemporaryDirectory() as temp, patch.object(runtime, 'ROOT', Path(temp)):
    root = Path(temp)
    (root / 'site.json').write_text(
        json.dumps(dict(site='https://local.example.org', dsm='https://nas.example.org'))
    )
    from orbit import system_check as system

    check_report(root, check_install(root))
    check_tls()
print('PASS system diagnostics, port collision, path isolation, backup, TLS and offline mode')
