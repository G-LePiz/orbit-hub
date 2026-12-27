function usagePercent(value: number | null) {
  return Number.isFinite(value) ? value.toFixed(1) + '%' : '—'
}
function animateUsageTotals(readings: Element, previous: SummaryLabel[], stats: SummaryLabel[]) {
  readings.querySelectorAll('.stats b').forEach((el, j) => {
    const from = previous[j][1],
      to = stats[j][1]
    if (usagePercent(from) !== usagePercent(to))
      countValue(el, from, to, 600, (v) => (el.textContent = usagePercent(v)))
  })
}
function pulseUsagePoint(svg, markers, prev, tail, i: number) {
  if (prev.values[i] !== tail.values[i]) {
    const ripple = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
    ripple.setAttribute('fill', 'currentColor')
    ripple.setAttribute('cx', '400')
    ripple.setAttribute('cy', String(144 * (1 - tail.values[i] / 100)))
    ripple.setAttribute('r', '4')
    ripple.style.opacity = '0'
    ripple.style.transformOrigin = 'center'
    ripple.style.transformBox = 'fill-box'
    svg.insertBefore(ripple, markers)
    ripple
      .animate(
        [
          { opacity: 0.36, transform: 'scale(1)' },
          { opacity: 0, transform: 'scale(3.5)' },
        ],
        { duration: 750, delay: 850, easing: 'ease-out' },
      )
      .finished.then(
        () => ripple.remove(),
        () => ripple.remove(),
      )
  }
}
function renderUsagePanel(
  panel: HTMLElement,
  i: number,
  live: boolean,
  stats: SummaryLabel[],
  span: number,
  points: UsageSample[],
) {
  const levels = [100, 75, 50, 25, 0]
  const m = live ? data.memory : null
  const info = i
    ? [
        ['사용 중 / 전체', fmt(m)],
        ['사용 가능', m ? size(m[1] - m[0]) : '—'],
      ]
    : [
        ['모델', '{{model}}'],
        ['가동 시간', live ? uptime(data.uptime) : '—'],
      ]
  panel.querySelector('.readings').innerHTML =
    '<div class="stats">' +
    stats.map(([k, v]) => '<div>' + k + '<b>' + usagePercent(v) + '</b></div>').join('') +
    '</div>' +
    '<div class="usageChart">' +
    levels.map((v) => '<span style="top:' + (100 - v) * 1.44 + 'px">' + v + '%</span>').join('') +
    '<svg viewBox="0 0 400 144" preserveAspectRatio="none" role="img" aria-label="최근 ' +
    span / 60 +
    '분 사용률"><defs><linearGradient id="usageFill" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".32"/><stop offset="1" stop-color="currentColor" stop-opacity=".04"/></linearGradient></defs>' +
    levels
      .map(
        (v) =>
          '<path d="M0 ' + (100 - v) * 1.44 + 'H400" stroke="var(--line)" stroke-dasharray="3 3"/>',
      )
      .join('') +
    '<path class="usageArea" fill="url(#usageFill)"/><path class="usageLine" stroke="currentColor" stroke-width="2.5" fill="none" vector-effect="non-scaling-stroke" stroke-linejoin="round"/><g></g></svg>' +
    '<div class="usageFoot"><div>' +
    span / 60 +
    '분 전</div><div>' +
    (span === 60 ? '30초' : '2분 30초') +
    ' 전</div><div>현재</div></div></div>' +
    lines(info) +
    '<div class="note">' +
    (points.length
      ? '마지막 측정 ' + clockText(new Date(points.at(-1).time * 1000), true) + ' · '
      : '') +
    '이 탭에서 수집한 기록입니다.</div>'
}
const fmt = (a) => (a ? size(a[0]) + ' / ' + size(a[1]) : '—')
interface UsageSample {
  time: number
  values: [number, number | null]
  received: number
}
type SummaryLabel = [label: string, value: number | null]
const samples: UsageSample[] = []
const monitorSnapshots = new WeakMap<
  HTMLElement,
  { span: number; end: number; live: boolean; points: UsageSample[]; stats: SummaryLabel[] }
>()
function recordUsage() {
  if (!monitoring) return
  if (data && Number.isFinite(data.time)) {
    const t = data.time,
      last = samples.at(-1)
    if (last && t < last.time) samples.length = 0
    if (last?.time !== t) {
      const m = data.memory
      samples.push({
        time: t,
        values: [data.cpu, m?.[1] > 0 ? (100 * m[0]) / m[1] : null],
        received: Date.now(),
      })
      while (samples[0].time < t - 300) samples.shift()
    }
  }
  if (dlg.open && $('#monitor')) drawUsage()
}
function showUsage(i, seconds: 60 | 300 = 60) {
  openBox(
    (i ? '메모리' : 'CPU') + ' 실시간 모니터',
    '<div id="monitor" data-index="' +
      i +
      '"><div class="usageHead"><span class="pulse"></span><div class="usageRange" role="group" aria-label="모니터 조회 기간"><button data-range="60" aria-pressed="true">1분</button><button data-range="300" aria-pressed="false">5분</button></div></div><div class="readings"></div></div>',
  )
  const ranges = detail.querySelectorAll<HTMLButtonElement>('[data-range]')
  for (const b of ranges)
    b.setAttribute('aria-pressed', String(Number(b.dataset.range) === seconds))
  for (const b of ranges)
    b.onclick = () => {
      for (const x of ranges) x.setAttribute('aria-pressed', String(x === b))
      drawUsage()
    }
  drawUsage()
}
function drawUsage() {
  const panel = $('#monitor'),
    i = Number(panel.dataset.index)
  const span = Number(panel.querySelector<HTMLButtonElement>('[aria-pressed=true]').dataset.range)
  const last = samples.at(-1),
    elapsed = last ? (Date.now() - last.received) / 1000 : 0
  const live = !!data && elapsed < 15 && Number.isFinite(last?.values[i])
  const end = last ? last.time + (live ? 0 : Math.floor(elapsed)) : 0
  const points = samples.filter((p) => p.time >= end - span && Number.isFinite(p.values[i]))
  const values = points.map((p) => p.values[i])
  const pulse = panel.querySelector('.pulse')
  pulse.classList.toggle('paused', !live)
  pulse.textContent = live ? '실시간 · 5초 간격' : last ? '갱신 대기' : '수집 대기'
  const avg = values.reduce((a, b) => a + b, 0) / values.length
  const stats: SummaryLabel[] = [
    ['현재', live ? last.values[i] : null],
    ['평균', avg],
    ['최고', Math.max(...values)],
  ]
  const old = monitorSnapshots.get(panel)
  if (old?.end === end && old.span === span && old.live === live) return
  const readings = panel.querySelector('.readings')
  settle(readings)
  readings.querySelectorAll('.stats b').forEach(settle)
  monitorSnapshots.set(panel, { span, end, live, points, stats })
  renderUsagePanel(panel, i, live, stats, span, points)
  const svg = readings.querySelector('svg'),
    area = svg.querySelector('.usageArea'),
    line = svg.querySelector('.usageLine'),
    markers = svg.querySelector('g')
  const animate = canMove(panel) && old?.live && live && end >= old.end
  if (animate) animateUsageTotals(readings, old.stats, stats)
  const prev = old?.points.at(-1),
    tail = points.at(-1)
  const slide =
    animate &&
    old.span === span &&
    end > old.end &&
    end - old.end <= 9 &&
    !!prev &&
    points.at(-2) === prev
  // Keep the outgoing sample until its segment reaches the left edge.
  const outgoing = slide ? old.points.find((p) => p.time < end - span) : null
  const frames = outgoing && points[0].time - outgoing.time <= 9 ? [outgoing, ...points] : points
  const ends = frames.filter((p, j) => !frames[j + 1] || frames[j + 1].time - p.time > 9)
  markers.innerHTML = ends
    .map(() => '<circle r="3.7" fill="currentColor" stroke="var(--card)" stroke-width="1.5"/>')
    .join('')
  function paint(t) {
    let path = '',
      fill = '',
      prior,
      dot = 0
    const right = slide ? mixValue(old.end, end, t) : end
    for (let j = 0; j < frames.length; j++) {
      const p = frames[j],
        next = frames[j + 1]
      if (p === outgoing && t === 1) continue
      let time = p.time,
        value = p.values[i]
      if (slide && p === tail) {
        time = right
        value = mixValue(prev.values[i], value, t)
      } else if (p === outgoing) {
        time = Math.max(time, right - span)
        value = mixValue(value, next.values[i], (time - p.time) / (next.time - p.time))
      }
      const x = 400 * (1 - (right - time) / span),
        y = 144 * (1 - value / 100)
      const xy = x + ' ' + y,
        first = !prior || p.time - prior.time > 9
      path += (first ? 'M' : 'L') + xy
      fill += (first ? 'M' + x + ' 144' : '') + 'L' + xy
      if (!next || next.time - p.time > 9) {
        fill += 'L' + x + ' 144Z'
        const endDot = markers.children[dot++]
        endDot.setAttribute('cx', String(x))
        endDot.setAttribute('cy', String(y))
      }
      prior = p
    }
    line.setAttribute('d', String(path))
    area.setAttribute('d', String(fill))
  }
  if (slide) {
    glide(readings, 900, paint)
    pulseUsagePoint(svg, markers, prev, tail, i)
  } else {
    paint(1)
    if (old && old.span !== span && canMove(panel))
      svg.animate(
        [
          { opacity: 0.15, transform: 'translateY(3px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 380, easing: entryEase },
      )
  }
}
