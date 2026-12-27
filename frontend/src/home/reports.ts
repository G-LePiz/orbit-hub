interface OperationsReport {
  usage: UsageHistory & { coverage: Record<string, [number, number, number]> }
  services: {
    name: string
    ok: number
    total: number
    first: number | null
    last: number | null
    outages: number
    recovered: number
    recovery: number | null
  }[]
  backups: {
    since: number
    last: number
    total: number
    success: number
    failed: number
    stopped: number
    limited: boolean
  } | null
  security: {
    success: number
    failed: number
    denied: number
    limited: boolean
    first: number | null
  }
}

const reportView = $('#reportView'),
  reportBody = $('#rpBody'),
  reportPrint = $('#rpPrint') as HTMLButtonElement
let reportDays = 7,
  reportRequest = 0

function reportDate(t: number) {
  return new Date(t * 1000).toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
function reportRate(ok: number, total: number) {
  if (!total) return '—'
  return ok === total ? '100%' : Math.min(99.99, (100 * ok) / total).toFixed(2) + '%'
}
function reportCard(parent: HTMLElement, title: string) {
  const box = make('article', 'rpCard', null, parent)
  make('h3', '', title, box)
  return box
}
function reportPair(parent: HTMLElement, label: string, value: string) {
  const row = make('div', 'rpPair', null, parent)
  make('span', '', label, row)
  make('b', '', value, row)
}
function reportCoverage(r: OperationsReport['usage'], key: string) {
  const span = r.coverage[key]
  return span
    ? reportDate(span[0]) +
        ' – ' +
        reportDate(span[1]) +
        ' · ' +
        span[2].toLocaleString() +
        '개 구간'
    : '측정 기록 없음'
}
function resourceReport(
  grid: HTMLElement,
  r: OperationsReport['usage'],
  key: string,
  title: string,
) {
  const box = reportCard(grid, title)
  const stats = r.totals[key]
  if (stats) {
    const value = make('div', 'rpValue', null, box)
    make('strong', '', stats[0].toFixed(1) + '%', value)
    make('span', '', '평균 · 최고 ' + stats[1].toFixed(1) + '%', value)
    const chart = make('div', 'rpPlot', null, box)
    chart.setAttribute('aria-label', title + ' 평균 사용률 추이')
    chart.setAttribute('role', 'img')
    const bars: string[] = []
    const step = (100 * r.step) / (r.end - r.start)
    for (const [t, values] of r.points) {
      if (!values[key]) continue
      const height = Math.min(100, values[key][0])
      bars.push(
        `<rect x="${(100 * (t - r.start)) / (r.end - r.start)}" y="${100 - height}" width="${step * 0.8}" height="${height}"/>`,
      )
    }
    chart.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${bars.join('')}</svg>`
  }
  make('small', '', reportCoverage(r, key), box)
}
function volumeReport(
  grid: HTMLElement,
  r: OperationsReport['usage'],
  key: string,
  title: string,
  pair?: UsagePair,
) {
  const box = reportCard(grid, title)
  const stats = r.totals[key + 'Bytes']
  if (stats) {
    reportPair(box, '마지막 사용량', size(stats[4]))
    reportPair(box, '기간 내 증감', stats[5] > 1 ? signedSpace(stats[4] - stats[3]) : '측정 부족')
    const plan = pair?.[1] ? estimateSpace(r, key, pair) : null
    reportPair(
      box,
      '소진 예상',
      plan?.eta != null
        ? '약 ' + Math.ceil(plan.eta) + '일 후'
        : plan?.reason || '현재 용량 미수신',
    )
  }
  make('small', '', reportCoverage(r, key + 'Bytes'), box)
}
function servicesReport(rows: OperationsReport['services']) {
  const box = reportCard(reportBody, '서비스 안정성')
  if (!rows.length) {
    make('small', '', '이 기간에 측정된 서비스가 없습니다. 서비스 메뉴에서 감시를 켜세요.', box)
    return
  }
  for (const row of rows) {
    const line = make('div', 'rpService', null, box)
    const label = make('div', '', null, line)
    make('b', '', row.name, label)
    make(
      'small',
      '',
      row.first && row.last ? reportDate(row.first) + ' – ' + reportDate(row.last) : '측정 대기',
      label,
    )
    reportPair(line, '가동률', reportRate(row.ok, row.total))
    reportPair(line, '성공 / 측정', row.ok + ' / ' + row.total)
    reportPair(line, '장애', row.total ? row.outages + '건' : '—')
    reportPair(
      line,
      '평균 복구',
      row.recovery === null ? '—' : Math.ceil(row.recovery / 60) + '분 · ' + row.recovered + '건',
    )
  }
  make(
    'small',
    '',
    '가동률은 실제 측정 중 성공 비율입니다. 복구 시간은 기간 내 장애 판정부터 정상 응답까지 수집이 이어진 건만 계산합니다.',
    box,
  )
}
function protectionReport(grid: HTMLElement, r: OperationsReport) {
  const b = r.backups,
    s = r.security
  const backups = reportCard(grid, '백업 결과')
  if (b) {
    reportPair(backups, '성공률', reportRate(b.success, b.total))
    reportPair(backups, '성공 / 전체', b.success + ' / ' + b.total + '회')
    reportPair(backups, '실패 · 중단', b.failed + '회 · ' + b.stopped + '회')
    make(
      'small',
      '',
      (b.limited ? '최근 3,000건 · ' : '') +
        '집계 시작 ' +
        reportDate(b.since) +
        ' · 최근 기록 ' +
        reportDate(b.last),
      backups,
    )
  }
  make(
    'small',
    '',
    b ? 'NAS에서 확인한 작업 결과만 포함합니다.' : '백업 작업 수집 대기 중입니다.',
    backups,
  )
  const security = reportCard(grid, '로그인 보안')
  reportPair(security, '성공', s.success + '건')
  reportPair(security, '인증 실패', s.failed + '건')
  reportPair(security, '접근 거부', s.denied + '건')
  make(
    'small',
    '',
    'Orbit Hub 계정과 DSM SSO 로그인 기준입니다. DSM 직접 로그인은 제외합니다.',
    security,
  )
  if (s.limited && s.first)
    make('small', '', '최근 500건으로 제한 · ' + reportDate(s.first) + '부터', security)
}
function drawReport(r: OperationsReport) {
  const u = r.usage
  $('#rpDates').textContent =
    '{{model}} · 최근 ' +
    reportDays +
    '일 · ' +
    new Date(u.start * 1000).getFullYear() +
    '. ' +
    reportDate(u.start) +
    ' – ' +
    new Date(u.end * 1000).getFullYear() +
    '. ' +
    reportDate(u.end)
  if (account.dbOwner && fleetSamples.size)
    fleetAction(reportBody, '통합 운영 리포트', () => fleetReport())
  const grid = make('div', 'rpGrid', null, reportBody)
  resourceReport(grid, u, 'cpu', 'CPU')
  resourceReport(grid, u, 'memory', '메모리')
  volumeReport(grid, u, 'vol1', '볼륨 {{vol1}}', data?.volume1)
  if (Number('{{volcount}}') >= 2) volumeReport(grid, u, 'vol2', '볼륨 {{vol2}}', data?.storage)
  servicesReport(r.services)
  protectionReport(make('div', 'rpGrid', null, reportBody), r)
  make(
    'small',
    'rpFoot',
    '시스템과 저장 공간은 기록이 있는 5분 구간만 집계합니다. 저장 공간 소진 시점은 최소 7일의 사용 추세에 따른 추정치입니다.',
    reportBody,
  )
}
async function loadReport() {
  const id = ++reportRequest
  const note = $('#rpNote')
  reportPrint.disabled = true
  note.textContent = '운영 기록을 집계하고 있습니다.'
  $('#rpDates').textContent = ''
  reportBody.replaceChildren()
  try {
    const res = await fetch('/api/report?days=' + reportDays, {
      cache: 'no-store',
      signal: AbortSignal.timeout(25000),
    })
    sessionCheck(res)
    if (!res.ok) throw Error()
    const result: OperationsReport = await res.json()
    if (id !== reportRequest || historyPanel.hidden || reportView.hidden) return
    drawReport(result)
    note.textContent = ''
    reportPrint.disabled = false
    if (!entryReduced.matches)
      reportBody.animate(
        [
          { opacity: 0.35, transform: 'translateY(5px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 260 },
      )
  } catch {
    if (id === reportRequest) {
      reportBody.replaceChildren()
      note.textContent = '리포트를 불러오지 못했습니다. 기간을 선택해 다시 시도하세요.'
    }
  }
}
function selectStatistics(report: boolean) {
  reportView.hidden = !report
  $('#usageView').hidden = report
  $('#reportSwitch')
    .querySelectorAll('button')
    .forEach((b, i) => b.setAttribute('aria-pressed', String(i === Number(report))))
}
function refreshStatistics() {
  if (reportView.hidden) void fetchHistory()
  else if (admin) void loadReport()
}
if (admin) {
  $('#reportSwitch').hidden = false
  $('#reportSwitch')
    .querySelectorAll('button')
    .forEach(
      (b, i) =>
        (b.onclick = () => {
          selectStatistics(i === 1)
          refreshStatistics()
        }),
    )
  for (const button of $('#rpPeriod').querySelectorAll('button')) {
    button.onclick = () => {
      reportDays = Number(button.dataset.span)
      for (const b of $('#rpPeriod').querySelectorAll('button'))
        b.setAttribute('aria-pressed', String(b === button))
      void loadReport()
    }
  }
  reportPrint.onclick = () => window.print()
}
