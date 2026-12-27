type FleetPoint = [
  number,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
]
const fleetWindow = 7 * 86400
const fleetStep = 600
const fleetLastBin = new Map<string, number>()
let fleetStorageError = false
const fleetKey = (origin: string) => 'fleet.points.1.' + origin
function fleetPoints(origin: string, now = Math.floor(Date.now() / 1000)): FleetPoint[] {
  try {
    const rows = JSON.parse(loadPref(fleetKey(origin)) || '[]')
    if (!Array.isArray(rows)) return []
    return rows
      .slice(-1009)
      .filter(
        (p) =>
          Array.isArray(p) &&
          p.length === 6 &&
          Number.isSafeInteger(p[0]) &&
          p[0] > now - fleetWindow &&
          p[0] <= now + 90 &&
          p.slice(1).every((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= 100)),
      )
  } catch {
    return []
  }
}
function recordFleet(origin: string, row: FleetResponse) {
  if (!row.at || row.error || Math.abs(Date.now() / 1000 - row.at) > 100) return
  const bin = Math.floor(row.at / fleetStep)
  if (fleetLastBin.get(origin) === bin) return
  const points = fleetPoints(origin)
  if (!points.some((p) => Math.floor(p[0] / fleetStep) === bin)) {
    const metric = (n?: number | null) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null)
    points.push([
      Math.floor(row.at),
      metric(row.cpu),
      metric(row.memory),
      metric(row.volume1),
      metric(row.volume2),
      metric(row.score),
    ])
    try {
      savePref(fleetKey(origin), JSON.stringify(points))
    } catch {
      fleetStorageError = true
      return
    }
  }
  fleetLastBin.set(origin, bin)
}
function forgetFleet(origin: string) {
  fleetLastBin.delete(origin)
  try {
    localStorage.removeItem(storageName + fleetKey(origin))
    localStorage.removeItem(storageName + fleetEventKey(origin))
  } catch {}
}
function fleetAverage(points: FleetPoint[], index: number) {
  const values = points.map((row) => row[index]).filter(Number.isFinite)
  return values.length
    ? Math.round((10 * values.reduce((a, b) => a + b, 0)) / values.length) / 10
    : null
}
function fleetPlot(host: HTMLElement, points: FleetPoint[], start: number, now: number) {
  const canvas = make('canvas', 'fleetPlot', null, host)
  canvas.setAttribute('aria-label', 'CPU와 메모리 사용률 추이, 세로축 0~100%')
  canvas.setAttribute('role', 'img')
  canvas.width = 760
  canvas.height = 218
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.lineWidth = 2
  ctx.strokeStyle = getComputedStyle(host).getPropertyValue('--line')
  for (const y of [9, 109, 209]) {
    ctx.beginPath()
    ctx.moveTo(6, y)
    ctx.lineTo(754, y)
    ctx.stroke()
  }
  for (const index of [1, 2]) {
    ctx.strokeStyle = ctx.fillStyle = index === 1 ? '#428df5' : '#0cb5a1'
    let prev = 0
    ctx.beginPath()
    for (const p of points) {
      if (p[index] == null) continue
      const x = 6 + 748 * Math.min(1, (p[0] - start) / (now - start)),
        y = 209 - p[index] * 2
      if (p[0] - prev < 2 * fleetStep) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
      ctx.fillRect(x - 3, y - 3, 6, 6)
      prev = p[0]
    }
    ctx.lineWidth = 4
    ctx.stroke()
  }
}
function fleetStats(name: string, origin: string, days = 1) {
  openBox(name + ' · 사용 통계', '')
  const now = Math.floor(Date.now() / 1000),
    start = now - days * 86400
  const points = fleetPoints(origin, now).filter((row) => row[0] > start)
  const controls = make('div', 'hubActions', null, detail)
  for (const span of [1, 7]) {
    const button = fleetAction(controls, span === 1 ? '24시간' : '7일', () =>
      fleetStats(name, origin, span),
    )
    button.setAttribute('aria-pressed', String(days === span))
  }
  const panel = make('div', 'fleetCard fleetStats', null, detail)
  if (points.length) {
    make('b', '', '평균 사용률 · ' + points.length + '회 관측', panel)
    const grid = make('div', 'fleetUsage', null, panel)
    for (const [i, label] of ['CPU', '메모리', '볼륨 1', '볼륨 2'].entries()) {
      const avg = fleetAverage(points, i + 1)
      if (i === 3 && avg === null) continue
      make('strong', '', avg === null ? '—' : avg + '%', make('span', '', label, grid))
    }
    fleetPlot(panel, points, start, now)
    make(
      'small',
      'fleetLegend',
      (days === 1 ? '24시간' : '7일') + ' 전　 ·　 CPU / 메모리　 ·　 현재',
      panel,
    )
  } else make('p', 'hubHint', '기록된 측정값이 없습니다.', panel)
  make(
    'p',
    'hubHint',
    fleetStorageError
      ? '브라우저 저장 공간을 확인하세요.'
      : '이 브라우저에서 대시보드를 보는 동안 10분 구간마다 한 번씩 기록합니다. 빈 구간은 평균에서 제외합니다.',
    detail,
  )
  fleetAction(detail, '통합 모니터링', showFleet)
}

function fleetBoard(rows: FleetResponse[]) {
  const panel = $('#fleetBoard')
  panel.hidden = rows.length < 2
  if (panel.hidden) {
    panel.replaceChildren()
    return
  }
  const devices = [
    { name: currentHub(), origin: '' },
    ...hubs.links.filter((x) => fleetSamples.has(x.origin)),
  ]
  const current = new Set(devices.map((x) => x.origin))
  const existing = new Map<string, HTMLButtonElement>()
  for (const button of panel.querySelectorAll('button')) {
    if (!current.has(button.dataset.origin)) button.remove()
    else existing.set(button.dataset.origin, button)
  }
  for (const device of devices) {
    const { name, origin } = device
    const row = origin ? fleetSamples.get(origin) : rows[0]
    recordFleet(origin, row)
    let button = existing.get(origin)
    if (!button) {
      button = make('button', 'fleetTile', null, panel)
      button.dataset.origin = origin
      make('b', '', name, button)
      make('strong', '', null, button)
      make('small', '', null, button)
    }
    const state = fleetState(row)
    button.querySelector('b').textContent = name
    button.querySelector('strong').textContent =
      row.score == null ? '—' : row.score + '점' + (row.coverage < 100 ? ' · 일부' : '')
    button.querySelector('small').textContent = state
    button.dataset.risk = row.critical ? 'critical' : row.warning || row.error ? 'warn' : 'ok'
    button.onclick = () => fleetStats(name, origin)
    button.setAttribute('aria-label', name + ' · ' + state + ' · 사용 통계')
  }
}
