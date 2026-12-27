"""Installation paths and optional notification service shared by request and worker threads."""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTROL = Path('/control')
FRESH_LOGIN = 1800
push_service = None

# Alerts are optional: a missing or unreadable module must not take the dashboard down.
try:
    import push
except Exception as err:
    push = None
    print('push module unavailable:', type(err).__name__, flush=True)
