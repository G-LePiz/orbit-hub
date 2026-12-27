async function poll() {
  try {
    const r = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(9000) })
    sessionCheck(r)
    const payload: NasStatus = await r.json()
    data = r.ok ? payload : null
    paintDsm(payload.dsm)
    paintApp(payload.app)
    acceptHealth(payload.health)
  } catch {
    data = null
    acceptHealth(null)
  }
  recordUsage()
  update()
  plot()
  table()
  setTimeout(poll, monitoring ? 5000 : 30000)
}
update()
poll()
