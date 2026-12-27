function scoreGuide(view: Element) {
  const target = view.querySelector<HTMLButtonElement>('.scoreGuide')
  const first = alarmList().find((x) => x.key !== 'offline')
  target.hidden = !first
  if (!first) return
  target.textContent = '먼저 확인할 알림 · ' + first.title + ' ›'
  target.onclick = () => noteDetail(first, true)
}
function guideLink(parent: Element, label: string, run: () => void) {
  const button = make('button', 'link', label + ' ›', parent)
  button.type = 'button'
  button.onclick = run
}
function refreshGuide() {
  const box = detail.querySelector<HTMLElement>('.healthDetail')
  if (!dlg.open || !box?.dataset.alert) return
  const alert = alarmList().find((x) => String(x.id) === box.dataset.alert)
  const panel = box.querySelector<HTMLElement>('.diagnosis')
  if (!alert || downSince) {
    panel.replaceChildren()
    panel.hidden = true
    box.querySelector('b').textContent = downSince
      ? '연결 지연으로 최신 상태를 확인할 수 없습니다.'
      : '이전 알림입니다. 현재 상태는 알림 센터에서 확인하세요.'
    delete panel.dataset.signature
    return
  }
  box.querySelector('p').textContent = alert.reason
  box.querySelector('b').textContent = alert.advice
  const ctx: GuideContext = {
    admin,
    status: data,
    tasks: admin ? report?.sensors?.ops?.tasks : undefined,
    events: report?.events || [],
  }
  const plan = diagnosticPlan(alert, ctx)
  if (!plan) return
  const count = recentIncidents(alert, ctx)
  const signature = JSON.stringify([
    plan.check,
    plan.evidence,
    plan.related?.name,
    plan.action?.[0],
    count,
  ])
  if (panel.dataset.signature === signature) return
  panel.dataset.signature = signature
  panel.hidden = false
  panel.replaceChildren()
  make('h4', '', '점검 가이드', panel)
  if (count > 1)
    make('div', 'guideCount', '보관된 알림 기준 · 최근 24시간 ' + count + '회 발생', panel)
  if (plan.evidence) make('div', 'guideFact', plan.evidence, panel)
  make('div', 'guideCheck', plan.check, panel)
  if (plan.related) make('small', '', '측정 시각이 다를 수 있어 순위는 참고용입니다.', panel)
  if (plan.action || plan.related) {
    const links = make('div', 'guideLinks', null, panel)
    if (plan.action) guideLink(links, ...plan.action)
    if (plan.related) guideLink(links, '컨테이너 상태', () => openDockerDetail(plan.related))
  }
}
