const serviceStates = {
  ok: '정상',
  paused: '감시 꺼짐',
  waiting: '점검 대기',
  stale: '수집 지연',
  retry: '재확인',
  down: '장애',
  expiry: '만료 임박',
}
const serviceErrors = {
  http: 'HTTP 오류',
  expired: '인증서 만료',
  certificate: '인증서 검증 실패',
  tls: 'TLS 연결 실패',
  dns: '도메인 조회 실패',
  timeout: '응답 시간 초과',
  connection: '연결 실패',
  address: '주소 설정 확인',
}
type ServiceRow = {
  id: string
  name: string
  url: string
  version: number
  builtin: boolean
  enabled: boolean
  state: keyof typeof serviceStates
  last: [number, number, number | null, number | null, keyof typeof serviceErrors | null] | null
  total: number
  ok: number
  average: number | null
  points: [number, number | null][]
  events: [number, keyof typeof serviceErrors | null, number | null][]
}
type ServiceReport = { at: number; rows: ServiceRow[]; limit: number; interval: number }

function serviceTime(t: number) {
  return new Date(t * 1000).toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function serviceChart(parent: HTMLElement, row: ServiceRow, at: number, days: number) {
  const chart = make('div', 'svcChart', null, parent)
  if (!row.ok) {
    chart.textContent =
      row.state === 'paused'
        ? '감시를 켜면 5분마다 점검합니다.'
        : row.total
          ? '해당 기간에 정상 응답이 없습니다.'
          : '첫 측정 결과를 기다리고 있습니다.'
    return
  }
  const peak = Math.max(1, ...row.points.map((p) => p[1] ?? 0))
  const parts: string[] = []
  let line = ''
  let prev = 0
  for (const [t, value] of row.points) {
    const x = 400 * (1 - (at - t) / (days * 86400))
    if (value === null) {
      if (line) parts.push(line + '"/>')
      line = ''
      parts.push(`<path stroke="var(--svcWarn)" d="M${x} 58v5"/>`)
      prev = 0
      continue
    }
    const y = 58 - (52 * value) / peak
    if (!prev || t - prev > 600) {
      if (line) parts.push(line + '"/>')
      parts.push(`<circle fill="currentColor" cx="${x}" cy="${y}" r="2"/>`)
      line = `<path d="M${x} ${y}`
    } else line += `L${x} ${y}`
    prev = t
  }
  if (line) parts.push(line + '"/>')
  chart.innerHTML = `<svg aria-hidden="true" viewBox="0 0 400 64" preserveAspectRatio="none" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round"><path opacity=".2" stroke-dasharray="3 5" d="M0 6H400 M0 32H400 M0 58H400"/>${parts.join('')}</svg>`
  chart.setAttribute('role', 'img')
  chart.setAttribute('aria-label', `응답 시간 추이, 최대 ${peak}ms, 실패 ${row.total - row.ok}회`)
  make('small', '', days === 1 ? '24시간 전' : '7일 전', chart)
  make('small', '', `최대 ${peak} ms · 현재`, chart)
}
