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
          ['launchSystemCheck', '시스템 진단', '상태 확인 및 복구', systemCheckPanel],
          ['launchPortable', '통합 백업 및 복원', '암호화 파일', portablePanel],
          ['launchDatabase', '데이터베이스 관리', 'PostgreSQL', databasePanel],
        ]
      : []),
    ...(account.local ? [['changePassword', '비밀번호 변경', '', () => changePass()]] : []),
  ])
  startPageChoice()
  clockSetting()
  if (admin && account.dbOwner && appInfo) autoSetting()
  if (admin) group('로그인 연결', [['launchSso', 'DSM 로그인 연결', '', () => openSso()]])
  group(
    '업데이트',
    admin
      ? [
          [
            'checkUpdate',
            '소프트웨어 업데이트',
            appInfo?.available
              ? '새 버전 있음'
              : appInfo?.error
                ? '확인 실패'
                : '버전 및 설치 관리',
            () => openUpdate(),
          ],
          ['showChanges', '변경 내역', '', showChanges],
        ]
      : [],
  )
}
$('#settings').onclick = openSettings
const updatePolicies = [
  [
    'auto',
    '자동 설치',
    'auto-on',
    'GitHub에서 주기적으로 확인하고 새 버전을 받아 NAS 현지 시간 오전 3시에 설치합니다.',
  ],
  [
    'notify',
    '알림만',
    'auto-off',
    'GitHub에서 주기적으로 확인하고 새 버전을 알립니다. 설치는 직접 선택합니다.',
  ],
  [
    'manual',
    '수동',
    'auto-manual',
    '업데이트 확인 또는 지금 설치를 누를 때만 GitHub에 접속합니다.',
  ],
  [
    'offline',
    '오프라인',
    'auto-offline',
    'GitHub에 접속하지 않습니다. 소프트웨어 업데이트에서 서명된 .orbit 파일로 설치하세요.',
  ],
] as const
function updatePolicy(info) {
  return updatePolicies.find(([key]) => key === info?.mode) || updatePolicies[info?.auto ? 0 : 1]
}
function autoSetting() {
  make('span', 'st-title', '업데이트 방식', detail)
  const choice = make('div', 'options', null, detail)
  choice.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px'
  choice.setAttribute('role', 'group')
  choice.setAttribute('aria-label', '업데이트 방식')
  const note = make('p', 'up-note', updatePolicy(appInfo)[3], detail)
  note.setAttribute('role', 'status')
  for (const [mode, label, command, description] of updatePolicies) {
    const b = make('button', '', label, choice)
    b.type = 'button'
    b.dataset.mode = mode
    b.setAttribute('aria-pressed', String(mode === updatePolicy(appInfo)[0]))
    b.onclick = async () => {
      if (mode === updatePolicy(appInfo)[0]) return
      const cancel =
        appInfo.scheduled && mode !== 'auto'
          ? ' 기존 자동 예약은 취소됩니다. 수동·오프라인은 직접 예약도 취소합니다.'
          : ''
      if (!(await ask(label + ' 방식으로 변경할까요?', description + cancel, '변경'))) return
      const buttons = [...choice.querySelectorAll('button')]
      buttons.forEach((x) => (x.disabled = true))
      note.textContent = '저장하는 중…'
      try {
        const result = await askNas(command, note)
        if (!result?.ok) throw Error(result?.message || '응답이 없습니다. 다시 확인하세요.')
        await refreshApp((app) => app.mode === mode)
        if (appInfo?.mode !== mode)
          throw Error('설정 반영을 확인하지 못했습니다. 잠시 후 다시 열어 주세요.')
        buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
        note.textContent = description
      } catch (err) {
        note.textContent = err.message
      } finally {
        buttons.forEach((x) => (x.disabled = false))
      }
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
