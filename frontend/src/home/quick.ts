interface QuickItem {
  id: string
  label: string
  group: string
  keywords?: string
  run: () => void
}

function quickTraffic() {
  view(0)
  const panel = $('#traffic')
  panel.classList.remove('widgetOff')
  panel.scrollIntoView({ block: 'center', behavior: entryReduced.matches ? 'instant' : 'smooth' })
}

function quickCatalog() {
  const items: QuickItem[] = []
  function add(id: string, label: string, run: () => void, keywords = '', group = '바로가기') {
    items.push({ id, label, run, keywords, group })
  }
  pageTitles.forEach((name, index) =>
    add('page:' + name, name, () => view(index), name === 'Docker' ? '도커 컨테이너' : '', '메뉴'),
  )
  add('settings', '대시보드 설정', openSettings, '테마 시계 시작 화면')
  add('hub-switch', 'NAS 전환', () => showHubs(), '나스 장치 추가 주소')
  add('layout', '홈 위젯 편집', () => {
    view(0)
    $('#layoutEdit').click()
  })
  if (!viewer) add('edit', '앱 편집', edit, '주소 순서')
  if (account.local) add('password', '비밀번호 변경', () => changePass())
  if (monitoring) {
    add('cpu', 'CPU 실시간 모니터', () => showUsage(0), '프로세서 사용량')
    add('ram', '메모리 실시간 모니터', () => showUsage(1), 'ram 사용량')
    add('network', '네트워크 트래픽', quickTraffic, '다운로드 업로드 속도')
    add('alerts', '알림 센터', healthCenter)
    if (canUseMenu('timeline')) add('timeline', '이벤트 이력', showTimeline, '기록')
  }
  if (admin) {
    add('disk', '디스크 S.M.A.R.T. 진단', () => smartDetails(), '저장소 건강')
    add('backup', '백업 모니터', () => showProtection('backup'), 'hyper backup')
    add('security', '보안 모니터', () => showProtection('security'), '로그인 차단')
    add('watch', 'NAS 이상 감지 설정', healthSettings)
    add('accounts', '계정 및 로그인', () => accounts(), '사용자 권한')
    add('sso', 'DSM 로그인 연결', () => openSso(), 'sso')
    add('brand', '관리자 설정 · 회사 브랜딩', brandEditor, '로고 색상')
    add('update', '소프트웨어 업데이트', openUpdate, '버전')
    add('changes', '변경 내역', showChanges)
    if (account.dbOwner) {
      add('database', '데이터베이스 관리', databasePanel, 'postgresql db 백업 복구')
      add('notifications', '알림 발송 설정', noticeSettings, '채널 방해 금지')
    }
    for (const item of data?.containers ?? []) {
      add(
        'docker:' + item.name,
        item.name,
        () => {
          const current = data?.containers?.find((x) => x.name === item.name)
          if (current) openDockerDetail(current)
          else openBox('Docker', '<p>현재 목록에서 컨테이너를 찾을 수 없습니다.</p>')
        },
        '도커 컨테이너',
        'Docker',
      )
    }
  }
  for (const i of order) {
    add(
      'app:' + i,
      apps[i][0],
      () => {
        const url = target(i)
        if (url) window.open(url, '_blank', 'noopener,noreferrer')
        else view(2)
      },
      '앱',
      'NAS 앱',
    )
  }
  return items
}

function quickIds(key: string) {
  try {
    const ids: unknown = JSON.parse(loadPref(key) || '[]')
    if (Array.isArray(ids))
      return [...new Set(ids.filter((x): x is string => typeof x === 'string'))]
  } catch {}
  return []
}
const quickPins = quickIds('quickPins')
let quickRecent = quickIds('quickRecent')
function saveQuick(key: string, ids: string[]) {
  try {
    savePref(key, JSON.stringify(ids))
  } catch {
    const note = $('#quickNote')
    if (note) note.textContent = '저장이 제한되어 이 창에서만 적용됩니다.'
  }
}

function quickRow(parent: HTMLElement, item: QuickItem, refresh: () => void) {
  const row = make('div', 'quickRow', null, parent)
  const go = make('button', 'quickGo', null, row)
  const pin = make('button', 'quickPin', null, row)
  make('span', '', item.label, go)
  make('small', '', item.group, go)
  go.onclick = () => {
    quickRecent = [item.id, ...quickRecent.filter((id) => id !== item.id)].slice(0, 5)
    saveQuick('quickRecent', quickRecent)
    dlg.close()
    item.run()
  }
  const pinned = quickPins.includes(item.id)
  pin.dataset.key = item.id
  pin.setAttribute('aria-pressed', String(pinned))
  pin.setAttribute('aria-label', item.label + ' 즐겨찾기')
  pin.innerHTML = icon('M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z')
  pin.onclick = () => {
    if (pinned) quickPins.splice(quickPins.indexOf(item.id), 1)
    else quickPins.unshift(item.id)
    saveQuick('quickPins', quickPins)
    refresh()
    const next = Array.from(parent.querySelectorAll<HTMLButtonElement>('.quickPin')).find(
      (b) => b.dataset.key === item.id,
    )
    next?.focus({ preventScroll: true })
  }
}

function quickResults(list: HTMLElement, catalog: QuickItem[], query: string) {
  list.replaceChildren()
  const normalize = (s: string) => s.toLowerCase().replace(/[.\s_-]/g, '')
  const term = normalize(query) || query.trim()
  const shown = new Set<string>()
  function group(title: string, items: QuickItem[]) {
    const rows = items.filter((item) => !shown.has(item.id))
    if (!rows.length && !(title === '최근 실행' && items.length)) return
    const head = make('div', 'quickHeading', title, list)
    if (title === '최근 실행') {
      make('button', '', '기록 지우기', head).onclick = () => {
        quickRecent = []
        saveQuick('quickRecent', [])
        quickResults(list, catalog, query)
        $('#detail input').focus()
      }
    }
    for (const item of rows) {
      shown.add(item.id)
      quickRow(list, item, () => quickResults(list, catalog, query))
    }
  }
  const byId = new Map(catalog.map((x) => [x.id, x]))
  const resolve = (ids: string[]) => ids.map((id) => byId.get(id)).filter(Boolean)
  if (term) {
    const matches = catalog.filter(
      (x) =>
        [x.label, x.group, x.keywords || ''].some((value) => normalize(value).includes(term)) ||
        x.label.toLowerCase().includes(query.toLowerCase()),
    )
    group('검색 결과 · ' + matches.length, matches)
    if (!matches.length)
      make('p', 'quickEmpty', '일치하는 항목이 없습니다. 다른 이름으로 검색해 보세요.', list)
  } else {
    group('즐겨찾기', resolve(quickPins))
    group('최근 실행', resolve(quickRecent))
    group('빠른 실행', resolve(['cpu', 'ram', 'network', 'disk', 'backup', 'database']))
    for (const name of ['NAS 앱', '메뉴', '바로가기', 'Docker'])
      group(
        name,
        catalog.filter((x) => x.group === name),
      )
  }
  $('#quickCount').textContent = shown.size + '개 항목'
}

function openQuick() {
  if (document.querySelector('dialog[open]') || leavingHub) return
  openBox(
    '통합 검색',
    '<div id="quickPanel"><div class="quickTop"><input type="search" maxlength="100" autocomplete="off" aria-label="통합 검색" placeholder="앱, 메뉴, 기능 검색"><span id="quickCount" role="status"></span></div><small id="quickNote">별표로 이 브라우저에 즐겨찾기를 저장하세요.</small><div id="quickList"></div></div>',
  )
  const input = $('#detail input'),
    list = $('#quickList'),
    catalog = quickCatalog()
  if (admin) input.placeholder = '앱, 컨테이너, 설정 검색'
  input.oninput = () => {
    quickResults(list, catalog, input.value)
    detail.scrollTop = 0
  }
  $('#quickPanel').onkeydown = (e) => {
    if (e.isComposing) return
    const rows = Array.from(list.querySelectorAll<HTMLButtonElement>('.quickGo'))
    if (e.key === 'Enter' && e.target === input) {
      e.preventDefault()
      rows[0]?.click()
      return
    }
    if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return
    e.preventDefault()
    const index = rows.indexOf(document.activeElement as HTMLButtonElement)
    const next = index + (e.key === 'ArrowDown' ? 1 : -1)
    if (next < 0) input.focus()
    else rows[Math.min(next, rows.length - 1)]?.focus()
  }
  quickResults(list, catalog, '')
  input.focus()
}
$('#quickLaunch').innerHTML = icon('M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6')
$('#quickLaunch').onclick = openQuick
document.addEventListener('keydown', (e) => {
  if (
    (e.ctrlKey || e.metaKey) &&
    !e.altKey &&
    !e.shiftKey &&
    e.key.toLowerCase() === 'k' &&
    !e.isComposing
  ) {
    e.preventDefault()
    if (!e.repeat) openQuick()
  }
})
