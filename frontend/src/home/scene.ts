function renderSeasonMarks({ compact, moving, sec, s, amp, g, w, h, dark, pal }) {
  const marks = compact
    ? [
        [0.59, 0.19, 7, -0.65],
        [0.68, 0.65, 5, 0.5],
        [0.94, 0.19, 5, -0.3],
      ]
    : [
        [0.43, 0.67, 6, 0.52],
        [0.56, 0.24, 9, -0.65],
        [0.69, 0.53, 6, 1.1],
        [0.74, 0.16, 4, 0.3],
        [0.94, 0.28, 8, 0.64],
        [0.97, 0.72, 5, -0.5],
      ]
  const count = moving ? Math.ceil(marks.length * [0, 0.7, 1.45, 2.4][intensity]) : marks.length
  for (let j = 0; j < count; j++) {
    const [x, y, size, angle] = marks[j % marks.length],
      speed = 0.65 + size * 0.055
    const phase =
      (y + Math.floor(j / marks.length) * 0.38 + sec * (s === 1 ? 0.026 : 0.043) * speed * amp) % 1
    const dx = (j >= marks.length ? -0.045 : 0) + 0.024 * amp * Math.sin(sec * 0.56 + j * 3)
    g.save()
    g.translate((x + dx) * w, moving ? (s === 1 ? 1 - phase : phase) * (h + 24) - 12 : y * h)
    g.rotate(angle + amp * (s === 3 ? sec * 0.22 : Math.sin(j + sec * 0.83) * 0.95))
    g.scale(size, size)
    g.globalAlpha = dark ? 0.52 : 0.58
    g.fillStyle = dark ? pal[0] : pal[1]
    g.strokeStyle = dark ? '#e3f4ff' : pal[2]
    g.lineWidth = 0.105
    g.lineCap = 'round'
    if (s === 0) {
      g.beginPath()
      g.moveTo(0, 1)
      g.bezierCurveTo(-1.1, 0.16, -0.63, -1.45, -0.05, -0.66)
      g.bezierCurveTo(0.43, -1.45, 1.04, -0.06, 0, 1)
      g.fill()
    } else if (s === 1) {
      g.fillStyle = '#ffffff'
      g.beginPath()
      g.arc(0, 0, 0.52, 0, 7)
      g.fill()
      g.beginPath()
      g.arc(0, 0, 1.12, 0, 7)
      g.globalAlpha = 0.25
      g.fill()
    } else if (s === 2) {
      g.beginPath()
      g.moveTo(0, 1)
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI * 0.72 + i * Math.PI * 0.16,
          r = i % 2 ? 0.42 : 1
        g.lineTo(Math.sin(a) * r, -Math.cos(a) * r)
      }
      g.closePath()
      g.fill()
      g.beginPath()
      g.moveTo(0, 0.44)
      g.lineTo(0, 1.38)
      g.stroke()
    } else {
      for (let k = 0; k < 6; k++) {
        g.rotate(Math.PI / 3)
        g.beginPath()
        g.moveTo(0, 0)
        g.lineTo(0, 1)
        g.moveTo(-0.24, 0.56)
        g.lineTo(0, 0.77)
        g.lineTo(0.24, 0.56)
        g.stroke()
      }
    }
    g.restore()
  }
  g.globalAlpha = 1
}
const seasons = ['봄', '여름', '가을', '겨울'],
  times = ['아침', '낮', '노을', '밤']
let manual = null,
  last = ''
try {
  const s = JSON.parse(loadPref('orbitQuietScene'))
  if (Array.isArray(s) && s.length === 2 && s.every((x) => Number.isInteger(x) && x >= 0 && x < 4))
    manual = s
} catch {}
function nowScene() {
  const n = new Date(),
    h = n.getHours()
  return [
    Math.floor(((n.getMonth() + 10) % 12) / 3),
    h < 5 || h >= 20 ? 3 : h < 9 ? 0 : h < 17 ? 1 : 2,
  ]
}
const motionPref = matchMedia('(prefers-reduced-motion: reduce)')
let intensity = Number(loadPref('skyMotion') ?? 2),
  skyTimer,
  skyVisible = true
if (![0, 1, 2, 3].includes(intensity)) intensity = 2
function motionMenu() {
  $('#motionLevels').innerHTML = ['끄기', '잔잔하게', '기본', '풍부하게']
    .map(
      (n, i) =>
        '<button aria-pressed="' +
        (intensity === i) +
        '" onclick="setSkyMotion(' +
        i +
        ')">' +
        n +
        '</button>',
    )
    .join('')
  $('#motionInfo').textContent = motionPref.matches
    ? '기기의 동작 줄이기 설정에 따라 정지합니다.'
    : '모바일에서는 효과를 줄이고 다른 탭에서는 멈춥니다.'
}
function setSkyMotion(i) {
  intensity = i
  try {
    savePref('skyMotion', String(i))
  } catch {}
  motionMenu()
  sky()
}
motionPref.addEventListener('change', sky)
document.addEventListener('visibilitychange', sky)
new IntersectionObserver(([entry]) => {
  skyVisible = entry.isIntersecting
  sky()
}).observe($('#sky'))
function sky() {
  clearTimeout(skyTimer)
  const [s, t] = manual || nowScene(),
    dark = document.body.classList.contains('dark')
  last = s + '-' + t
  $('#land span').textContent =
    seasons[s] + ' · ' + times[t] + '　' + (manual ? '미리보기' : '자동')
  const c = $('canvas'),
    w = c.offsetWidth,
    h = c.offsetHeight
  if (!w || !h) return
  const scale = Math.min(2, devicePixelRatio || 1)
  if (c.width !== Math.floor(w * scale) || c.height !== Math.floor(h * scale)) {
    c.width = w * scale
    c.height = h * scale
  }
  const g = c.getContext('2d')
  g.setTransform(scale, 0, 0, scale, 0, 0)
  g.clearRect(0, 0, w, h)
  const compact = w < 600,
    pal = [
      ['#f6b8ce', '#e990ae', '#b55c87'],
      ['#8edcef', '#68bccf', '#4289bd'],
      ['#f8cc92', '#e49a54', '#b46936'],
      ['#b0cef8', '#88afeb', '#517ec1'],
    ][s]
  function glow(x, y, r, color, a) {
    const v = g.createRadialGradient(x, y, 0, x, y, r)
    v.addColorStop(0, color)
    v.addColorStop(1, color + '00')
    g.globalAlpha = a
    g.fillStyle = v
    g.fillRect(0, 0, w, h)
  }
  const moving = intensity && !motionPref.matches && skyVisible && !document.hidden
  const sec = moving ? performance.now() / 1000 : 0,
    amp = moving ? [0, 0.55, 1, 1.35][intensity] : 0
  const drift = amp * Math.sin(sec * 0.24),
    pulse = amp * Math.sin(sec * 0.41)
  if (moving) skyTimer = setTimeout(sky, compact ? 90 : 55)
  glow(
    (0.82 + 0.036 * drift) * w,
    h * 0.24,
    w * 0.63,
    pal[0],
    (dark ? 0.16 : 0.46) * (1 + 0.12 * pulse),
  )
  glow(
    (0.56 + 0.06 * drift) * w,
    h * 0.05,
    w * 0.35,
    ['#ffe6bc', '#b8e1ff', '#ff9961', '#6b82c1'][t],
    (dark ? 0.12 : 0.26) * (1 + 0.24 * pulse),
  )
  if (t === 0) glow((0.55 + 0.1 * drift) * w, h * 0.74, w * 0.32, '#ffffff', 0.11 + 0.03 * pulse)
  if (t === 3) {
    for (let j = 0; j < (compact ? 8 : 22); j++) {
      g.globalAlpha = 0.44 + 0.24 * amp * Math.sin(j * 5 + sec * (1 + (j % 3) * 0.22))
      g.fillStyle = dark ? '#effaff' : '#637cb3'
      g.beginPath()
      g.arc(
        w * ((compact ? 0.56 : 0.35) + (compact ? 0.43 : 0.64) * ((j * 0.618) % 1)),
        h * (0.08 + 0.68 * ((j * 0.317) % 1)),
        j % 3 ? 0.85 : 1.4,
        0,
        7,
      )
      g.fill()
    }
    const trail = (sec % 37) - 13
    if (moving && trail > 0 && trail < 1.7) {
      g.globalAlpha = 0.46 * Math.sin((trail / 1.7) * Math.PI)
      g.strokeStyle = dark ? '#fff' : '#88a6df'
      g.beginPath()
      g.moveTo(w * (0.77 - 0.15 * trail), h * (0.12 + 0.35 * trail))
      g.lineTo(w * (0.82 - 0.15 * trail), h * (0.01 + 0.35 * trail))
      g.stroke()
    }
  }
  glow(0.88 * w, h * 0.95, w * 0.3, pal[1], dark ? 0.13 : 0.16)
  g.save()
  g.scale(w, h)
  g.translate(0.015 * drift, 0.029 * pulse)
  for (let j = 0; j < 3; j++) {
    const v = g.createLinearGradient(0.21, 0, 1, 0)
    v.addColorStop(0, '#ffffff00')
    v.addColorStop(0.6, j === 1 ? pal[1] : '#ffffff')
    v.addColorStop(1, '#ffffff00')
    g.fillStyle = v
    g.globalAlpha = (dark ? 0.36 : 1) * [0.5, 0.12, 0.48][j]
    g.beginPath()
    g.moveTo(0.18, 1)
    g.bezierCurveTo(0.58, 0.99, 0.59, 0.12 + j * 0.28, 1.06, 0.64 - j * 0.18)
    g.lineTo(1.08, 0.79 - j * 0.1)
    g.bezierCurveTo(0.72, 0.01 + j * 0.41, 0.57, 1.12, 0.18, 1)
    g.fill()
  }
  g.restore()
  renderSeasonMarks({ compact, moving, sec, s, amp, g, w, h, dark, pal })
}
setInterval(() => {
  if (!manual && nowScene().join('-') !== last) sky()
}, 30000)
function choose(a, b) {
  manual = a === null ? null : [a, b]
  try {
    savePref('orbitQuietScene', JSON.stringify(manual))
  } catch {}
  sky()
  refresh()
}
function refresh() {
  const [s, t] = manual || nowScene()
  $('#choices').innerHTML = [seasons, times]
    .map(
      (values, j) =>
        '<div class="options">' +
        values
          .map(
            (v, i) =>
              '<button aria-pressed="' +
              (i === [s, t][j]) +
              '" onclick="choose(' +
              (j ? s : i) +
              ',' +
              (j ? i : t) +
              ')">' +
              v +
              '</button>',
          )
          .join('') +
        '</div>',
    )
    .join('')
  $('#automatic').setAttribute('aria-pressed', String(!manual))
  $('#sceneState').textContent =
    (manual ? '미리보기' : '자동') + ' · ' + seasons[s] + ' ' + times[t]
}
$('#land').onclick = () => {
  openBox(
    '배경 설정',
    '<p id="sceneState"></p><button id="automatic" onclick="choose(null)">기기 시간에 맞춰 자동 변경</button><div id="choices"></div><small>한국의 사계절과 기기 시각 기준입니다.<br>05시 아침 · 09시 낮 · 17시 노을 · 20시 밤</small><h3>배경 애니메이션</h3><div class="options" id="motionLevels"></div><small id="motionInfo"></small><br><button class="save" onclick="dlg.close()">완료</button>',
  )
  refresh()
  motionMenu()
}
$('#device').onclick = () =>
  openBox(
    'Synology {{model}}',
    '<div class="product"></div>' +
      lines([
        ['모델', '{{model}}'],
        ['운영체제', 'DSM ' + dsmName()],
        ['NAS 연결', '' + (data ? '연결됨' : '대기 중') + ''],
      ]) +
      '',
  )
new ResizeObserver(sky).observe($('#sky'))
