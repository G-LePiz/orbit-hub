type DockerSort = 'cpu' | 'memory' | ''
let dockerFilter = 0,
  dockerSort: DockerSort = ''
const dockerFind = $('#dockerFind') as HTMLInputElement
const dockerLabels: Record<string, string> = {
  running: '실행 중',
  exited: '중지',
  created: '생성됨',
  paused: '일시 정지',
  restarting: '재시작 중',
  dead: '오류',
  removing: '삭제 중',
}
function dockerAlert(name: string): string {
  return report?.active?.find((a) => a.key === 'app:' + name)?.reason || ''
}
function dockerIssue(x: ContainerInfo) {
  return Boolean(
    dockerAlert(x.name) ||
    ['dead', 'restarting'].includes(x.state) ||
    x.oom ||
    (x.check === 'unhealthy' && x.failures >= 3),
  )
}
const dockerFilters = [
  { name: '전체', matches: (_x: ContainerInfo) => true },
  { name: '실행 중', matches: (x: ContainerInfo) => x.state === 'running' },
  { name: '중지', matches: (x: ContainerInfo) => x.state === 'exited' },
  { name: '확인 필요', matches: dockerIssue },
]
for (const [index, filter] of dockerFilters.entries()) {
  const button = document.createElement('button')
  button.textContent = filter.name
  button.append(document.createElement('b'))
  button.onclick = () => {
    if (index === 0) return resetDocker()
    dockerFilter = index === dockerFilter ? 0 : index
    table()
  }
  $('#dockerFilter').append(button)
}
dockerFind.oninput = () => table()
for (const b of $('#dkSort').querySelectorAll('button')) {
  b.onclick = () => {
    dockerSort = dockerSort === b.dataset.sort ? '' : (b.dataset.sort as DockerSort)
    table()
  }
}
function dockerSelection(items: ContainerInfo[]) {
  const total = projectUsage(items)
  const buttons = $('#dockerFilter').querySelectorAll('button')
  for (const [i, b] of buttons.entries()) {
    b.setAttribute('aria-pressed', String(dockerFilter === i))
    const count = items.filter(dockerFilters[i].matches).length
    b.lastElementChild.textContent = String(count)
    b.classList.toggle('dkAttention', i === 3 && count > 0)
  }
  for (const button of $('#dkSort').querySelectorAll('button')) {
    const cpu = button.dataset.sort === 'cpu'
    const value = cpu ? total.cpu : total.memory
    const label = cpu ? 'CPU' : '메모리'
    const active = dockerSort === button.dataset.sort
    button.setAttribute('aria-pressed', String(active))
    button.title = active ? '정렬 해제' : label + ' 사용량 높은 순'
    button.setAttribute(
      'aria-label',
      label +
        ' 합계 ' +
        (value == null ? '미수신' : cpu ? value.toFixed(1) + '%' : size(value)) +
        ' · ' +
        button.title,
    )
    button.textContent =
      label +
      ' ' +
      (value == null ? '—' : cpu ? value.toFixed(1) + '%' : size(value)) +
      (active ? ' ↓' : ' ↕')
  }
  const q = dockerFind.value.trim().toLowerCase()
  if (!q && !dockerSort && !dockerFilter) return null
  const selected = items.filter(
    (x) =>
      dockerFilters[dockerFilter].matches(x) &&
      [x.name, x.project, x.image].some((v) => v?.toLowerCase().includes(q)),
  )
  if (dockerSort) {
    const weights = new Map(selected.map((x) => [x, projectUsage([x])[dockerSort] ?? -1]))
    selected.sort((a, b) => weights.get(b) - weights.get(a) || a.name.localeCompare(b.name))
  }
  return selected
}
function resetDocker() {
  dockerFilter = 0
  dockerSort = ''
  dockerFind.value = ''
  table()
  $('#dockerFilter button').focus({ preventScroll: true })
}
function dockerResult(el: HTMLElement, list: ContainerInfo[]) {
  const line = make('div', 'dkResult', null, el)
  make(
    'span',
    '',
    list.length
      ? list.length + '개 컨테이너' + (dockerSort ? ' · 사용량 높은 순' : '')
      : '조건에 맞는 컨테이너가 없습니다.',
    line,
  )
  const reset = make('button', 'link', '초기화', line)
  reset.id = 'dkClear'
  reset.onclick = resetDocker
}
function bindDockerRow(row: HTMLElement, x: ContainerInfo) {
  row.id = 'dkRow-' + x.name
  row.setAttribute('aria-label', x.name + ' · ' + row.children[1].textContent + ' 상세 보기')
  row.onclick = () => openDockerDetail(x)
  if (dockerIssue(x)) {
    row.classList.add('dkIssue')
    row.title = dockerAlert(x.name)
  }
}
