function bindHistoryCursor(chart: HTMLElement, { points, x, y, lo, tickTime, r, k, hi }) {
  let idx = points.length - 1
  function inspect(n) {
    idx = Math.max(0, Math.min(points.length - 1, n))
    const [t, a, b] = points[idx],
      cursor = chart.querySelector<HTMLElement>('.cursor')
    cursor.style.left = x(t) / 10 + '%'
    cursor.style.setProperty('--y', y(a) / 1.8 + '%')
    const begin = Math.max(lo, t)
    const text =
      historyDate(begin, false) +
      ' ' +
      tickTime(begin) +
      ' – ' +
      tickTime(Math.min(t + r.step, r.end)) +
      '　평균 ' +
      hValue(k, a) +
      '　최고 ' +
      hValue(k, b)
    $('#histRead').textContent = text
    chart.setAttribute('aria-valuenow', String(idx))
    chart.setAttribute('aria-valuetext', String(text))
  }
  chart.setAttribute('aria-valuemax', String(points.length - 1))
  chart.onpointermove = chart.onpointerdown = (e) => {
    const box = chart.getBoundingClientRect(),
      at = lo + ((hi - lo) * (e.clientX - box.left)) / box.width
    inspect(
      points.reduce(
        (best, p, n) => (Math.abs(p[0] - at) < Math.abs(points[best][0] - at) ? n : best),
        0,
      ),
    )
  }
  chart.onkeydown = (e) => {
    const n = { ArrowLeft: idx - 1, ArrowRight: idx + 1, Home: 0, End: points.length - 1 }[e.key]
    if (Number.isFinite(n)) {
      e.preventDefault()
      inspect(n)
    }
  }
  inspect(idx)
}
const historyPanel = $('#history'),
  historyChart = $('#histChart')
let historyDays = 1,
  historyOffset = 0,
  historyMetric = 'cpu',
  historyRequest = 0,
  historyData: UsageHistory | null = null
const historyFields = {
  cpu: ['CPU', 'var(--act)'],
  memory: ['메모리', 'var(--mint)'],
  vol1: ['볼륨 {{vol1}}', 'var(--act)'],
  vol2: ['볼륨 {{vol2}}', 'var(--mint)'],
  down: ['다운로드', 'var(--act)'],
  up: ['업로드', 'var(--mint)'],
}
const historyDate = (t, full = true) =>
  new Date(t * 1000).toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    ...(full ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}),
  })
const hSpeed = (k) => k === 'down' || k === 'up'
const hValue = (k, n) =>
  !Number.isFinite(n) ? '—' : hSpeed(k) ? netSpeed(n) : n.toFixed(k.startsWith('vol') ? 2 : 1) + '%'
function showHistory() {
  const r = historyData
  $('#histPrev').disabled = !r.previous
  $('#histNext').disabled = $('#histNow').disabled = !historyOffset
  $('#histDate').textContent =
    historyDate(r.start) +
    ' – ' +
    historyDate(r.end) +
    ' · ' +
    { 300: '5분', 3600: '1시간', 21600: '6시간' }[r.step] +
    ' 단위'
  $('#histStatus').textContent = !r.points.length
    ? '선택한 기간에 수집된 기록이 없습니다.'
    : (!r.latest || Date.now() / 1000 - r.latest > 120 ? '수집 지연 · ' : '') +
      '수집 시작 ' +
      historyDate(r.first ?? r.points[0][0]) +
      ' · 최근 저장 ' +
      (r.saved ? historyDate(r.saved) : '대기 중') +
      ' · 365일 보관'
  $('#histBody').hidden = !r.points.length
  if (!r.points.length) return
  const cards = $('#histCards')
  for (const [k, [label, color]] of Object.entries(historyFields)) {
    let b = cards.querySelector<HTMLButtonElement>('[data-metric="' + k + '"]')
    if (!b) {
      b = document.createElement('button')
      b.dataset.metric = k
      b.style.setProperty('--series', color)
      b.onclick = () => {
        historyMetric = k
        drawHistory()
      }
      cards.append(b)
    }
    const v = r.totals[k]
    b.innerHTML =
      label +
      ' 평균<strong>' +
      hValue(k, v?.[0]) +
      '</strong><small>최고 ' +
      hValue(k, v?.[1]) +
      '</small>'
  }
  drawHistory()
  $('#histApps').hidden = !admin || !Object.keys(r.apps || {}).length
  if (admin) {
    const tbody = $('#histApps tbody')
    tbody.replaceChildren()
    for (const [name, x] of Object.entries<ContainerStats>(r.apps || {}).sort(
      (a, b) => (b[1].cpu?.[0] || 0) - (a[1].cpu?.[0] || 0),
    )) {
      const row = tbody.insertRow()
      for (const val of [
        name,
        hValue('cpu', 100 * x.running[0]),
        hValue('cpu', x.cpu?.[0]),
        hValue('cpu', x.cpu?.[1]),
        size(x.memory?.[0]),
        size(x.memory?.[1]),
      ])
        row.insertCell().textContent = val
    }
  }
}
function drawHistory() {
  const r = historyData,
    k = historyMetric,
    tot = r.totals[k],
    chart = historyChart
  for (const b of $('#histCards').querySelectorAll('button'))
    b.setAttribute('aria-pressed', String(b.dataset.metric === k))
  historyPanel.style.setProperty('--series', historyFields[k][1])
  $('#histTitle').textContent = historyFields[k][0] + ' 추이'
  const points = r.points.filter((row) => row[1][k]).map(([t, v]) => [t, ...v[k]])
  chart.hidden = !points.length
  $('#histHint').textContent = ''
  if (!points.length) {
    $('#histRead').textContent = '해당 지표에 수집된 값이 없습니다.'
    return
  }
  const firstTime = Math.min(r.end, Math.max(points[0][0], r.first || 0))
  const lo = firstTime,
    hi = Math.max(lo + 1, r.end),
    top = hSpeed(k) ? Math.max(4, tot[1] * 1.12) : 100
  const tickTime = (t) =>
    hi - lo < 600 ? new Date(t * 1000).toTimeString().slice(0, 8) : netClock(t)
  const x = (t) => (1000 * Math.max(0, t - lo)) / (hi - lo),
    y = (v) => 180 * (1 - v / top)
  let labels = '',
    svg = '<svg viewBox="0 0 1000 180" preserveAspectRatio="none" aria-hidden="true">'
  for (let j = 0; j < 5; j++) {
    const value = top * (1 - j / 4)
    labels +=
      '<span class="hy" style="top:' +
      25 * j +
      '%">' +
      (hSpeed(k) ? size(value).replace(' ', '') : value + '%') +
      '</span>'
    svg +=
      '<path d="M0 ' +
      45 * j +
      'H1000" stroke="var(--line)" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>'
  }
  for (const col of [2, 1]) {
    let path = '',
      last
    for (const p of points) {
      const start = !last || p[0] - last > r.step
      path += (start ? 'M' : 'L') + x(p[0]) + ' ' + y(p[col]) + (start ? 'h.1' : '')
      last = p[0]
    }
    svg +=
      '<path d="' +
      path +
      '" fill="none" stroke="' +
      (col === 1 ? 'var(--series)' : 'var(--dim)') +
      '" stroke-width="' +
      (col === 1 ? 2.6 : 1.5) +
      '" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="' +
      (col === 1 ? 'none' : '4 5') +
      '" vector-effect="non-scaling-stroke"/>'
  }
  const ticks = points.length === 1 ? 1 : chart.clientWidth > 500 ? 4 : 2
  for (let j = 0; j <= ticks; j++) {
    const t = lo + ((hi - lo) * j) / ticks
    labels +=
      '<span class="hx" style="left:' +
      (100 * j) / ticks +
      '%">' +
      (hi - lo > 86400 ? historyDate(t, false) : tickTime(t)) +
      '</span>'
  }
  if (points.length === 1)
    svg +=
      '<path d="M0 ' +
      y(points[0][2]) +
      'h.1" stroke="var(--dim)" stroke-width="6" stroke-linecap="round" vector-effect="non-scaling-stroke"/>'
  chart.innerHTML = svg + '</svg><i class="cursor"></i>' + labels
  const used = r.totals[k + 'Bytes']
  $('#histHint').textContent =
    '측정 ' +
    tot[5].toLocaleString() +
    '회 · ' +
    (points.length === 1
      ? '첫 구간을 집계 중입니다. 두 번째 구간부터 추이선이 표시됩니다.'
      : '기록이 있는 시점부터 표시합니다.') +
    (used ? ' 사용량 ' + size(used[3]) + ' → ' + size(used[4]) : '') +
    (hSpeed(k) ? ' 세로축은 초당 전송량입니다.' : '')
  bindHistoryCursor(chart, { points, x, y, lo, tickTime, r, k, hi })
}
async function fetchHistory(refresh = false) {
  if (
    !monitoring ||
    historyPanel.hidden ||
    $('#usageView').hidden ||
    (refresh && historyPanel.hasAttribute('aria-busy'))
  )
    return
  const id = ++historyRequest,
    body = $('#histBody'),
    status = $('#histStatus')
  const moving = !refresh && !body.hidden && !entryReduced.matches
  if (!refresh) {
    historyPanel.setAttribute('aria-busy', 'true')
    status.textContent = '사용 이력을 불러오는 중입니다.'
    if (body.hidden) $('#histDate').textContent = ''
    body
      .getAnimations()
      .filter((a) => a.id === 'historyIn')
      .forEach((a) => a.cancel())
  }
  try {
    const delay = moving ? new Promise((resolve) => setTimeout(resolve, 140)) : null
    const res = await fetch('/api/history?days=' + historyDays + '&offset=' + historyOffset, {
      cache: 'no-store',
      signal: AbortSignal.timeout(14000),
    })
    if (res.status === 401 || res.status === 403) return expired()
    if (!res.ok) throw Error()
    sessionCheck(res)
    const result = await res.json()
    await delay
    if (historyRequest !== id || historyPanel.hidden) return
    historyData = result
    showHistory()
    if (moving && !body.hidden)
      body.animate(
        [
          { opacity: 0.46, transform: 'translateY(5px)' },
          { opacity: 1, transform: 'none' },
        ],
        { id: 'historyIn', duration: 300, easing: 'cubic-bezier(.22,1,.36,1)' },
      )
  } catch {
    if (id === historyRequest) {
      status.textContent = '이력을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'
      if (!refresh) {
        body.hidden = true
        $('#histDate').textContent = ''
      }
      $('#histNow').disabled = false
    }
  } finally {
    if (id === historyRequest) historyPanel.removeAttribute('aria-busy')
  }
}

for (const b of historyPanel.querySelectorAll<HTMLButtonElement>('[data-days]'))
  b.onclick = () => {
    historyDays = +b.dataset.days
    historyOffset = 0
    for (const el of b.parentElement.children) el.setAttribute('aria-pressed', String(b === el))
    fetchHistory()
  }
$('#histPrev').onclick = () => {
  if ((historyOffset + 1) * historyDays < 365) {
    historyOffset++
    fetchHistory()
  }
}
$('#histNext').onclick = () => {
  historyOffset = Math.max(0, historyOffset - 1)
  fetchHistory()
}
$('#histNow').onclick = () => {
  historyOffset = 0
  fetchHistory()
}
setInterval(() => {
  if (!document.hidden && !historyOffset) fetchHistory(true)
}, 60000)
