interface FleetEvent {
  time: number
  level: number
  reason: string
}
const fleetEventKey = (origin: string) => 'fleet.activity.1.' + origin
function fleetHistory(origin: string, now = Math.floor(Date.now() / 1000)): FleetEvent[] {
  try {
    const rows = JSON.parse(loadPref(fleetEventKey(origin)) || '[]')
    if (!Array.isArray(rows)) return []
    return rows
      .slice(0, 100)
      .filter(
        (r) =>
          Number.isSafeInteger(r?.time) &&
          r.time > now - fleetWindow &&
          r.time <= now &&
          [0, 1, 2].includes(r.level) &&
          typeof r.reason === 'string' &&
          r.reason.length < 80,
      )
  } catch {
    return []
  }
}
function fleetChange(origin: string, reason: string, level: number) {
  const time = Math.floor(Date.now() / 1000)
  const log = fleetHistory(origin, time)
  const last = log[0]
  if (last?.level === level && last.reason === reason) return last
  if (!level && !last) return null
  const event = { time, level, reason }
  try {
    savePref(fleetEventKey(origin), JSON.stringify([event, ...log].slice(0, 100)))
  } catch {
    fleetStorageError = true
  }
  return event
}
function fleetPastNotes() {
  const past: FleetAlarm[] = []
  if (!account.dbOwner) return past
  for (const item of hubs.links) {
    if (!fleetSamples.has(item.origin)) continue
    const key = 'fleet:' + item.origin
    for (const entry of fleetHistory(item.origin)) {
      const { time, level, reason } = entry
      past.push({
        id: key + '-' + time + '-' + reason,
        key,
        time,
        title: item.name,
        level,
        reason,
        advice: '통합 운영 리포트에서 장치별 기록을 확인하세요.',
      })
    }
  }
  return past.sort((a, b) => b.time - a.time).slice(0, 50)
}
function fleetReportRows(days: number) {
  const start = Math.floor(Date.now() / 1000) - days * 86400
  return [
    { name: currentHub(), origin: '' },
    ...hubs.links.filter((i) => fleetSamples.has(i.origin)),
  ].map((item) => {
    const points = fleetPoints(item.origin).filter((p) => p[0] > start)
    const events = item.origin ? fleetHistory(item.origin).filter((e) => e.time > start) : []
    const mean = (index: number) => fleetAverage(points, index)
    return {
      name: item.name,
      count: points.length,
      cpu: mean(1),
      memory: mean(2),
      volume1: mean(3),
      volume2: mean(4),
      health: mean(5),
      events,
    }
  })
}
function fleetExport(days: number, devices: ReturnType<typeof fleetReportRows>) {
  const file = new Blob(
    [JSON.stringify({ created: new Date().toISOString(), days, devices }, null, 2)],
    { type: 'application/json' },
  )
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = 'Orbit-Hub-' + days + 'd-' + Date.now() + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
function fleetReport(days = 1) {
  if (!account.dbOwner) return
  openBox('통합 운영 리포트', '')
  const rows = fleetReportRows(days)
  const period = make('div', 'hubActions', null, detail)
  for (const n of [1, 7]) {
    const button = fleetAction(period, n === 1 ? '24시간' : '7일', () => fleetReport(n))
    button.setAttribute('aria-pressed', String(days === n))
  }
  const list = make('div', 'hubList fleetReview', null, detail)
  const fmt = (v: number | null) => (v == null ? '—' : v + '%')
  for (const row of rows) {
    const box = make('div', 'fleetCard', null, list)
    const top = make('div', 'row', null, box)
    make('b', '', row.name, top)
    make('small', 'fleetTime', row.count + '회 관측', top)
    const grid = make('div', 'fleetUsage', null, box)
    for (const [label, value] of [
      ['CPU', fmt(row.cpu)],
      ['메모리', fmt(row.memory)],
      ['건강 점수', row.health == null ? '—' : row.health + '점'],
    ]) {
      make('strong', '', value, make('span', '', label, grid))
    }
    if (!row.events.length) continue
    const log = make('details', 'fleetLog', null, box)
    const restored = row.events.filter((e) => !e.level).length
    make(
      'summary',
      '',
      '이상·변경 ' + (row.events.length - restored) + '건 · 복구 ' + restored + '건',
      log,
    )
    for (const event of row.events) {
      const line = make('div', 'row', null, log)
      make('small', 'fleetTime', stamp(event), line)
      make('small', '', event.reason, line)
    }
  }
  make(
    'p',
    'hubHint',
    '이 브라우저에서 관측한 평균입니다. 원격 장치별 최근 100건의 상태 변경을 최대 7일간 표시합니다. 저장 파일에 장치 이름이 포함됩니다.',
    detail,
  )
  const actions = make('div', 'hubActions', null, detail)
  fleetAction(actions, '통합 모니터링', showFleet)
  fleetAction(actions, 'JSON 저장', () => fleetExport(days, rows))
}
