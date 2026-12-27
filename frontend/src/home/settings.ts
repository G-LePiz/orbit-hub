const pageTitles = admin
  ? ['홈', '앱', 'Docker', '통계', '서비스']
  : canUseMenu('statistics')
    ? ['홈', '앱', '통계']
    : ['홈', '앱']
function preferredPage() {
  const index = pageTitles.indexOf(loadPref('startPage'))
  return Number.isInteger(index) && pageTitles[index] ? index : 0
}
function view(i) {
  if (!pageTitles[i]) return
  settleAll()
  servicePage.show(admin && i === 4)
  $('#ops').hidden = !admin || i !== 0
  historyPanel.hidden = !monitoring || i !== (admin ? 3 : 2)
  if (!historyPanel.hidden) refreshStatistics()
  allApps = i === 1
  render()
  $('nav').style.setProperty('--pos', i)
  document.querySelectorAll('nav button').forEach((b, j) => b.classList.toggle('active', i === j))
  ;(admin ? ['overview', 'launcher', 'docker'] : ['overview', 'launcher']).forEach(
    (id, j) => ($('#' + id).hidden = !!i && i !== j),
  )
  $('#traffic').hidden = !monitoring || !!i
  $('.columns').style.display = i ? 'block' : 'grid'
  homeWidgets.setHome(i === 0)
  $('#more').hidden = !!i
  if (i === 0 && monitoring && data) plot()
  if (admin && (i === 0 || i === 2)) table(i === 2)
  scrollTo(0, 0)
  if (dashboardReady) {
    showDashboard(false)
    if (!entryReduced.matches) {
      const target =
        i === 0
          ? $('#overview')
          : i === 1
            ? $('#launcher')
            : !historyPanel.hidden
              ? historyPanel
              : i === 4
                ? $('#services')
                : $('#docker')
      target.animate?.(
        [
          { opacity: 0.65, transform: 'translateY(5px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 210, easing: 'ease-out' },
      )
    }
  }
}
pageTitles.forEach((n, i) => {
  const b = document.createElement('button')
  b.textContent = n
  b.onclick = () => view(i)
  $('nav').append(b)
})
$('nav').style.setProperty('--tabs', String($('nav').children.length))
view(location.hash === '#alerts' ? 0 : preferredPage())
$('#more').onclick = () => view(2)
const make = <T extends keyof HTMLElementTagNameMap>(
  tag: T,
  cls: string,
  text: string | number | null,
  parent?: Element,
) => {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text != null) el.textContent = String(text)
  if (parent) parent.append(el)
  return el
}
// The brand mark, reused for the settings header.
const brandMark = () => {
  const mark = $('.brand svg')?.cloneNode(true) as SVGElement
  mark?.removeAttribute('id')
  return mark
}
function openSettings() {
  openBox('대시보드 설정', '')
  const installed = appInfo?.current || '{{version}}'
  const head = make('div', 'st-head', null, detail),
    mark = brandMark()
  if (mark) head.append(mark)
  const title = make('div', '', null, head)
  make('b', '', 'Orbit Hub', title)
  make('small', '', '버전 ' + shortVer(installed) + ' · NAS Dashboard', title)
  if (admin && appInfo)
    make(
      'span',
      'st-pill' + (appInfo.available ? ' new' : ''),
      appInfo.available ? '새 버전 ' + shortVer(appInfo.latest) : '최신',
      head,
    )
  const facts = make('div', 'st-facts', null, detail)
  for (const [k, v] of [
    ['장치', '{{model}}'],
    ['시스템', 'DSM ' + dsmName()],
    ['NAS 연결', data ? '연결됨' : '대기 중'],
    ['외부 접속', location.protocol === 'https:' ? 'HTTPS' : '로컬'],
  ]) {
    const box = make('div', '', null, facts)
    make('small', '', k, box)
    make('b', '', v, box)
  }
  const group = (name, rows) => {
    if (!rows.length) return
    make('span', 'st-title', name, detail)
    const card = make('div', 'st-card', null, detail)
    for (const [id, label, hint, run] of rows) {
      const row = make('button', 'st-row', null, card)
      row.type = 'button'
      row.id = id
      make('b', '', label, row)
      if (hint) make('small', '', hint, row)
      make('i', '', '›', row)
      row.onclick = run
    }
  }
  group('설정', [
    [
      'hubDirectory',
      'NAS 전환',
      hubs.links.length ? hubs.links.length + 1 + '대' : 'NAS 추가',
      showHubs,
    ],
    ...(touchLayout.matches || installRequest || standaloneMode
      ? [['installHub', '홈 화면 앱', standaloneMode ? '사용 중' : '설치 안내', showInstall]]
      : []),
    ...(viewer ? [] : [['editApps', '앱 편집', '', () => edit()]]),
    ...(admin
      ? [
          ['launchHealth', 'NAS 이상 감지 설정', '', () => healthSettings()],
          ['launchBrand', '관리자 설정 · 회사 브랜딩', '', () => brandEditor()],
          ['launchAccounts', '계정 및 로그인', '', () => accounts()],
        ]
      : []),
    ...(account.dbOwner
      ? [
          ['launchNotices', '알림 발송 설정', '채널 · 방해 금지', noticeSettings],
          ['launchDatabase', '데이터베이스 관리', 'PostgreSQL', databasePanel],
        ]
      : []),
    ...(account.local ? [['changePassword', '비밀번호 변경', '', () => changePass()]] : []),
  ])
  startPageChoice()
  clockSetting()
  if (admin && appInfo) autoSetting()
  if (admin) group('로그인 연결', [['launchSso', 'DSM 로그인 연결', '', () => openSso()]])
  group(
    '업데이트',
    admin
      ? [
          [
            'checkUpdate',
            '소프트웨어 업데이트',
            appInfo?.available ? '새 버전 있음' : '자동으로 확인합니다',
            () => openUpdate(),
          ],
          ['showChanges', '변경 내역', '', showChanges],
        ]
      : [],
  )
}
$('#settings').onclick = openSettings
function autoSetting() {
  make('span', 'st-title', '자동 업데이트', detail)
  const choice = make('div', 'options', null, detail)
  choice.setAttribute('role', 'group')
  choice.setAttribute('aria-label', '자동 업데이트')
  const note = make('p', 'up-note', null, detail)
  note.setAttribute('role', 'status')
  const say = (on) =>
    on ? '새 버전을 미리 받아 두고 새벽 3시에 설치합니다.' : '새 버전이 나오면 알려만 드립니다.'
  note.textContent = say(appInfo.auto)
  for (const [on, label] of [
    [true, '켜기'],
    [false, '끄기'],
  ] as const) {
    const b = make('button', '', label, choice)
    b.type = 'button'
    b.dataset.auto = String(on)
    b.setAttribute('aria-pressed', String(on === !!appInfo.auto))
    b.onclick = async () => {
      const buttons = [...choice.querySelectorAll('button')]
      buttons.forEach((x) => (x.disabled = true))
      note.textContent = '저장하는 중…'
      try {
        const r = await askNas(on ? 'auto-on' : 'auto-off', note)
        if (r?.ok) {
          await refreshApp((app) => app.auto === on)
          buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
          note.textContent = say(on)
        } else note.textContent = r ? r.message : '응답이 없습니다. 잠시 후 다시 확인하세요.'
      } catch (err) {
        note.textContent = err.message
      }
      buttons.forEach((x) => (x.disabled = false))
    }
  }
}
function clockSetting() {
  make('span', 'st-title', '시간 표시', detail)
  const choice = make('div', 'options', null, detail)
  choice.setAttribute('role', 'group')
  choice.setAttribute('aria-label', '시간 표시')
  for (const [value, label] of [
    ['12', '12시간 (오후 1:30)'],
    ['24', '24시간 (13:30)'],
  ]) {
    const b = make('button', '', label, choice)
    b.type = 'button'
    b.dataset.clock = value
    b.setAttribute('aria-pressed', String((value === '24') === clock24()))
    b.onclick = () => {
      try {
        localStorage.setItem('orbitHub.clock', value)
      } catch {}
      choice
        .querySelectorAll('button')
        .forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
      tick()
      if (data) {
        update()
        table()
      }
    }
  }
}
