const entryEase = 'cubic-bezier(.2,.74,.24,1)'
function takeEntry() {
  try {
    const key = 'orbitHub.entry.v1',
      v = JSON.parse(sessionStorage.getItem(key) || 'null')
    sessionStorage.removeItem(key)
    if (
      !v ||
      entryReduced.matches ||
      !document.body.animate ||
      (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type !==
        'navigate'
    )
      return ''
    const age = Date.now() - v.at
    if (
      age >= 0 &&
      age < (account.local ? 30000 : 600000) &&
      v.kind === (account.local ? 'local' : 'dsm')
    )
      return v.kind
  } catch {}
  return ''
}
const entryKind = takeEntry()
const entryDelay = entryKind === 'dsm' ? 590 : 0
const meterStart = performance.now() + entryDelay + 145
const firstMeters = new Set()
const activeTweens = new Map<Element, () => void>()
const canMove = (el: Element) =>
  !entryReduced.matches && !document.hidden && el.getClientRects().length > 0
const mixValue = (a: number, b: number, t: number) => a + (b - a) * t
function settle(el: Element) {
  activeTweens.get(el)?.()
}
function glide(el: Element, ms: number, paint: (ratio: number) => void) {
  settle(el)
  if (!canMove(el)) {
    paint(1)
    return
  }
  const start = performance.now()
  let frame
  function finish() {
    cancelAnimationFrame(frame)
    activeTweens.delete(el)
    paint(1)
  }
  function tick(now) {
    if (now - start >= ms || !el.isConnected || document.hidden || entryReduced.matches)
      return finish()
    paint(1 - (1 - Math.max(0, (now - start) / ms)) ** 3)
    frame = requestAnimationFrame(tick)
  }
  activeTweens.set(el, finish)
  tick(start)
}
function settleAll() {
  for (const done of [...activeTweens.values()]) done()
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) settleAll()
})
entryReduced.addEventListener('change', settleAll)
function countValue(
  el: Element,
  prev: number,
  value: number,
  ms: number,
  render: (value: number) => void,
) {
  settle(el)
  if (!Number.isFinite(prev) || !Number.isFinite(value) || prev === value) return render(value)
  glide(el, ms, (t) => render(t === 1 ? value : mixValue(prev, value, t)))
}
function liveMeter(b, i, p) {
  const prev = b.lastPercent
  b.lastPercent = p
  const ring = b.querySelector('circle:last-child'),
    text = b.querySelector('strong')
  const limits = report?.config || {
    cpu: [80, 95],
    memory: [85, 95],
    volume1: [80, 90],
    storage: [80, 90],
  }
  const [warn, crit] = limits[['cpu', 'memory', 'volume1', 'storage'][i]]
  ring.style.stroke = p >= crit ? '#ed5268' : p >= warn ? '#eaa037' : ''
  if (prev === p) return
  settle(ring)
  settle(text)
  ring.setAttribute('stroke-dasharray', (p || 0) + ' 100')
  text.textContent = p == null ? '—' : p + '%'
  if (!Number.isFinite(prev)) {
    if (canMove(b)) fillMeter(b, i, p)
    return
  }
  if (!Number.isFinite(p)) return
  countValue(
    text,
    prev,
    p,
    600,
    (v) => (text.textContent = (v === p ? p : +v.toFixed(i === 0 ? 1 : 0)) + '%'),
  )
  countValue(ring, prev, p, 800, (v) => ring.setAttribute('stroke-dasharray', String(v + ' 100')))
}
function rateMotion(b, value) {
  const target = b.querySelector('b')
  countValue(target, b.lastRate, value, 600, (v) => {
    const val = netSpeed(v)
    if (target.textContent !== val || !target.textContent)
      target.innerHTML = val.replace(' ', ' <em>') + (val === '—' ? '' : '</em>')
  })
  b.lastRate = value
}
function dockerCount(el, a, b) {
  const parse = (v) => /^(\d+(?:\.\d+)?)(%|[KMGTPE]?i?B)$/i.exec(v)
  const prev = parse(a),
    next = parse(b)
  if (!prev || !next || a === b || (prev[2] === '%') !== (next[2] === '%')) return
  function factor(unit) {
    const exp = 'KMGTPE'.indexOf(unit[0].toUpperCase()) + 1
    return (unit.includes('i') ? 1024 : 1000) ** exp
  }
  const start = (+prev[1] * factor(prev[2])) / factor(next[2])
  countValue(
    el,
    start,
    +next[1],
    500,
    (v) => (el.textContent = v === +next[1] ? b : +v.toFixed(2) + next[2]),
  )
}
let dockerRows = new Map()
function dockerMotion(row, x, old) {
  if (!old || !canMove(row)) return
  const cells = row.children
  if (old.state !== x.state) {
    const tint = x.state === 'running' ? 'var(--mint)' : '#eaa037'
    row.animate(
      [
        { backgroundColor: 'color-mix(in srgb,' + tint + ' 16%,transparent)' },
        { backgroundColor: 'transparent' },
      ],
      { duration: 1100, easing: 'ease-out' },
    )
    cells[1].animate(
      [
        { color: old.state === 'running' ? 'var(--mint)' : '#eaa037' },
        { color: getComputedStyle(cells[1]).color },
      ],
      { duration: 500 },
    )
  }
  dockerCount(cells[2], old.cpu, x.cpu)
  dockerCount(cells[3], old.memory, x.memory)
}

let chartState
function chartMotion(k) {
  const drawing = $('.netDrawing'),
    old = chartState
  const points = netPoints.map((p) => ({
    t: p.t,
    x: netX(p.x) * 6,
    y: p.avg.map(netY),
    gap: p.gap,
  }))
  chartState = { points, k, focus: netFocus }
  if (!old || !points.length || !old.points.length || !canMove(drawing) || netPick != null) return
  if (k !== old.k || old.focus !== netFocus) {
    drawing.animate(
      [
        { opacity: 0.16, transform: 'translateY(3px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 380, easing: entryEase },
    )
    return
  }
  const prev = new Map(old.points.map((p) => [p.t, p]))
  const tail = old.points.at(-1)
  if (!points.some((p) => prev.has(p.t))) return
  const start = points.map((p) => prev.get(p.t) || (!p.gap && p.t > tail.t ? tail : p))
  const paths = drawing.querySelectorAll('path[stroke-width="2"]'),
    dots = drawing.querySelectorAll('.netEnd')
  const segments = []
  let n = 0
  for (const j of [1, 0]) {
    if (!netVisible(j)) continue
    let first = 0
    points.forEach((p, i) => {
      if (points[i + 1] && !points[i + 1].gap) return
      const line = paths[n],
        dot = dots[n++]
      if (i === points.length - 1 && (p.t !== tail.t || p.y[j] !== tail.y[j]))
        dot.classList.add('netPulse')
      segments.push({ first, last: i, j, line, dot, fill: line.previousElementSibling })
      first = i + 1
    })
  }
  if (
    !points.some(
      (p, i) => p.x !== start[i].x || p.y.some((v, j) => netVisible(j) && v !== start[i].y[j]),
    )
  )
    return
  glide(drawing, 900, (t) => {
    for (const { first, last, j, line, dot, fill } of segments) {
      let path = '',
        x0,
        x,
        y
      for (let i = first; i <= last; i++) {
        const a = start[i],
          b = points[i],
          nx = +mixValue(a.x, b.x, t).toFixed(2),
          ny = +mixValue(a.y[j], b.y[j], t).toFixed(2)
        if (i === first) {
          x0 = nx
          path = 'M' + nx + ' ' + ny
        } else {
          const dx = (nx - x) * 0.32
          path +=
            'C' +
            (x + dx).toFixed(2) +
            ' ' +
            y +
            ' ' +
            (nx - dx).toFixed(2) +
            ' ' +
            ny +
            ' ' +
            nx +
            ' ' +
            ny
        }
        x = nx
        y = ny
      }
      line.setAttribute('d', String(path))
      fill.setAttribute('d', String(path + 'L' + x + ' 100H' + x0 + 'Z'))
      dot.style.left = x / 6 + '%'
      dot.style.top = y + '%'
    }
  })
}

function fillMeter(node, index, value) {
  if (
    !entryKind ||
    entryReduced.matches ||
    !Number.isFinite(value) ||
    firstMeters.has(index) ||
    performance.now() > meterStart + 6000
  )
    return
  firstMeters.add(index)
  const text = node.querySelector('strong'),
    ring = node.querySelector('circle:last-child')
  const start = Math.max(meterStart, performance.now()) + index * 25
  const decimals = String(value).includes('.') ? 1 : 0
  function paint(now) {
    if (!node.isConnected) return
    const t = entryReduced.matches ? 1 : Math.min(1, Math.max(0, (now - start) / 390))
    const val = value * (1 - (1 - t) ** 3)
    ring.setAttribute('stroke-dasharray', (t === 1 ? value : val) + ' 100')
    ring.style.opacity = val === 0 && t < 1 ? '0' : '1'
    text.textContent = (t === 1 ? String(value) : val.toFixed(decimals)) + '%'
    if (t < 1) requestAnimationFrame(paint)
  }
  paint(performance.now())
}
function showDashboard(first) {
  if (entryReduced.matches || !document.body.animate) return
  const full = first && entryKind
  if (full && entryKind === 'dsm') {
    const cover = document.createElement('div')
    cover.id = 'orbitArrival'
    cover.setAttribute('aria-hidden', 'true')
    cover.innerHTML =
      '<div class="welcomePlanet"><svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path pathLength="1" stroke-dasharray="1" d="M4 12l5 5L20 6"/></svg></div>'
    document.body.append(cover)
    cover
      .querySelector('path')
      .animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 200 })
    const mobile = innerWidth <= 830
    cover.firstElementChild.animate(
      [
        { transform: mobile ? 'translateY(-23vh) scale(.75)' : 'translate(-18vw,-6vh) scale(.83)' },
        { transform: 'none' },
      ],
      { duration: 480, easing: entryEase },
    )
    cover
      .animate([{ opacity: 1 }, { opacity: 0 }], { delay: 410, duration: 255, fill: 'forwards' })
      .finished.then(
        () => cover.remove(),
        () => cover.remove(),
      )
  }
  if (first)
    $('header').animate(
      [
        { opacity: 0, transform: 'translateY(-8px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: full ? 280 : 160, delay: entryDelay, fill: 'backwards', easing: entryEase },
    )
  const panels = [...document.querySelectorAll<HTMLElement>('main section')].filter(
    (el) => !el.hidden && el.getClientRects().length,
  )
  panels.forEach((el, i) => {
    el.getAnimations()
      .filter((a) => a.id === 'panelEnter')
      .forEach((a) => a.cancel())
    el.animate(
      [
        { opacity: 0, transform: first ? 'translateY(' + (full ? 18 : 5) + 'px)' : 'none' },
        { opacity: 1, transform: 'none' },
      ],
      {
        id: 'panelEnter',
        delay: full ? entryDelay + 55 + i * 59 : 0,
        duration: full ? 300 : 160,
        easing: entryEase,
        fill: 'backwards',
      },
    )
  })
}
let dashboardReady = false

let data: NasStatus | null = null
const dsm = '{{dsm}}'
