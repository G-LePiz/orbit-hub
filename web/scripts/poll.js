// Generated from frontend/src/home/poll.ts — npm run build
async function poll() {
  try {
    const r = await fetch("/api/status", { cache: "no-store", signal: AbortSignal.timeout(9e3) });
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
  setTimeout(poll, monitoring ? 5e3 : 3e4);
}
update();
poll();
