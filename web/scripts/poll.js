// Generated from frontend/src/home/poll.ts — npm run build
const STATUS_TIMEOUT_MS = 9e3;
const MONITOR_INTERVAL_MS = 5e3;
const GUEST_INTERVAL_MS = 3e4;
let statusTimer = 0;
let activePoll = null;
let lastPollAt = 0;
async function readDashboard() {
  let connected = false;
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
    connected = r.ok;
  } catch {
    data = null;
    acceptHealth(null);
  }
  recordUsage();
  update();
  plot();
  table();
  lastPollAt = Date.now();
  connectionResult(connected);
  return connected;
}
function poll() {
  if (activePoll) return activePoll;
  window.clearTimeout(statusTimer);
  activePoll = readDashboard().finally(() => {
    activePoll = null;
    statusTimer = window.setTimeout(poll, monitoring ? MONITOR_INTERVAL_MS : GUEST_INTERVAL_MS);
  });
  return activePoll;
}
update();
void poll();
