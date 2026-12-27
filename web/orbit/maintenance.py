"""Owner-only backup controls. Offline restore also works via web.py restore."""
import json
import os
import threading
import time
from contextlib import closing

from . import archive, runtime, dbwatch
from .accounts import active_profile, owner
from .auth import SID
from .storage import db

_lock = threading.Lock()
_job = dict(busy=False, error=False, last=None)


def _run(kind, name):
    try:
        if kind == 'restore':
            from . import history
            with history.history_lock, closing(db()) as c, c:
                c.execute('SET LOCAL lock_timeout = 10000')
                c.execute('LOCK TABLE '+','.join(archive.TABLES)+' IN ACCESS EXCLUSIVE MODE')
                archive.save(archive.pgrows(c), 'before')
                archive.restore(c, name)
                c.commit()
                # Compose restarts web, dropping all pre-restore sessions and cached statistics.
                os._exit(0)
        archive.snapshot(kind)
        now = int(time.time())
        if kind=='daily':
            dbwatch.persist(daily=now, failures=0)
        elif kind=='manual':
            dbwatch.persist(failures=0)
        for path in archive.listing():
            if path.name.startswith(('daily-', 'manual-', 'before-', 'upgrade-')) and now-path.stat().st_mtime>dbwatch.state['config']['days']*86400:
                path.unlink(missing_ok=True)
        _job.update(error=False, last=int(now))
    except Exception as ex:
        print('database maintenance failed:', type(ex).__name__, flush=True)
        _job.update(error=True)
        if kind!='restore':
            dbwatch.persist(failures=dbwatch.state['failures']+1)
    finally:
        _job.update(busy=False)
        _lock.release()


def start(kind, name=''):
    if not _lock.acquire(False):
        return False
    if kind=='daily':
        try:
            if not dbwatch.due(int(time.time())):
                _lock.release()
                return False
            dbwatch.persist(attempt=int(time.time()))
        except OSError:
            _lock.release()
            raise
    _job.update(busy=True, error=False)
    threading.Thread(target=_run, args=(kind,name),daemon=True).start()
    return True


def automatic():
    while True:
        try:
            if dbwatch.due(int(time.time())):
                start('daily')
        except OSError:
            _job.update(error=True)
        time.sleep(30)


class BackupRoutes:
    def database_action(self):
        with closing(db()) as c:
            profile=active_profile(self.getcookie(SID),c)
        if not profile:
            return self.reply(401)
        if profile.get('reset') or not owner(profile):
            return self.reply(403)
        if self.headers.get_content_type()!='application/json':
            return self.reply(415)
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=1024:
                return self.reply(400)
            body=json.loads(self.rfile.read(size))
            if not isinstance(body,dict):
                return self.reply(400)
            action=body.get('action')
            if action=='status':
                return self.response(**dbwatch.report())
            if action=='list':
                files=[dict(name=p.name,size=p.stat().st_size,at=int(p.stat().st_mtime)) for p in archive.listing()]
                return self.response(files=files, **_job)
            if action not in ('manual','restore','settings'):
                return self.reply(400)
            if time.time()-profile.get('at',0)>=runtime.FRESH_LOGIN:
                return self.response(403,error='다시 로그인한 후 30분 이내에 실행하세요.')
            if action=='settings':
                cfg=body.get('config')
                try:
                    dbwatch.validate(cfg)
                except ValueError:
                    return self.response(400,error='주의 기준을 위험 기준보다 낮게 설정하고 입력 범위를 확인하세요.')
                if not _lock.acquire(False):
                    return self.response(409,error='백업 작업 완료 후 다시 시도하세요.')
                try:
                    dbwatch.persist(config=cfg)
                finally:
                    _lock.release()
                return self.response(saved=True)
            name=body.get('name','')
            if action=='restore' and (not isinstance(name,str) or not archive.NAME.fullmatch(name)
                                      or archive.BACKUPS/name not in archive.listing() or body.get('confirm')!='복구'):
                return self.reply(400)
            if not start(action,name):
                return self.response(409,error='다른 백업 또는 복구가 진행 중입니다.')
            return self.response(202,accepted=True)
        except (ValueError,OSError):
            return self.reply(400)

