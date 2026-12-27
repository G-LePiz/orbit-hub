// 이전 응답을 그린 뒤에 다음 조회를 예약해 느린 NAS에서 요청이 겹치지 않게 합니다.
const STATUS_TIMEOUT_MS = 9000
const MONITOR_INTERVAL_MS = 5000
const GUEST_INTERVAL_MS = 30000

async function poll() {
  try {
    const r = await fetch('/api/status', {
      cache: 'no-store',
      signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
    })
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
  setTimeout(poll, monitoring ? MONITOR_INTERVAL_MS : GUEST_INTERVAL_MS)
}
update()
poll()
