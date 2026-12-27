function renderManagedProjects(list: HTMLElement, s, add) {
  const imageStates = {
    available: '업데이트 있음',
    current: '최신 이미지',
    fixed: '고정 버전',
    local: '직접 만든 이미지',
    unknown: '업데이트 확인 못 함',
  }
  for (const p of s.projects || []) {
    const actions = []
    if (p.images === 'available') actions.push(['업데이트', () => projectImages(p, 'update')])
    if (p.backup) actions.push(['이전 버전', () => projectImages(p, 'rollback')])
    if (p.present && !p.containers) actions.push(['추가', () => projectUp(p.name)])
    if (p.present || p.containers) actions.push(['삭제', () => projectAsk(p.name)])
    const image = imageStates[p.images]
      ? ' · ' +
        imageStates[p.images] +
        (p.images === 'available' ? ' (이미지 ' + p.new.length + '개)' : '')
      : ''
    add(
      p.name,
      (p.containers
        ? '컨테이너 ' + p.containers + '개 · 실행 ' + p.running + '개'
        : '올라가 있지 않음') + image,
      p.allowed,
      actions,
    )
  }
  if (s.projects?.length) {
    const check = document.createElement('button')
    check.className = 'link'
    check.textContent = '새 이미지 지금 확인'
    check.disabled = !s.agent || !s.fresh
    check.onclick = () => controlWork('새 이미지 확인', 'images', {}, 180)
    list.append(check)
  }
  if (!s.projects?.length)
    list.textContent = '프로젝트가 없습니다. 설치 작업을 다시 실행했는지 확인하세요.'
}
function renderManagedTasks(list: HTMLElement, s, add) {
  const results = { Success: '성공', Running: '실행 중', 'Not Available': '기록 없음' }
  for (const t of s.tasks || [])
    add(
      t.name + (t.state === 'enabled' ? '' : ' · 꺼짐'),
      '최근 결과 ' +
        (results[t.status] || '실패 (' + t.status + ')') +
        (t.last
          ? ' · ' + (isNaN(Date.parse(t.last)) ? t.last : new Date(t.last).toLocaleString('ko-KR'))
          : '') +
        (t.next && t.next !== 'N/A' && t.state === 'enabled' ? ' · 다음 ' + t.next : ''),
      t.allowed,
      [['지금 실행', () => controlRun('task', '실행', t.name, { task: t.id })]],
    )
  if (!s.tasks?.length)
    list.textContent = '작업 목록이 없습니다. 설치 작업을 다시 실행했는지 확인하세요.'
}
// Container control: only shown to the owner, and only once the NAS agent is installed.
const controlButton = $('#control')
async function controlCall(action, extra = {}) {
  const r = await fetch('/api/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...extra }),
    signal: AbortSignal.timeout(15000),
  })
  if (r.status === 401) {
    expired()
    throw Error('다시 로그인하세요.')
  }
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => ({}))).error ||
        '처리할 수 없습니다. 잠시 후 다시 시도하세요. (오류 ' + r.status + ')',
    )
  return r.json()
}
if (admin)
  controlCall('state')
    .then(() => {
      controlButton.hidden = false
    })
    .catch(() => {})
let controlTab = 'projects'
controlButton.onclick = () => {
  openBox(
    'NAS 관리',
    '<div class="options" id="ctlTabs" role="group" aria-label="관리 대상"><button data-tab="projects">프로젝트</button><button data-tab="containers">컨테이너</button><button data-tab="tasks">작업 스케줄러</button></div><p id="ctlNote"></p><p id="ctlMsg" role="status"></p><div id="ctlList">불러오는 중…</div><pre id="ctlLog" hidden style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;max-height:45vh;overflow:auto"></pre>',
  )
  document.querySelectorAll<HTMLButtonElement>('#ctlTabs button').forEach(
    (b) =>
      (b.onclick = () => {
        controlTab = b.dataset.tab
        $('#ctlMsg').textContent = ''
        $('#ctlLog').hidden = true
        controlPaint()
      }),
  )
  controlPaint()
}
async function controlPaint() {
  const list = $('#ctlList')
  if (!list) return
  const tab = controlTab
  document
    .querySelectorAll<HTMLButtonElement>('#ctlTabs button')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)))
  let s
  try {
    s = await controlCall('state')
  } catch (err) {
    if (list.isConnected) list.textContent = err.message
    return
  }
  if (!list.isConnected || tab !== controlTab) return
  list.dataset.device = s.deviceId ?? ''
  $('#ctlNote').textContent = !s.agent
    ? 'NAS Agent의 응답이 없습니다. Container Manager에서 orbit-hub-agent를 확인하세요.'
    : !s.fresh
      ? '실행은 로그인 후 30분 안에만 가능합니다. 로그아웃한 뒤 다시 로그인하세요.'
      : 'NAS에서 허용한 항목만 실행할 수 있습니다.'
  if (s.agent && typeof s.deviceId === 'string' && /^[0-9a-f]{32}$/.test(s.deviceId)) {
    const info = make(
      'small',
      'dim',
      '로컬 NAS · Agent 연결됨 · ' + s.deviceId.slice(0, 8),
      $('#ctlNote'),
    )
    info.style.display = 'block'
  }
  list.replaceChildren()
  const add = (title, detail, allowed, actions) => {
    const row = document.createElement('div')
    row.className = 'row ctlRow'
    const text = document.createElement('span'),
      name = document.createElement('b'),
      tools = document.createElement('span')
    name.textContent = title
    text.append(name)
    tools.className = 'ctlTools' + (tab === 'tasks' ? ' wide' : '')
    if (detail) {
      const small = document.createElement('small')
      small.textContent = detail
      small.style.display = 'block'
      text.append(small)
    }
    if (!allowed) tools.textContent = '보기만'
    else
      for (const action of actions) {
        if (!action) {
          tools.append(document.createElement('span'))
          continue
        }
        const [label, run] = action,
          b = document.createElement('button')
        b.className = 'link'
        b.textContent = label
        b.disabled = !s.agent || !s.fresh
        b.onclick = run
        tools.append(b)
      }
    row.append(text, tools)
    list.append(row)
  }
  if (tab === 'tasks') {
    renderManagedTasks(list, s, add)
    return
  }
  if (tab === 'projects') {
    renderManagedProjects(list, s, add)
    return
  }
  const states = {
    running: '실행 중',
    exited: '중지',
    paused: '일시 정지',
    restarting: '재시작 중',
    created: '생성됨',
    dead: '오류',
  }
  for (const c of s.containers) {
    const actions =
      c.state === 'running'
        ? [
            ['restart', '재시작'],
            ['stop', '중지'],
            ['logs', '로그'],
          ]
        : [['start', '시작'], null, ['logs', '로그']]
    add(
      c.name + ' · ' + (states[c.state] || c.state),
      '',
      c.allowed,
      actions.map((a) => a && [a[1], () => controlRun(a[0], a[1], c.name, { name: c.name })]),
    )
  }
}
// Sends one request and waits for the NAS to answer it.
async function controlSend(command, target, seconds = 60) {
  const deviceId = $('#ctlList')?.dataset.device || undefined
  const { id } = await controlCall('run', { command, ...target, deviceId }),
    msg = $('#ctlMsg')
  for (const end = Date.now() + seconds * 1000; Date.now() < end && msg.isConnected;) {
    await new Promise((done) => setTimeout(done, 1500))
    const r = await controlCall('result', { id })
    if (!r.pending) return r
  }
  return null
}
function controlShow(r) {
  const msg = $('#ctlMsg'),
    log = $('#ctlLog')
  if (!msg) return
  msg.textContent = r ? r.message : '아직 결과가 없습니다. 잠시 후 목록을 다시 확인하세요.'
  if (r?.log != null) {
    log.textContent = r.log || '기록된 로그가 없습니다.'
    log.hidden = false
    log.scrollTop = log.scrollHeight
  }
}
async function controlWork(label: string, command: string, target, seconds?: number) {
  const list = $('#ctlList'),
    msg = $('#ctlMsg')
  list
    .querySelectorAll<HTMLButtonElement | HTMLInputElement>('button,input')
    .forEach((b) => (b.disabled = true))
  $('#ctlLog').hidden = true
  msg.textContent = label + ' 요청 중…'
  try {
    controlShow(await controlSend(command, target, seconds))
  } catch (err) {
    msg.textContent = err.message
  }
  return controlPaint()
}
async function controlRun(action, label, name, target) {
  if (
    action !== 'logs' &&
    !(await ask(
      label + '할까요?',
      name + (action === 'task' ? ' 작업을 ' : ' 컨테이너를 ') + label + '합니다.',
      label,
      action === 'stop',
    ))
  )
    return
  return controlWork(name + ' ' + label, action, target)
}
async function projectUp(name) {
  if (await ask('프로젝트를 추가할까요?', name + ' 프로젝트를 추가합니다.', '추가'))
    return controlWork(
      name + ' 추가 (몇 분 걸릴 수 있음)',
      'project',
      { project: name, op: 'up' },
      900,
    )
}
// An update keeps the old image for a way back, but not the old data: say so before doing it.
async function projectImages(p, op) {
  const name = p.name,
    list = $('#ctlList')
  $('#ctlMsg').textContent = ''
  $('#ctlLog').hidden = true
  const put = (tag, text, parent = list) => {
    const el = document.createElement(tag)
    el.textContent = text
    el.style.overflowWrap = 'anywhere'
    parent.append(el)
    return el
  }
  if (op === 'rollback') {
    if (
      await ask(
        '이전 버전으로 되돌릴까요?',
        name +
          ' 프로젝트를 업데이트 전 이미지로 다시 실행합니다. 그동안 바뀐 데이터는 그대로입니다.',
        '되돌리기',
        true,
      )
    )
      return controlWork(name + ' 되돌리기', 'project', { project: name, op, confirm: name }, 600)
    return
  }
  list.replaceChildren()
  put('h3', '"' + name + '" 업데이트')
  put('p', '새 이미지: ' + p.new.join(', '))
  put(
    'p',
    '서비스가 잠시 멈춥니다. 새 버전이 정상 실행되지 않으면 이전 이미지로 되돌립니다. 새 버전이 데이터를 바꾼 뒤에는 이미지를 되돌려도 데이터는 돌아오지 않습니다.',
  )
  const label = put('label', ''),
    box = document.createElement('input')
  box.type = 'checkbox'
  label.style.display = 'block'
  label.append(box, ' 데이터 백업을 확인했습니다')
  const row = put('div', ''),
    back = put('button', '취소', row),
    go = put('button', '업데이트', row)
  row.className = 'ask-actions'
  go.className = 'main'
  go.disabled = true
  back.onclick = () => controlPaint()
  box.onchange = () => {
    go.disabled = !box.checked
  }
  go.onclick = () =>
    controlWork(
      name + ' 업데이트 (몇 분 걸릴 수 있음)',
      'project',
      { project: name, op, confirm: name },
      900,
    )
}
async function projectAsk(name) {
  const list = $('#ctlList'),
    msg = $('#ctlMsg')
  list.querySelectorAll('button').forEach((b) => (b.disabled = true))
  $('#ctlLog').hidden = true
  msg.textContent = '삭제 대상을 확인하는 중…'
  let r
  try {
    r = await controlSend('project', { project: name, op: 'plan' })
  } catch (err) {
    msg.textContent = err.message
    return controlPaint()
  }
  if (!list.isConnected || controlTab !== 'projects') return
  if (!r?.plan) {
    controlShow(r)
    return controlPaint()
  }
  msg.textContent = ''
  const plan = r.plan
  // Names and paths come from the NAS; insert them as text only.
  const put = (tag, text, parent = list) => {
    const el = document.createElement(tag)
    el.textContent = text
    el.style.overflowWrap = 'anywhere'
    parent.append(el)
    return el
  }
  list.replaceChildren()
  put('h3', '"' + name + '" 프로젝트 삭제')
  put(
    'p',
    '컨테이너와 네트워크는 항상 삭제됩니다. 아래는 체크한 항목만 지우며, 지운 것은 되돌릴 수 없습니다.',
  )
  const boxes = {}
  for (const [key, title, items] of [
    ['volumes', 'Docker 볼륨', plan.volumes],
    ['data', '데이터 폴더', plan.data],
    ['images', '이미지', plan.images],
    ['files', 'compose 파일과 설정', plan.files],
  ]) {
    const label = put('label', ''),
      box = document.createElement('input')
    label.style.display = 'block'
    label.style.margin = '12px 0 2px'
    box.type = 'checkbox'
    box.disabled = !items.length
    boxes[key] = box
    label.append(box, ' ' + title + (items.length ? '' : ' (없음)'))
    if (items.length) {
      const small = put('small', items.join('\n'))
      small.style.cssText += ';display:block;white-space:pre-wrap;margin-left:26px'
    }
  }
  put(
    'p',
    'compose 파일을 지우면 대시보드에서 다시 추가할 수 없습니다. 다른 컨테이너가 쓰는 이미지와 볼륨은 남습니다.',
  )
  if (plan.kept.length)
    put('small', '지우지 않는 연결 경로:\n' + plan.kept.join('\n')).style.cssText +=
      ';display:block;white-space:pre-wrap'
  put('p', '확인을 위해 프로젝트 이름을 입력하세요.')
  const input = put('input', ''),
    row = put('div', ''),
    go = put('button', '삭제', row),
    back = put('button', '취소', row)
  input.setAttribute('aria-label', '프로젝트 이름')
  input.placeholder = name
  input.autocomplete = 'off'
  input.autocapitalize = 'none'
  input.style.cssText =
    'width:100%;padding:11px;border:1px solid var(--line);border-radius:12px;cursor:text'
  row.className = 'row'
  row.style.marginTop = '12px'
  go.className = 'save'
  go.disabled = true
  back.className = 'link'
  back.onclick = () => controlPaint()
  input.oninput = () => {
    go.disabled = input.value !== name
  }
  go.onclick = () => {
    const options = {}
    for (const key in boxes) options[key] = boxes[key].checked
    controlWork(
      name + ' 삭제',
      'project',
      { project: name, op: 'delete', confirm: name, options },
      600,
    )
  }
}

if (monitoring) {
  bell.hidden = false
  bell.innerHTML = icon('M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3zM10 20q2 3 4 0') + '<b></b>'
  bell.onclick = healthCenter
}
let dsmInfo = null
const dsmName = () => dsmInfo?.version || '7.4'
