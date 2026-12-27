function draw() {
  const cv = document.querySelector('canvas'),
    w = innerWidth,
    h = innerHeight,
    d = Math.min(2, devicePixelRatio, Math.sqrt(4400000 / (w * h)))
  const c = cv.getContext('2d')
  cv.width = w * d
  cv.height = h * d
  c.scale(d, d)
  const mobile = w <= 830,
    X = mobile ? w * 0.5 : Math.min(w * 0.307, (w * 0.94 - 400) * 0.5),
    Y = mobile ? Math.min(170, h * 0.184) : h * 0.418,
    R = mobile
      ? Math.min(w * 0.155, h * 0.078)
      : Math.min(w * 0.102, h * 0.165, (w * 0.94 - 400) * 0.195),
    L = mobile ? Y + R * 2.45 : h * 0.717
  const scene = { cv, c, w, h, d, mobile, X, Y, R, L }
  const random = { seed: 453 }
  const rand = () => (random.seed = (random.seed * 16807) % 2147483647) / 2147483647
  const brush = loginBrush(c, w, h)
  paintLoginSky(scene, brush, random, rand)
  paintLoginLandscape(scene, brush, rand)
  const planet = paintLoginPlanet(scene)
  animateSatellites(planet, R, tau)
}

const tau = Math.PI * 2
interface LoginScene {
  cv: HTMLCanvasElement
  c: CanvasRenderingContext2D
  w: number
  h: number
  d: number
  mobile: boolean
  X: number
  Y: number
  R: number
  L: number
}
function loginBrush(c: CanvasRenderingContext2D, w: number, h: number) {
  function grad(g: CanvasGradient, stops: string[]) {
    stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s))
    return g
  }
  function rect(color: string | CanvasGradient, x = 0, y = 0, a = w, b = h) {
    c.fillStyle = color
    c.fillRect(x, y, a, b)
  }
  function glow(x: number, y: number, r: number, col: string[]) {
    rect(grad(c.createRadialGradient(x, y, 0, x, y, r), col), x - r, y - r, 2 * r, 2 * r)
  }
  function dot(x: number, y: number, r: number, col: string | CanvasGradient) {
    c.beginPath()
    c.arc(x, y, r, 0, tau)
    c.fillStyle = col
    c.fill()
  }
  return { grad, rect, glow, dot }
}
type LoginBrush = ReturnType<typeof loginBrush>

function paintLoginSky(
  { c, L, w, X, R, Y, mobile }: LoginScene,
  { rect, grad, glow, dot }: LoginBrush,
  random: { seed: number },
  rand: () => number,
) {
  rect(grad(c.createLinearGradient(0, 0, 0, L), ['#658ee5', '#98bcfa', '#c8ddff', '#ffe4d9']))
  glow(w * 0.9, L * 0.4, w * 0.68, ['#a0e8f9', '#b9ebff88', '#cdeeff00'])
  glow(X, L, R * 3.6, ['#fff9e5', '#ffede9ab', '#ffecdf00'])
  for (let i = 0; i < 275; i++) {
    const x = rand() * w,
      y = rand() * L * 0.85
    dot(x, y, rand() ** 5 * 1.25 + 0.3, 'rgba(255,255,255,' + rand() * 0.8 + ')')
  }
  const stars = document.getElementById('stars')
  stars.replaceChildren()
  function star(x: number, y: number, r: number, spark: boolean) {
    const s = document.createElement('i')
    if (spark) s.className = 'spark'
    Object.assign(s.style, {
      left: x - r + 'px',
      top: y - r + 'px',
      width: 2 * r + 'px',
      height: 2 * r + 'px',
      animationDuration: 3.8 + rand() * 4 + 's',
      animationDelay: -rand() * 8 + 's',
    })
    stars.append(s)
  }
  const saved = random.seed
  for (const [a, b, r] of [
    [-1.55, -0.67, 0.056],
    [1.13, -1.43, 0.044],
    [1.47, 0.55, 0.065],
    [-0.71, -1.65, 0.028],
    [-2, 0.4, 0.038],
  ])
    star(X + a * R, Y + b * R, Math.max(3, R * r), true)
  for (let j = 0; j < (mobile ? 12 : 29); j++)
    star(rand() * w, rand() * L * 0.78, 0.7 + rand() * 0.9, false)
  random.seed = saved
}
function paintLoginLandscape(
  { cv, c, L, w, h, X, R }: LoginScene,
  { rect, grad, glow }: LoginBrush,
  rand: () => number,
) {
  function terrain(n: number, base: number, amp: number, col: string, end: string) {
    const a = Array.from({ length: 1500 }, rand)
    function interp(u: number) {
      const i = Math.floor(u),
        t = u - i
      return a[i] + (a[i + 1] - a[i]) * t * t * (3 - 2 * t)
    }
    c.beginPath()
    c.moveTo(0, L)
    for (let x = 0; x <= w; x++) {
      const u = x / w
      let j = 0
      for (let i = 1; i < 10; i++) j += (interp(u * 2 ** i + i * 50) - 0.5) / Math.pow(1.77, i - 1)
      const y = L - R * (base + amp * (j + Math.min(1.1, (Math.abs(x - X) / R) * 0.45)))
      c.lineTo(x, Math.min(L, y))
    }
    c.lineTo(w, L)
    c.closePath()
    c.fillStyle = grad(c.createLinearGradient(0, L - R * (base + amp * 1.3), 0, L), [col, end])
    c.fill()
  }
  terrain(1, 0.32, 0.86, '#afbfee', '#fff0ed')
  terrain(2, 0.15, 0.7, '#87aae5', '#dee6fc')
  terrain(3, -0.12, 0.67, '#5a8dd5', '#bdd6f6')
  terrain(4, -0.45, 0.72, '#456eb6', '#92b5e6')
  rect(grad(c.createLinearGradient(0, L, 0, h), ['#ffeadd', '#c7dafa', '#8eb6ef', '#618dd6']), 0, L)
  c.save()
  c.beginPath()
  c.rect(0, L, w, h - L)
  c.clip()
  glow(X, L, R * 1.7, ['#fff7eab0', '#ffe9dc00'])
  c.restore()
  for (let i = 0; i < 8000; i++) {
    const t = rand(),
      x = rand() * w,
      y = L + t * t * (h - L),
      near = Math.exp(-Math.abs(x - X) / (R * (0.4 + t)))
    rect(
      'rgba(255,255,255,' + rand() * (0.1 + near * 0.85) + ')',
      x,
      y,
      rand() * (1 + t * 35),
      0.3 + t * 0.8,
    )
  }
  const pixels = c.getImageData(0, 0, cv.width, cv.height)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const v = (rand() - 0.5) * 5
    for (let j = 0; j < 3; j++) pixels.data[i + j] += v
  }
  c.putImageData(pixels, 0, 0)
}
function paintLoginPlanet({ X, Y, R, d }: LoginScene) {
  const orb = document.getElementById('planet') as HTMLCanvasElement,
    ow = R * 5.4,
    oh = R * 3.6
  Object.assign(orb.style, {
    width: ow + 'px',
    height: oh + 'px',
    left: X - ow / 2 + 'px',
    top: Y - oh / 2 + 'px',
  })
  orb.width = Math.ceil(ow * d)
  orb.height = Math.ceil(oh * d)
  const c = orb.getContext('2d')
  const { dot, grad, glow } = loginBrush(c, ow, oh)
  c.scale(d, d)
  c.save()
  c.translate(ow / 2, oh / 2)
  c.scale(R, R)
  c.rotate(-0.44)
  function ring(
    a: number,
    b: number,
    start: number,
    end: number,
    col: string | CanvasGradient,
    width: number,
  ) {
    c.beginPath()
    c.ellipse(0, 0, a, b, 0, start, end)
    c.strokeStyle = col
    c.lineWidth = width
    c.stroke()
  }
  ring(2.45, 0.96, 0, tau, '#ffffff66', 0.006)
  ring(1.95, 0.56, Math.PI, tau, '#ffffffcb', 0.017)
  c.save()
  c.shadowColor = '#ffffffab'
  c.shadowBlur = R * 0.5
  dot(0, 0, 1, '#e2efff')
  c.restore()
  dot(
    0,
    0,
    1,
    grad(c.createRadialGradient(-0.33, -0.59, 0.03, -0.09, -0.18, 1.24), [
      '#ffffff',
      '#e3f9ff',
      '#b7d8ff',
      '#8caef8',
      '#eefaff',
    ]),
  )
  c.save()
  c.beginPath()
  c.arc(0, 0, 1, 0, tau)
  c.clip()
  glow(-0.7, 0.62, 1.1, ['#ffebeb', '#f1ddfeaa', '#eedafd00'])
  glow(0.8, -0.2, 0.82, ['#75ecff8f', '#68dfff00'])
  c.restore()
  ring(1, 1, 0, tau, '#ffffffaa', 0.009)
  c.shadowColor = '#495cec88'
  c.shadowBlur = R * 0.06
  c.shadowOffsetY = R * 0.045
  ring(1.95, 0.56, 0, Math.PI, '#ffffff', 0.023)
  c.shadowBlur = c.shadowOffsetY = 0
  c.restore()
  return orb
}
function animateSatellites(orb: HTMLCanvasElement, R: number, tau: number) {
  const layer = document.getElementById('satellites')
  layer.style.cssText = orb.style.cssText
  layer.replaceChildren()
  const moons = [
    [1.95, 0.56, 5.9, 0.11, 42],
    [2.45, 0.96, 2.47, 0.052, 68],
    [1.95, 0.56, 1.2, 0.041, 42],
  ].map(([a, b, t, r, sec]) => {
    const el = document.createElement('i')
    layer.append(el)
    el.style.width = el.style.height = 2 * r * R + 'px'
    return function (s: number) {
      const angle = t + (s * tau) / sec,
        x = a * Math.cos(angle),
        y = b * Math.sin(angle)
      el.style.transform =
        'translate(-50%,-50%) rotate(-.44rad) translate(' +
        x * R +
        'px,' +
        y * R +
        'px) scale(' +
        (1 + 0.13 * Math.sin(angle)) +
        ')'
      el.style.opacity = String(
        y >= 0 ? 1 : Math.min(1, Math.max(0, (Math.hypot(x, y) - 1 + r) / (2 * r))),
      )
    }
  })
  cancelAnimationFrame(frame)
  function move(now: number) {
    moons.forEach((f) => f(quiet.matches ? 0 : now * 0.001))
    if (!quiet.matches) frame = requestAnimationFrame(move)
  }
  move(performance.now())
}
const quiet = matchMedia('(prefers-reduced-motion:reduce)')
let frame: number
quiet.addEventListener('change', draw)
let redraw: number
window.addEventListener('resize', () => {
  clearTimeout(redraw)
  redraw = setTimeout(draw, 140)
})
draw()
function returnFromHub() {
  let exit
  try {
    const raw = sessionStorage.getItem('orbitHub.exit.v1')
    sessionStorage.removeItem('orbitHub.exit.v1')
    exit = JSON.parse(raw)
  } catch {
    return
  }
  if (
    !exit ||
    !Number.isFinite(exit.at) ||
    Math.abs(Date.now() - exit.at) > 30000 ||
    quiet.matches ||
    !document.body.animate ||
    location.pathname !== '/login' ||
    (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type !==
      'navigate'
  )
    return
  const ease = 'cubic-bezier(.22,.75,.25,1)'
  const sky = document.createElement('div')
  sky.style.cssText =
    'position:fixed;inset:0;pointer-events:none;background:' +
    (exit.dark
      ? 'radial-gradient(ellipse at center,#395a81,#0d203b)'
      : 'radial-gradient(ellipse at 40% 60%,#fff4ed,transparent 54%),linear-gradient(140deg,#84aff8,#dceaff 60%,#aff0fa)')
  document
    .getElementById('scene')
    .insertBefore(sky, document.getElementById('planet') as HTMLCanvasElement)
  sky.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 520, easing: ease }).finished.then(
    () => sky.remove(),
    () => sky.remove(),
  )
  for (const el of document.querySelectorAll('#planet,#satellites')) {
    const rect = el.getBoundingClientRect(),
      dx = innerWidth / 2 - rect.left - rect.width / 2,
      dy = innerHeight / 2 - rect.top - rect.height / 2
    el.animate(
      [
        { translate: dx + 'px ' + dy + 'px', scale: '.68' },
        { translate: '0px 0px', scale: '1' },
      ],
      { duration: 570, easing: ease },
    )
  }
  document.querySelector('article').animate(
    [
      { opacity: 0, transform: 'translateY(12px) scale(.98)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 370, delay: 170, fill: 'backwards', easing: ease },
  )
}
returnFromHub()
