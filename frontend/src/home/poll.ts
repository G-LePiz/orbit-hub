// 정기 조회와 직접 새로고침이 겹치면 같은 요청을 기다립니다.
const STATUS_TIMEOUT_MS = 9000
const MONITOR_INTERVAL_MS = 5000
const GUEST_INTERVAL_MS = 30000
let statusTimer = 0
let activePoll: Promise<boolean> | null = null
let lastPollAt = 0

async function readDashboard() {
  let connected = false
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
    connected = r.ok
  } catch {
    data = null
    acceptHealth(null)
  }
  recordUsage()
  update()
  plot()
  table()
  lastPollAt = Date.now()
  connectionResult(connected)
  return connected
}
function poll(): Promise<boolean> {
  if (activePoll) return activePoll
  window.clearTimeout(statusTimer)
  activePoll = readDashboard().finally(() => {
    activePoll = null
    statusTimer = window.setTimeout(poll, monitoring ? MONITOR_INTERVAL_MS : GUEST_INTERVAL_MS)
  })
  return activePoll
}
update()
void poll()
