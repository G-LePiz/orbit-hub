function size(v: number | null) {
  if (v == null) return '—'
  let i = 0
  while (v >= 1024 && i < 4) {
    v /= 1024
    i++
  }
  return +v.toFixed(2) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i]
}
function uptime(v: number) {
  return (
    Math.floor(v / 86400) +
    '일 ' +
    Math.floor((v / 3600) % 24) +
    '시간 ' +
    Math.floor((v / 60) % 60) +
    '분'
  )
}
if (admin) $('#ops').hidden = false
function healthScore(d: NasStatus, h, isAdmin: boolean) {
  const sensors = h?.sensors,
    events = h?.active || []
  const disks = Object.values<DiskReading>(sensors?.smart || {})
  const diskReady =
    isAdmin &&
    Object.keys(sensors?.raid || {}).length > 0 &&
    disks.length === 2 &&
    disks.every(
      (x) =>
        (x.status === 'passed' &&
          ['5', '197', '198'].every((k) => Number.isFinite(x.attrs?.[k]))) ||
        x.status === 'failed' ||
        (x.status === 'sleep' && x.last?.status === 'passed'),
    )
  const valid = (a) => a?.[1] > 0 && Number.isFinite(a[0])
  const groups = [
    ['디스크 · RAID', 30, diskReady, /^(disk|raid|smart):/],
    [
      '저장 공간',
      20,
      valid(d?.volume1) && (Number('{{volcount}}') < 2 || valid(d?.storage)),
      /^(volume1|storage)$/,
    ],
    ['CPU · 메모리', 15, Number.isFinite(d?.cpu) && valid(d?.memory), /^(cpu|memory)$/],
    ['CPU 온도', 10, isAdmin && Number.isFinite(sensors?.temp), /^temp$/],
    ['백업', 15, isAdmin && sensors?.ops?.tasks?.length, /^ops:backup$/],
    ['로그인 보안', 10, isAdmin && sensors?.ops?.security, /^ops:login$/],
  ]
  let total = 0,
    earned = 0
  const rows = groups.map(([name, weight, ready, rx], i) => {
    const alarms = events.filter((x) => rx.test(x.key) && !x.key.endsWith(':read'))
    const level = Math.max(0, ...alarms.map((x) => x.level))
    const available = !!d && !!h && (ready || (i < 4 && level > 0))
    const value = available ? weight * [1, 0.5, 0][level] : null
    if (available) {
      earned += value
      total += weight
    }
    const reason = !available
      ? !isAdmin && (i === 0 || i >= 3)
        ? '관리자 전용'
        : '수집 대기'
      : alarms.length
        ? alarms.map((x) => x.title + ' · ' + x.reason).join(' / ')
        : i === 0 && disks.some((x) => x.status === 'sleep')
          ? '절전 중 · 마지막 판정 기준'
          : '활성 경고 없음'
    return { name, weight, value, reason, level }
  })
  const risk = Math.max(0, ...events.map((x) => x.level))
  const score = total ? Math.round((earned * 100) / total) : null
  const label =
    risk === 2
      ? '위험'
      : risk
        ? '주의'
        : score == null
          ? '확인 중'
          : total < 100
            ? '일부 평가'
            : score >= 95
              ? '매우 좋음'
              : score >= 80
                ? '양호'
                : '점검 필요'
  return { rows, score, total, earned, risk, label }
}
const scoreCompact = matchMedia('(max-width:680px)')
function positionScore() {
  const host = scoreCompact.matches ? $('#sky') : $('#sky .row')
  host.append($('#scoreBtn'))
}
scoreCompact.addEventListener('change', positionScore)
positionScore()
function paintScore() {
  const btn = $('#scoreBtn')
  if (!monitoring) return
  const result = healthScore(data, report, admin)
  const { score, label, risk, total } = result
  btn.hidden = false
  btn.dataset.level = String(risk)
  btn.classList.toggle('partial', !risk && total < 100)
  btn.querySelector('circle:last-child').setAttribute('stroke-dasharray', (score ?? 0) + ' 100')
  btn.querySelector('b').textContent = score == null ? '—' : score + '점'
  btn.querySelector('strong').textContent = label
  btn.setAttribute(
    'aria-label',
    'NAS 건강 점수 ' + (score == null ? '' : score + '점 ') + label + ' · 상세 보기',
  )
  const view = $('#scoreView')
  if (!dlg.open || !view) return
  view.dataset.level = String(risk)
  view.querySelector('strong').textContent = label
  view.querySelector('h3').textContent = score == null ? '점수 계산 대기' : score + '점 / 100점'
  view.querySelector('small').textContent =
    '평가 합계 ' +
    result.earned +
    ' / ' +
    total +
    '점 · ' +
    result.rows.filter((x) => x.value !== null).length +
    '개 항목 반영'
  const rows = view.querySelector('.scoreRows')
  rows.replaceChildren()
  for (const row of result.rows) {
    const line = document.createElement('div')
    line.className = 'scoreRow'
    line.dataset.level = String(row.level)
    line.innerHTML = '<b></b><span></span><small></small>'
    line.firstChild.textContent = row.name
    line.children[1].textContent =
      row.value === null ? '제외' : row.value + ' / ' + row.weight + '점'
    line.lastChild.textContent = row.reason
    rows.append(line)
  }
  scoreGuide(view)
  view.querySelector('.scoreAlert').textContent = risk
    ? '활성 알림 ' + report.active.length + '건 · 가장 높은 경고를 우선 표시합니다.'
    : ''
}
$('#scoreBtn').onclick = () => {
  openBox(
    'NAS 건강 점수',
    '<div id="scoreView"><div class="scoreSummary"><strong></strong><h3></h3><small></small></div><div class="scoreAlert"></div><button type="button" class="scoreGuide" hidden></button><div class="scoreRows"></div><p>항목별 가장 높은 경고를 기준으로 주의는 배점의 절반, 위험은 0점으로 계산합니다. 반영된 배점 합계를 100점으로 환산합니다.</p><p>확인할 수 없는 항목은 제외합니다. Docker와 수집 경고는 상태에만 반영합니다.</p></div>',
  )
  paintScore()
  detail.scrollTop = 0
}
