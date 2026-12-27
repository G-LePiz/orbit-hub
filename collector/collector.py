import json
import os
import re
import shutil
import time
from collections import deque
from pathlib import Path


def cpu_read():
    a = list(map(int, Path('/proc/stat').read_text().splitlines()[0].split()[1:9]))
    return sum(a), a[3] + a[4]


def net_read():
    n = {}
    for line in Path('/host-net').read_text().splitlines()[2:]:
        iface, fields = line.strip().split(':', 1)
        if re.fullmatch(r'(?:eth|enp|eno|bond|ovs_eth|ovs_bond|wlan)\d+(?:s\d+)?', iface):
            a = fields.split()
            n[iface] = (int(a[0]), int(a[8]))
    for prefix in ('ovs_bond', 'bond', 'ovs_eth', ''):
        selected = [v for k, v in n.items() if k.startswith(prefix)]
        if selected:
            return [sum(x) for x in zip(*selected)]
    return None


def system():
    m = {
        a[0].rstrip(':'): int(a[1])
        for line in Path('/proc/meminfo').read_text().splitlines()
        if len(a := line.split()) >= 2
    }
    free = m.get('MemAvailable', m['MemFree'] + m['Buffers'] + m['Cached'])
    disk = shutil.disk_usage('/app')
    return dict(
        memory=[(m['MemTotal'] - free) * 1024, m['MemTotal'] * 1024],
        storage=[disk.used, disk.total],
        uptime=int(float(Path('/proc/uptime').read_text().split()[0])),
    )


def main():
    last = net = stamp = None
    history = deque(maxlen=720)
    buckets = {}
    rows = None
    while True:
        try:
            data = system()
            now = time.monotonic()
            curr = cpu_read()
            data['cpu'] = None
            if last and curr[0] > last[0]:
                data['cpu'] = round(
                    max(0, min(100, 100 * (1 - (curr[1] - last[1]) / (curr[0] - last[0])))), 1
                )
            last = curr
            try:
                n = net_read()
            except OSError:
                n = None
            ts = int(time.time())
            if net and n and all(x >= y for x, y in zip(n, net)):
                rates = [round((x - y) / (now - stamp)) for x, y in zip(n, net)]
                history.append([ts] + rates)
                key = ts // 300 * 300
                agg = buckets.setdefault(key, [0, 0, 0])
                for i, v in enumerate(rates):
                    agg[i] += v
                agg[2] += 1
                buckets = {k: v for k, v in buckets.items() if k > ts - 604800}
            net, stamp = n, now
            data.update(
                time=ts,
                containers=rows,
                history=list(history) if n else [],
                past=[[k, round(a / c), round(b / c)] for k, (a, b, c) in buckets.items()],
            )
            Path('/data/status.tmp').write_text(json.dumps(data, separators=(',', ':')))
            os.replace('/data/status.tmp', '/data/status.json')
        except Exception as e:
            print('collection failed:', type(e).__name__, flush=True)
        time.sleep(5)


if __name__ == '__main__':
    main()
