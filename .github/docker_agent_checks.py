"""Check the agent output format without accessing Docker or NAS data."""

import runpy
from pathlib import Path
from unittest.mock import patch


def run_checks():
    source = Path(__file__).resolve().parents[1] / 'agent' / 'agent.py'
    module = runpy.run_path(str(source))
    details = module['container_details'](
        dict(
            Config=dict(Image='example/web:1.0', Env=['not-for-export']),
            State=dict(
                Status='running',
                Health=dict(Status='unhealthy', FailingStreak=4, Log=['private-log']),
            ),
            HostConfig=dict(Memory=123),
            RestartCount=3,
        )
    )
    assert details['limit'] == 123 and details['failures'] == 4 and details['restarts'] == 3
    assert 'not-for-export' not in str(details) and 'private-log' not in str(details)

    def fake(command, *args, **kwargs):
        if command == 'ps':
            return 0, b'row demo running\n'
        assert command == 'stats' and '--no-stream' in args and '{{.BlockIO}}' in args[-1]
        return 0, b'stat demo 13.2% 12MiB / 1GiB|5.1kB / 3MB|42MB / 0B\n'

    metrics = module['metrics_text']
    with patch.dict(metrics.__globals__, docker=fake, volume_line=lambda: []):
        lines = metrics().splitlines()
        assert lines[1:] == [
            'row demo running',
            'listed',
            'stat demo 13.2% 12MiB',
            'io demo 5.1kB 3MB 42MB 0B',
        ]
    print('PASS agent metadata whitelist and Docker stats output')


if __name__ == '__main__':
    run_checks()
