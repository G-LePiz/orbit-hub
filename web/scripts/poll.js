// Generated from frontend/src/home/poll.ts — npm run build
const STATUS_TIMEOUT_MS = 9e3;
const MONITOR_INTERVAL_MS = 5e3;
const GUEST_INTERVAL_MS = 3e4;
async function poll() {
  try {
    const r = await fetch("/api/status", {
      cache: "no-store",
      signal: AbortSignal.timeout(STATUS_TIMEOUT_MS)
    });
    sessionCheck(r);
    const payload = await r.json();
    data = r.ok ? payload : null;
    paintDsm(payload.dsm);
    paintApp(payload.app);
    acceptHealth(payload.health);
  } catch {
    data = null;
    acceptHealth(null);
  }
  recordUsage();
  update();
  plot();
  table();
  setTimeout(poll, monitoring ? MONITOR_INTERVAL_MS : GUEST_INTERVAL_MS);
}
update();
poll();
