type SystemFinding = {
  label: string
  value: string
  level: 'ok' | 'warn' | 'info'
  hint?: string
  action?: 'backup' | 'check' | 'tls' | ''
}
type SystemReport = { at: number; rows: SystemFinding[]; fresh: boolean }
async function systemRequest(action: 'status' | 'tls') {
  const response = await fetch('/api/system-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
    signal: AbortSignal.timeout(15000),
  })
  if (response.status === 401) expired()
  if (response.status === 503)
    throw Error(
      'PostgreSQL에 연결할 수 없습니다. Container Manager에서 postgres 상태를 확인하세요.',
    )
  if (!response.ok) throw Error('소유자 로그인과 서버 상태를 확인하세요.')
  return response.json()
}
async function systemBackup(note: HTMLElement) {
  await accountPost('database', { action: 'manual' })
  for (let i = 0; i < 30 && note.isConnected && dlg.open; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    const state = await accountPost('database', { action: 'list' })
    if (!state.busy) {
      if (state.error || !state.files?.length)
        throw Error('백업을 확인하지 못했습니다. 저장 공간과 권한을 확인하세요.')
      return '새 백업을 만들었습니다.'
    }
  }
  return '데이터베이스 관리에서 백업 진행 상태를 확인하세요.'
}
function systemCheckPanel() {
  if (!account.dbOwner) return
  openBox('시스템 진단', '<div id="sysCheck"></div>')
  const root = $('#sysCheck')
  const bar = make('div', 'sysBar', null, root)
  const summary = make('div', '', null, bar)
  const title = make('b', '', '진단 중…', summary)
  const date = make('small', '', null, summary)
  const refresh = make('button', 'link', '다시 검사', bar)
  const note = make('p', 'sysNote', '', root)
  note.setAttribute('role', 'status')
  const body = make('div', 'sysBody', null, root)
  let certificate: SystemFinding | undefined
  const active = () => dlg.open && root.isConnected
  function busy(value: boolean) {
    root.setAttribute('aria-busy', String(value))
    root.querySelectorAll('button').forEach((b) => (b.disabled = value))
  }
  async function scan() {
    busy(true)
    try {
      const report: SystemReport = await systemRequest('status')
      if (!active()) return
      const rows = [
        ...report.rows,
        certificate ??
          ({
            label: 'HTTPS 인증서',
            value: '직접 확인',
            level: 'info',
            action: 'tls',
            hint: '대시보드 주소로 연결해 만료일을 확인합니다.',
          } as SystemFinding),
      ]
      const warnings = rows.filter((r) => r.level === 'warn').length
      title.textContent = warnings ? '확인할 항목 ' + warnings + '개' : '검사한 항목에 경고 없음'
      bar.classList.toggle('warn', warnings > 0)
      date.textContent = new Date(report.at * 1000).toLocaleTimeString('ko-KR') + ' 기준'
      body.replaceChildren()
      systemRows(body, rows, report.fresh, run)
    } catch (error) {
      title.textContent = '검사 실패'
      date.textContent = ''
      body.replaceChildren()
      note.textContent = error.message
    } finally {
      busy(false)
    }
  }
  async function run(action: SystemFinding['action']) {
    if (!action || !active()) return
    const backup = action === 'backup'
    if (
      action !== 'tls' &&
      !(await ask(
        backup ? '새 백업을 만들까요?' : '업데이트 정보를 갱신할까요?',
        backup
          ? 'PostgreSQL의 현재 데이터를 백업합니다. 기존 보관 기간 정책이 적용됩니다.'
          : 'GitHub에서 배포 정보를 다시 받아 서명을 검증합니다. 설정된 자동 설치 정책은 유지됩니다.',
        backup ? '백업 만들기' : '연결 확인',
      ))
    )
      return
    if (!active()) return
    busy(true)
    note.textContent = backup ? '백업 중…' : '연결 확인 중…'
    try {
      if (action === 'tls') {
        certificate = { ...(await systemRequest('tls')).item, action: 'tls' }
        note.textContent = '인증서 결과는 1분간 유지됩니다.'
      } else if (backup) note.textContent = await systemBackup(note)
      else {
        const result = await askNas('check', note)
        note.textContent = result?.message || 'Agent의 응답을 확인하지 못했습니다.'
        if (result?.ok) await new Promise((resolve) => setTimeout(resolve, 1500))
      }
      if (active()) await scan()
    } catch (error) {
      note.textContent = error.message
    } finally {
      busy(false)
    }
  }
  refresh.onclick = () => {
    note.textContent = ''
    certificate = undefined
    void scan()
  }
  void scan()
}
function systemRows(
  body: HTMLElement,
  rows: SystemFinding[],
  fresh: boolean,
  run: (action: SystemFinding['action']) => Promise<void>,
) {
  const paths = make('details', 'sysPaths', null)
  make('summary', '', '설치 및 저장 경로', paths)
  for (const row of rows) {
    const folder = row.value.startsWith('/')
    if (folder && row.level === 'warn') paths.open = true
    const line = make('div', 'sysLine ' + row.level, null, folder ? paths : body)
    const label = make('b', '', row.label, line)
    if (row.level === 'warn') label.setAttribute('aria-label', row.label + ' 주의')
    make('span', '', row.value, line)
    if (row.hint) make('small', '', row.hint, line)
    const action = row.action
    if (!action) continue
    if (action === 'backup' && !fresh) {
      make('small', '', '백업하려면 다시 로그인한 뒤 30분 이내에 실행하세요.', line)
      continue
    }
    const button = make(
      'button',
      'link',
      { backup: '백업 만들기', check: '연결 확인', tls: '인증서 검사' }[action],
      line,
    )
    button.onclick = () => void run(action)
  }
  if (paths.children.length > 1) body.append(paths)
}
