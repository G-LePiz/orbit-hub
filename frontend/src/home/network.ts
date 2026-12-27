function aggregateTraffic(rows: TrafficPoint[], end: number, k: number) {
  netPoints = []
  let prev = 0,
    peak = 0
  for (const [t, a, b] of rows) {
    if (t < netStart || t > end || ![t, a, b].every(Number.isFinite)) continue
    const time = Math.floor(t / netStep) * netStep,
      gap = t - prev > (k ? 450 : 15)
    let p = netPoints.at(-1)
    if (!p || p.t !== time || gap) {
      p = { t: time, x: t, to: t, avg: [0, 0], peak: [0, 0], n: 0, gap }
      netPoints.push(p)
    }
    prev = t
    p.to = Math.min(end, time + netStep)
    p.x += (t - p.x) / ++p.n
    ;[a, b].forEach((v, i) => {
      p.avg[i] += (v - p.avg[i]) / p.n
      p.peak[i] = Math.max(p.peak[i], v)
      if (netVisible(i)) peak = Math.max(peak, v)
    })
  }
  return peak
}
function trafficCurves() {
  let svg = '',
    labels = ''
  for (const j of [1, 0]) {
    if (!netVisible(j)) continue
    const color = j ? 'var(--up)' : 'var(--down)'
    svg +=
      '<defs><linearGradient id="netFill' +
      j +
      '" x2="0" y2="1"><stop stop-color="' +
      color +
      '" stop-opacity=".21"/><stop offset="1" stop-color="' +
      color +
      '" stop-opacity=".02"/></linearGradient></defs>'
    let path = '',
      x0,
      lastX,
      lastY
    netPoints.forEach((p, i) => {
      const x = +(netX(p.x) * 6).toFixed(2),
        y = +netY(p.avg[j]).toFixed(2)
      if (!path) {
        x0 = x
        path = 'M' + x + ' ' + y
      } else {
        const dx = (x - lastX) * 0.32
        path +=
          'C' +
          (lastX + dx).toFixed(2) +
          ' ' +
          lastY +
          ' ' +
          (x - dx).toFixed(2) +
          ' ' +
          y +
          ' ' +
          x +
          ' ' +
          y
      }
      if (!netPoints[i + 1] || netPoints[i + 1].gap) {
        svg +=
          '<path d="' +
          path +
          'L' +
          x +
          ' 100H' +
          x0 +
          'Z" fill="url(#netFill' +
          j +
          ')"/><path d="' +
          path +
          '" stroke="' +
          color +
          '" stroke-width="2" fill="none" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'
        labels +=
          '<i class="netEnd" style="left:' +
          x / 6 +
          '%;top:' +
          y +
          '%;background:' +
          color +
          '"></i>'
        path = ''
      }
      lastX = x
      lastY = y
    })
  }
  return { svg, labels }
}
const netRange = $('#traffic select'),
  netGraph = $('#graph'),
  netNames = ['다운로드', '업로드']
let netFocus = -1,
  netPoints = [],
  netPick = null,
  netScale = 1,
  netStart = 0,
  netSpan = 3600,
  netStep = 60
const netVisible = (i: number) => netFocus < 0 || i === netFocus
const netSpeed = (v: number) => (Number.isFinite(v) ? size(v) + '/s' : '—')
const netX = (t) => (100 * (t - netStart)) / netSpan
const netY = (v) => 100 * (1 - v / netScale)
const netClock = (t) => new Date(t * 1000).toTimeString().slice(0, 5)
const netDate = (t) => {
  const x = new Date(t * 1000)
  return x.getMonth() + 1 + '/' + x.getDate()
}
function netLabel(t: number) {
  return (netSpan > 3600 ? netDate(t) + ' ' : '') + netClock(t)
}
function netInspect(p) {
  const probe = $('.netProbe'),
    tip = $('.netTip')
  if (!p) {
    probe.hidden = tip.hidden = true
    netPick = null
    return
  }
  settle($('.netDrawing'))
  netPick = p.t
  const x = netX(p.x)
  probe.hidden = tip.hidden = false
  probe.style.left = x + '%'
  const width = netArea.clientWidth,
    px = (x * width) / 100
  tip.style.left =
    Math.max(
      -38,
      Math.min(
        width - tip.offsetWidth,
        px + (px + tip.offsetWidth + 12 > width ? -tip.offsetWidth - 12 : 12),
      ),
    ) + 'px'
  probe.innerHTML = ''
  tip.innerHTML =
    '<strong>' +
    netLabel(Math.max(p.t, netStart)) +
    ' – ' +
    netClock(p.to) +
    '</strong><small>평균 / 최고' +
    (netSpan > 3600 ? ' · 5분 평균 기준' : '') +
    '</small>'
  netNames.forEach((name, i) => {
    if (!netVisible(i)) return
    const cls = i ? 'netUp' : 'netDown'
    probe.insertAdjacentHTML(
      'beforeend',
      '<i class="' + cls + '" style="top:' + netY(p.avg[i]) + '%"></i>',
    )
    tip.insertAdjacentHTML(
      'beforeend',
      '<div class="' +
        cls +
        '"><span>' +
        (i ? '↑' : '↓') +
        ' ' +
        netSpeed(p.avg[i]) +
        '</span><b>' +
        netSpeed(p.peak[i]) +
        '</b></div>',
    )
  })
  netArea.setAttribute(
    'aria-valuetext',
    netLabel(Math.max(p.t, netStart)) +
      ' ' +
      netNames.map((n, i) => n + ' ' + netSpeed(p.avg[i])).join(', '),
  )
  netArea.setAttribute('aria-valuenow', String(netPoints.indexOf(p)))
}
netGraph.innerHTML =
  '<div class="netPlot" role="slider" aria-label="네트워크 구간별 속도" tabindex="0" aria-valuemin="0"><div class="netDrawing"></div><div class="netProbe" hidden></div><div class="netTip" hidden></div></div><div class="netTimes"></div><div class="netMeta"></div>'
const netArea = $('.netPlot')
const netButtons = netNames.map((name, i) => {
  const b = document.createElement('button')
  b.className = 'netRate'
  b.innerHTML =
    '<i>' + icon('M12 3v17M5 13l7 7 7-7') + '</i><div><span>' + name + '</span><b>—</b></div>'
  b.onclick = () => {
    netFocus = netFocus === i ? -1 : i
    netInspect(null)
    plot()
  }
  $('.rates').append(b)
  return b
})
function netPointer(e) {
  if (!netPoints.length) return
  const r = netArea.getBoundingClientRect(),
    t = netStart + (netSpan * (e.clientX - r.left)) / r.width
  const p = netPoints.reduce((a, b) => (Math.abs(a.x - t) < Math.abs(b.x - t) ? a : b))
  netInspect(Math.abs(p.x - t) <= netStep * 0.85 ? p : null)
}
netArea.onpointermove = netArea.onpointerdown = netPointer
netArea.onpointerleave = (e) => {
  if (e.pointerType !== 'touch') netInspect(null)
}
netArea.onblur = netArea.onpointercancel = () => netInspect(null)
document.addEventListener('pointerdown', (e) => {
  if (netPick != null && !netArea.contains(e.target as Node)) netInspect(null)
})
netArea.onfocus = () => {
  if (netPick == null && netArea.matches(':focus-visible')) netInspect(netPoints.at(-1))
}
netArea.onkeydown = (e) => {
  if (!netPoints.length) return
  const i = netPoints.findIndex((p) => p.t === netPick),
    last = netPoints.length - 1
  const to = { ArrowLeft: i < 0 ? last : i - 1, ArrowRight: i + 1, Home: 0, End: last }
  if (e.key === 'Escape') return netInspect(null)
  if (!Object.hasOwn(to, e.key)) return
  e.preventDefault()
  netInspect(netPoints[Math.max(0, Math.min(last, to[e.key]))])
}
function plot() {
  if (!monitoring) return
  settle($('.netDrawing'))
  const k = netRange.selectedIndex,
    end = data?.time || 0
  netSpan = [3600, 86400, 604800][k]
  netStep = [60, 1200, 7200][k]
  netStart = end - netSpan
  const rows = (k ? data?.past : data?.history) || [],
    recent = data?.history?.at(-1)
  netButtons.forEach((b, i) => {
    const val = netSpeed(recent?.[i + 1])
    rateMotion(b, recent?.[i + 1])
    b.title = netFocus === i ? '두 방향 모두 보기' : netNames[i] + '만 보기'
    b.setAttribute('aria-label', String(netNames[i] + ' 현재 ' + val + ' · ' + b.title))
    b.setAttribute('aria-pressed', String(netFocus === i))
    if (netFocus < 0) b.removeAttribute('aria-pressed')
  })
  const peak = aggregateTraffic(rows, end, k)
  const high = Math.max(1, ...netPoints.flatMap((p) => p.avg.filter((v, i) => netVisible(i))))
  const unit = Math.min(4, Math.floor(Math.log(high * 1.25) / Math.log(1024))),
    factor = 1024 ** unit
  const step = 10 ** Math.floor(Math.log10(high / factor / 4))
  const stride =
    [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * step * 4 >= high / factor) || 10
  netScale = factor * stride * step * 4
  let labels = '',
    svg = '<svg viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">'
  for (let i = 0; i <= 4; i++) {
    const y = 25 * i
    labels +=
      '<span class="netTick" style="top:' +
      y +
      '%">' +
      +((netScale / factor) * (1 - i / 4)).toFixed(2) +
      (i ? '' : ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][unit] + '/s') +
      '</span>'
    svg +=
      '<path d="M0 ' +
      y +
      'H600" stroke="var(--line)" stroke-dasharray="' +
      (i === 4 ? 'none' : '3 4') +
      '" vector-effect="non-scaling-stroke"/>'
  }
  const curves = trafficCurves()
  svg += curves.svg
  labels += curves.labels
  $('.netDrawing').innerHTML =
    labels +
    svg +
    '</svg>' +
    (!netPoints.length ? '<div class="netEmpty">네트워크 측정 대기 중</div>' : '')
  chartMotion(k)
  $('.netTimes').innerHTML = Array.from(
    { length: 5 },
    (_, i) =>
      '<span style="left:' +
      (k === 2 ? (Math.round((i * 7) / 4) * 100) / 7 : i * 25) +
      '%">' +
      (i === 4
        ? '현재'
        : k === 2
          ? netDate(netStart + Math.round((i * 7) / 4) * 86400)
          : netClock(netStart + (i * netSpan) / 4)) +
      '</span>',
  ).join('')
  $('.netMeta').innerHTML =
    '<span>' +
    ['1분', '20분', '2시간'][k] +
    ' 평균' +
    (netPoints.length &&
    (netPoints[0].x - netStart > netStep ||
      netPoints.some((p, i) => i && p.gap) ||
      end - netPoints.at(-1).to > netStep)
      ? ' · 일부 기록'
      : '') +
    '</span><span>' +
    (k ? '5분 평균 중 최고' : '최고 속도') +
    '　<b>' +
    (netPoints.length ? netSpeed(peak) : '—') +
    '</b></span>'
  netArea.setAttribute('aria-valuemax', String(Math.max(0, netPoints.length - 1)))
  netArea.setAttribute('aria-valuenow', String(Math.max(0, netPoints.length - 1)))
  netArea.removeAttribute('aria-valuetext')
  if (netPick != null) netInspect(netPoints.find((p) => p.t === netPick))
}
netRange.onchange = () => {
  netInspect(null)
  plot()
}
