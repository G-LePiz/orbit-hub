function describeFileSso(body: HTMLElement, info) {
  make(
    'p',
    info.ready ? 'sso-done' : 'up-note',
    info.ready
      ? 'DSM 계정 로그인이 연결되어 있습니다.'
      : '설정 파일은 있지만 연결 정보가 부족해 DSM 로그인을 쓸 수 없습니다.',
    body,
  )
  for (const [name, value] of [
    ['SSO 서버', info.sso],
    ['애플리케이션 ID', info.id],
    ['리디렉션 URI', info.callback],
  ]) {
    const row = make('div', 'sso-row', null, body)
    make('span', '', name, row)
    make('b', '', value || '—', row)
  }
  make(
    'p',
    'up-note',
    'NAS의 설정 파일(web/oidc.json)로 연결한 것이라 여기서는 보기만 합니다. 바꾸려면 그 파일을 수정하세요. 비밀 키는 표시하지 않습니다.',
    body,
  )
}
function renderLoginEvents(box: HTMLElement, events) {
  box.innerHTML = '<p>최근 100건 · 로그인 및 계정 변경</p>'
  for (const item of events) {
    const row = document.createElement('div')
    row.className = 'audit'
    row.textContent =
      new Date(item.at * 1000).toLocaleString('ko-KR') +
      ' · ' +
      item.source +
      '\n' +
      item.name +
      '  ·  ' +
      item.result
    box.append(row)
  }
  if (!events.length) box.append('기록이 없습니다.')
}
function renderLoginModes(box: HTMLElement, modes, owner) {
  box.innerHTML =
    '<form><label><input type="checkbox" id="useDsm"> DSM 계정</label><label><input type="checkbox" id="useLocal"> Orbit Hub 계정</label><p>로그인 방식을 끄면 해당 세션이 종료됩니다. DSM 로그인을 끄려면 먼저 자체 관리자가 로그인한 기록이 필요합니다.</p><button class="save">설정 저장</button></form>'
  const d = $('#useDsm'),
    l = $('#useLocal')
  d.checked = modes.dsm
  l.checked = modes.local
  if (!owner) {
    l.disabled = true
    d.disabled = modes.dsm
    box.querySelector('button').disabled = modes.dsm
    box.querySelector('p').textContent =
      'DSM 최고 관리자가 설정합니다. 자체 관리자는 DSM 로그인을 다시 켤 수 있습니다.'
  }
  box.querySelector('form').onsubmit = async (e) => {
    e.preventDefault()
    if (
      ((!d.checked && modes.dsm) || (!l.checked && modes.local)) &&
      !(await ask(
        '로그인 방식을 끌까요?',
        '해당 로그인 방식의 모든 세션이 종료됩니다.',
        '끄기',
        true,
      ))
    )
      return
    try {
      const v = await accountPost('accounts/modes', { dsm: d.checked, local: l.checked })
      if (v.reload) location.replace('/login')
      else accounts('modes', '저장했습니다.')
    } catch (err) {
      accountError(err.message)
    }
  }
}
function renderMembers(box: HTMLElement, users, owner) {
  if (users.length) make('span', 'st-title', '자체 계정 ' + users.length + '개', box)
  const card = make('div', 'st-card', null, box)
  for (const u of users) {
    const b = make('button', 'st-row acctUser', null, card)
    b.type = 'button'
    b.disabled = !owner && u.role === 'admin'
    make('span', 'acct-face', u.name.slice(0, 1).toUpperCase(), b)
    const who = make('span', 'acct-who', null, b)
    make('b', '', u.name, who)
    make('small', '', roleLabel[u.role], who)
    const state = !u.active ? '비활성' : u.reset ? '첫 로그인 대기' : '활성'
    make('em', 'acct-state' + (u.active && !u.reset ? ' on' : ''), state, b)
    make('i', '', '›', b)
    b.onclick = () => editAccount(u, owner)
  }
  if (!users.length) {
    card.remove()
    make('p', 'st-foot', '등록된 자체 계정이 없습니다.', box)
  }
  const add = make('button', 'acct-add', '＋ 자체 계정 추가', box)
  add.type = 'button'
  add.onclick = () => editAccount(null, owner)
  make('p', 'st-foot', 'DSM 계정은 Synology에서 관리합니다.', box)
}
function showSsoInstructions(body: HTMLElement, info) {
  const steps = make('ol', 'sso-steps', null, body)
  for (const step of [
    'DSM 패키지 센터에서 SSO Server를 설치합니다.',
    'SSO Server에서 OIDC 서비스를 켜고, 서버 URL을 아래 DSM 주소와 같게 합니다.',
    '애플리케이션을 OIDC로 추가하고, 리디렉션 URI에 아래 주소를 붙여 넣습니다.',
    '발급된 애플리케이션 ID와 비밀 키를 아래에 입력합니다.',
  ])
    make('li', '', step, steps)
  const copyRow = make('div', 'sso-copy', null, body)
  make('code', '', info.callback, copyRow)
  const copy = make('button', '', '복사', copyRow)
  copy.type = 'button'
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(info.callback)
      copy.textContent = '복사됨'
    } catch {
      getSelection().selectAllChildren(copyRow.firstChild)
    }
  }
}
async function accountPost(url: string, payload: object = {}) {
  const r = await fetch('/api/' + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (r.status === 401) {
    expired()
    throw Error('다시 로그인하세요.')
  }
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => ({}))).error || '저장할 수 없습니다. 권한과 설정을 확인하세요.',
    )
  return r.status === 204 ? {} : r.json()
}
function acctBox(title, body) {
  openBox(title, '<div id="acct">' + body + '<div id="acctError" role="alert"></div></div>')
  detail.scrollTop = 0
}
// Connects DSM sign-in without editing files: what to do in DSM, then three values to paste.
async function openSso(note = '') {
  acctBox('DSM 로그인 연결', '<div id="ssoBody">불러오는 중…</div>')
  const body = $('#ssoBody')
  let info
  try {
    info = await accountPost('sso', { action: 'get' })
  } catch (err) {
    body.textContent = ''
    accountError(err.message)
    return
  }
  if (!body.isConnected) return
  body.textContent = ''
  if (info.source === 'file') return describeFileSso(body, info)
  if (note) make('p', 'sso-done', note, body)
  else if (info.source) make('p', 'sso-done', 'DSM 계정 로그인이 연결되어 있습니다.', body)
  showSsoInstructions(body, info)
  const form = make('form', '', null, body)
  const field = (label, value, attrs = {}) => {
    const l = make('label', '', label, form),
      input = make('input', '', null, l)
    input.value = value
    input.autocomplete = 'off'
    input.spellcheck = false
    Object.assign(input, attrs)
    return input
  }
  const url = field('DSM 주소', info.sso, {
    required: true,
    maxLength: 200,
    placeholder: 'https://이름.synology.me:5001',
  })
  const app = field('애플리케이션 ID', info.id, { required: true, maxLength: 128 })
  const secret = field('애플리케이션 비밀 키', '', {
    type: 'password',
    autocomplete: 'new-password',
    required: !info.source,
    maxLength: 256,
    placeholder: info.source ? '저장됨 · 바꿀 때만 입력' : '',
  })
  const boss = field('소유자 DSM 아이디', info.owner, { required: true, maxLength: 64 })
  const others = field('함께 로그인할 DSM 아이디 (선택, 쉼표로 구분)', info.users.join(', '), {
    maxLength: 1000,
  })
  const saveButton = make('button', 'save', '연결 확인 후 저장', form)
  form.onsubmit = async (e) => {
    e.preventDefault()
    saveButton.disabled = true
    accountError('')
    try {
      await accountPost('sso', {
        action: 'save',
        sso: url.value,
        id: app.value,
        secret: secret.value,
        owner: boss.value,
        users: others.value
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
      })
      openSso('저장했습니다. 로그아웃한 뒤 DSM 계정 버튼으로 로그인해 확인하세요.')
    } catch (err) {
      accountError(err.message)
      saveButton.disabled = false
    }
  }
  if (info.source) {
    const off = make('button', 'sso-off', '연결 해제', body)
    off.type = 'button'
    off.onclick = async () => {
      if (
        !(await ask(
          'DSM 로그인 연결을 해제할까요?',
          'DSM 계정 로그인이 꺼지고 저장한 비밀 키를 지웁니다.',
          '해제',
          true,
        ))
      )
        return
      try {
        await accountPost('sso', { action: 'remove' })
        openSso('연결을 해제했습니다.')
      } catch (err) {
        accountError(err.message)
      }
    }
  }
}
function changePass() {
  acctBox(
    '비밀번호 변경',
    '<form><p>변경 후 모든 기기에서 다시 로그인합니다. 현재 비밀번호를 잘못 입력해도 이 기기에서 로그아웃됩니다.</p><label>현재 비밀번호<input type="password" required autocomplete="current-password" maxlength="128"></label><label>새 비밀번호<input type="password" required autocomplete="new-password" minlength="8" maxlength="128"></label><label>새 비밀번호 확인<input type="password" required autocomplete="new-password" minlength="8" maxlength="128"></label><small>8~128자 · 서로 다른 문자 5개 이상</small><button class="save">변경 후 로그아웃</button></form>',
  )
  $('#acct form').onsubmit = async (e) => {
    e.preventDefault()
    const [a, b, again] = (e.target as HTMLFormElement).querySelectorAll('input')
    if (b.value !== again.value) {
      accountError('새 비밀번호가 일치하지 않습니다.')
      again.focus()
      return
    }
    try {
      await accountPost('password', { password: a.value, new: b.value })
      beginSignOut()
      location.replace('/login')
    } catch (err) {
      accountError(err.message)
    }
  }
}
async function accounts(tab = 'users', note = '') {
  if (!admin) return
  const names = ['users', 'modes', 'events']
  // Switching tabs keeps the window as it is; only the first opening shows "loading".
  const open = dlg.open && !!$('#acct .acctTabs')
  const before = open
    ? [...detail.querySelectorAll<HTMLButtonElement>('.acctTabs button')].findIndex(
        (b) => b.getAttribute('aria-pressed') === 'true',
      )
    : -1
  if (!open) acctBox('계정 및 로그인', '불러오는 중…')
  else {
    detail
      .querySelectorAll<HTMLButtonElement>('.acctTabs button')
      .forEach((b, i) => b.setAttribute('aria-pressed', String(names[i] === tab)))
    $('#acctError').textContent = ''
  }
  try {
    const { users, events, modes, owner } = await accountPost('accounts/list')
    if (!dlg.open || !$('#acct')) return
    const tabs = ['users', 'modes', 'events']
    if (!open)
      acctBox(
        '계정 및 로그인',
        '<div class="acctTabs">' +
          ['자체 계정', '로그인 방식', '로그인 이력']
            .map((s, i) => '<button aria-pressed="' + (tabs[i] === tab) + '">' + s + '</button>')
            .join('') +
          '</div><div id="acctBody"></div>',
      )
    // A later click may have moved on while this answer was on its way.
    else if (
      detail.querySelector('.acctTabs [aria-pressed=true]') !==
      detail.querySelectorAll<HTMLButtonElement>('.acctTabs button')[tabs.indexOf(tab)]
    )
      return
    detail
      .querySelectorAll<HTMLButtonElement>('.acctTabs button')
      .forEach((b, i) => (b.onclick = () => accounts(tabs[i])))
    const old = $('#acctBody'),
      box = old.cloneNode(false) as HTMLElement
    old.replaceWith(box)
    detail.scrollTop = 0
    box.className = before > names.indexOf(tab) ? 'slide back' : 'slide'
    if (tab === 'events') {
      renderLoginEvents(box, events)
    } else if (tab === 'modes') {
      renderLoginModes(box, modes, owner)
    } else {
      renderMembers(box, users, owner)
    }
    if (note) {
      const ok = document.createElement('p')
      ok.textContent = note
      box.prepend(ok)
    }
  } catch (err) {
    accountError(err.message)
  }
}
function editAccount(u, owner) {
  const ids = [0, 1, 3, 5, 6, 7, 8]
  acctBox(
    u ? '자체 계정 편집' : '자체 계정 추가',
    '<form><label>아이디<input id="memberName" type="text" required minlength="3" maxlength="40" pattern="[a-z0-9][a-z0-9._\\-]{2,39}" autocomplete="off" placeholder="영문 소문자, 숫자, 점, 밑줄, 하이픈"></label>' +
      '<label>권한 <select id="access" aria-label="권한"><option value="user">일반 사용자</option><option value="viewer">조회 전용</option>' +
      (owner ? '<option value="admin">관리자</option>' : '') +
      '</select></label><p id="roleHelp"></p>' +
      '<label><input type="checkbox" id="enabled"> 계정 활성화</label><div id="grants">앱 바로가기<div class="appChoices">' +
      ids
        .map((i) => '<label><input type="checkbox" value="' + i + '"> ' + apps[i][0] + '</label>')
        .join('') +
      '</div><small>앱 자체 권한은 DSM에서 설정합니다.</small></div>' +
      '<label>' +
      (u ? '비밀번호 초기화 (선택)' : '임시 비밀번호') +
      '<input type="password" id="tempPass" minlength="8" maxlength="128" autocomplete="new-password" placeholder="' +
      (u ? '비워 두면 기존 비밀번호 유지' : '8~128자') +
      '"></label><small>8~128자 · 서로 다른 문자 5개 이상 · 첫 로그인 시 변경</small>' +
      '<p>저장 시 이 계정의 기존 세션이 종료됩니다.</p><button class="save">저장</button> <button type="button" class="link" onclick="accounts()">취소</button></form>',
  )
  const name = $('#memberName'),
    role = $('#access'),
    pw = $('#tempPass')
  name.value = u?.name || ''
  name.readOnly = !!u
  pw.required = !u
  role.value = u?.role || 'user'
  $('#enabled').checked = u?.active ?? true
  role.onchange = () => {
    $('#grants').hidden = role.value === 'admin'
    $('#roleHelp').textContent = {
      user: '허용된 앱 사용 및 개인 배치 편집',
      viewer: 'NAS 상태와 네트워크 조회 및 허용된 앱 사용 · 편집 불가',
      admin: '전체 모니터링, 모든 앱, 브랜딩 및 일반 계정 관리',
    }[role.value]
  }
  role.dispatchEvent(new Event('change'))
  orbitPicker(role)
  const checks = [...detail.querySelectorAll<HTMLInputElement>('#grants input')]
  checks.forEach((x) => (x.checked = u?.apps.includes(+x.value) ?? false))
  $('#acct form').onsubmit = async (e) => {
    e.preventDefault()
    const save = (e.target as HTMLFormElement).querySelector<HTMLButtonElement>('.save')
    save.disabled = true
    try {
      await accountPost('accounts/save', {
        name: name.value,
        role: role.value,
        password: pw.value,
        apps: checks.filter((x) => x.checked).map((x) => +x.value),
        active: $('#enabled').checked,
        version: u?.version || 0,
      })
      accounts('users', '저장했습니다.')
    } catch (err) {
      accountError(err.message)
      save.disabled = false
    }
  }
}
