const dockerUnits = { B: 1, KiB: 1024, MiB: 1048576, GiB: 1073741824 }
function projectUsage(list: ContainerInfo[]) {
  const running = list.filter((x) => x.state === 'running').length
  let cpu = null,
    memory = null
  for (const x of list) {
    const c = parseFloat(x.cpu),
      m = /^([\d.]+)\s*(B|KiB|MiB|GiB)$/.exec(x.memory || '')
    if (Number.isFinite(c)) cpu = (cpu || 0) + c
    if (m) memory = (memory || 0) + Number(m[1]) * dockerUnits[m[2]]
  }
  return { running, cpu, memory }
}
function toggleDockerProject(name: string, open: boolean) {
  if (open) openProjects.delete(name)
  else openProjects.add(name)
  table()
  const next = document.getElementById('project-' + name)
  next?.focus()
  if (!open && !entryReduced.matches)
    next?.nextElementSibling.animate(
      [
        { opacity: 0, transform: 'translateY(-8px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 240, easing: entryEase },
    )
}
function appendDockerProject(
  el: HTMLElement,
  name: string,
  list: ContainerInfo[],
  container: (x: ContainerInfo) => HTMLElement,
) {
  const { running, cpu, memory } = projectUsage(list)
  const open = openProjects.has(name)
  const group = document.createElement('div')
  group.className = 'grp' + (open ? ' open' : '')
  el.append(group)
  const head = document.createElement('button')
  head.type = 'button'
  head.id = 'project-' + name
  head.className =
    'usage project ' + (running === list.length ? 'running' : running ? 'partial' : 'exited')
  const issues = list.filter(dockerIssue).length
  if (issues) head.classList.add('dkIssue')
  head.setAttribute('aria-expanded', String(open))
  for (const value of [
    name,
    issues
      ? '확인 ' + issues + '개'
      : running === list.length
        ? '실행 중'
        : running
          ? running + '/' + list.length + ' 실행'
          : '중지',
    cpu === null ? '—' : cpu.toFixed(2) + '%',
    memory === null
      ? '—'
      : memory >= dockerUnits.GiB
        ? (memory / dockerUnits.GiB).toFixed(2) + 'GiB'
        : (memory / dockerUnits.MiB).toFixed(1) + 'MiB',
  ]) {
    const cell = document.createElement('span')
    cell.textContent = value
    head.append(cell)
  }
  const count = document.createElement('em')
  count.textContent = String(list.length)
  const label = document.createElement('b')
  label.textContent = name
  label.title = name
  head.firstElementChild.replaceChildren(label, count)
  head.onclick = () => toggleDockerProject(name, open)
  group.append(head)
  if (open) {
    const kids = document.createElement('div')
    kids.className = 'kids'
    group.append(kids)
    for (const x of list) kids.append(container(x))
  }
}
const openProjects = new Set()
let renderedDocker = ''
function dockerSnapshot(all: boolean) {
  const alerts = report?.active
    ?.filter((a) => a.key.startsWith('app:'))
    .map((a) => [a.key, a.reason])
  return JSON.stringify([all, clock24(), data?.measured, data?.containers, alerts])
}

function syncDocker() {
  if (!admin || $('#docker').hidden) return
  const all = $('#more').hidden
  const snapshot = dockerSnapshot(all)
  if (snapshot !== renderedDocker) table(all, snapshot)
}

function table(all = $('#more').hidden, snapshot = dockerSnapshot(all)) {
  renderedDocker = snapshot
  const el = $('#rows'),
    items = data?.containers
  const focused = el.contains(document.activeElement)
    ? (document.activeElement as HTMLElement).id
    : ''
  el.replaceChildren()
  $('#dockerBrowse').hidden = !all || !items
  if (!items) {
    dockerRows.clear()
    el.textContent = 'Docker 상태를 기다리는 중입니다. DSM 수집이 지연되면 이전 값은 숨깁니다.'
    return
  }
  const list = all ? dockerSelection(items) : null
  const meta = document.createElement('small')
  meta.textContent =
    (all
      ? ''
      : '실행 중 ' +
        items.filter((a) => a.state === 'running').length +
        ' / 전체 ' +
        items.length +
        '　·　') +
    clockText(new Date(data.measured * 1000), true) +
    ' 기준'
  el.append(meta)
  if (list) dockerResult(el, list)
  if (!items.length && !list) el.append('등록된 컨테이너가 없습니다.')
  if (!(list ?? items).length) return
  function row(values: string[], kind: string, header = false) {
    const r = document.createElement(header ? 'div' : 'button')
    r.className = 'usage ' + kind
    for (const value of values) {
      const cell = document.createElement('span')
      cell.textContent = value
      r.append(cell)
    }
    return r
  }
  const grouped = !list && items.some((x) => x.project)
  el.append(row([grouped ? '프로젝트' : '컨테이너', '상태', 'CPU', '메모리'], 'labels', true))
  const container = (x: ContainerInfo) => {
    const state = dockerIssue(x) ? '확인 필요' : dockerLabels[x.state] || '미확인'
    const r = row([x.name, state, x.cpu ?? '—', x.memory ?? '—'], x.state)
    r.firstElementChild.setAttribute('title', x.name)
    bindDockerRow(r, x)
    dockerMotion(r, x, dockerRows.get(x.name))
    return r
  }
  if (list) {
    for (const [i, x] of list.entries()) {
      const button = container(x)
      if (dockerSort && i < 5 && projectUsage([x])[dockerSort] != null)
        button.dataset.rank = String(i + 1)
      el.append(button)
    }
  } else groupedDocker(el, items, all, container)
  dockerRows = new Map(items.map((x) => [x.name, x]))
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true })
}
function groupedDocker(
  el: HTMLElement,
  items: ContainerInfo[],
  all: boolean,
  container: (x: ContainerInfo) => HTMLElement,
) {
  const groups = new Map<string, ContainerInfo[]>(),
    single: ContainerInfo[] = []
  for (const x of items) {
    if (!x.project) {
      single.push(x)
      continue
    }
    if (!groups.has(x.project)) groups.set(x.project, [])
    groups.get(x.project).push(x)
  }
  let left = all ? items.length : 5
  for (const [name, list] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (left-- <= 0) return
    appendDockerProject(el, name, list, container)
  }
  for (const item of single.slice(0, left)) el.append(container(item))
}
