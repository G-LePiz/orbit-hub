interface DiagnosticAlert {
  id: number | string
  key: string
  title: string
  reason: string
  level: number
  time: number
  start?: number
}
interface GuideContext {
  status: NasStatus | null
  admin: boolean
  tasks?: { name: string; status: string }[]
  events: DiagnosticAlert[]
}
interface GuidePlan {
  check: string
  evidence?: string
  action?: [string, () => void]
  related?: ContainerInfo
}
function latestContainers(status: NasStatus | null) {
  if (!status?.measured) return []
  const age = status.time - status.measured
  return age >= -5 && age <= 150 ? status.containers || [] : []
}

function usageGuide(metric: 'cpu' | 'memory', ctx: GuideContext): GuidePlan {
  const cpu = metric === 'cpu'
  const plan: GuidePlan = {
    check: cpu
      ? '5분 그래프에서 부하가 이어지는지 확인하고 백업이나 색인 작업 시간과 비교하세요.'
      : '5분 그래프에서 사용량이 계속 늘어나는지 확인하고 최근 시작한 작업과 비교하세요.',
    action: ['실시간 모니터', () => showUsage(cpu ? 0 : 1, 300)],
  }
  if (!ctx.admin) return plan
  let highest = 0
  for (const row of latestContainers(ctx.status)) {
    if (row.state !== 'running') continue
    const value = projectUsage([row])[metric]
    if (Number.isFinite(value) && value > highest) {
      highest = value
      plan.related = row
    }
  }
  if (plan.related) {
    const at = clockText(new Date(ctx.status.measured * 1000), true)
    plan.evidence =
      at +
      ' · Docker ' +
      (cpu ? 'CPU' : '메모리') +
      ' 사용량 1위 · ' +
      plan.related.name +
      ' ' +
      plan.related[metric]
  }
  return plan
}

function containerCheck(reason: string) {
  if (reason.includes('메모리 부족') || reason.includes('메모리 제한'))
    return '컨테이너의 메모리 한도와 사용량 추이를 비교하고 작업이 몰린 시간을 확인하세요.'
  if (reason.includes('상태 검사'))
    return '상태 검사 대상 포트와 경로를 확인하고 응답 지연이나 연결 실패 기록을 찾아보세요.'
  if (reason.includes('재시작'))
    return '재시작 직전 로그에서 종료 코드와 의존 서비스의 연결 오류를 확인하세요.'
  if (reason.includes('비정상 종료'))
    return '종료 코드가 기록된 시각의 로그와 직전에 변경한 설정을 대조하세요.'
  if (reason.includes('CPU')) return '컨테이너의 CPU 추이와 예약 작업 실행 시간을 비교하세요.'
  return '배포나 예약 중지 시간과 겹치는지, 필수 감시 대상의 이름이 바뀌었는지 확인하세요.'
}
function smartCheck(alert: DiagnosticAlert) {
  if (alert.key.endsWith(':read'))
    return '절전 상태와 최근 수신 시각을 확인하세요. 값이 없으면 디스크 상태를 판단하기 어렵습니다.'
  if (alert.key.endsWith(':199'))
    return 'CRC 오류는 데이터 전송 중 감지됩니다. 연결 오류가 같은 디스크에서 반복되는지 확인하세요.'
  if (alert.key.endsWith(':test'))
    return '자체 검사 결과에서 실패한 시각과 같은 시간대의 디스크 오류를 대조하세요.'
  if (alert.key.endsWith(':187') || alert.reason.includes('복구 불가'))
    return '드라이브가 복구하지 못한 오류입니다. 최근 백업의 성공 시각과 영향을 받은 파일을 확인하세요.'
  if (alert.reason.includes('보류'))
    return '읽기가 불안정해 재검사를 기다리는 섹터가 있습니다. 다음 진단에서 보류 수가 늘어나는지 확인하세요.'
  if (alert.reason.includes('재할당'))
    return '예비 영역으로 대체된 섹터가 있습니다. 이후 진단에서도 수치가 증가하는지 확인하세요.'
  return '드라이브 상태 판정과 최근 자체 검사 결과를 함께 확인하세요.'
}
function backupGuide(ctx: GuideContext): GuidePlan {
  const issues = ctx.tasks?.filter((t) => t.status !== '성공') || []
  const task = issues.find((t) => t.status === '실패') || issues[0]
  const check =
    task?.status === '지연'
      ? '마지막 성공 시각과 다음 예약 시간을 비교하고 누락된 실행 기록을 확인하세요.'
      : task
        ? 'Hyper Backup 작업 로그에서 대상 연결, 쓰기 권한과 남은 공간을 확인하세요.'
        : '작업 목록과 최근 결과가 수집되었는지 먼저 확인하세요.'
  return {
    check,
    evidence: task
      ? task.name +
        ' · ' +
        task.status +
        (issues.length > 1 ? ' 외 ' + (issues.length - 1) + '건' : '')
      : undefined,
    action: ['백업 모니터', () => showProtection('backup')],
  }
}
function adminGuide(alert: DiagnosticAlert, ctx: GuideContext): GuidePlan | null {
  const key = alert.key
  if (key.startsWith('app:')) {
    const row = latestContainers(ctx.status).find((x) => x.name === key.slice(4))
    return {
      check: containerCheck(alert.reason),
      action: row ? ['컨테이너 상태', () => openDockerDetail(row)] : undefined,
    }
  }
  if (key === 'ops:backup') return backupGuide(ctx)
  if (key.startsWith('ops:service:'))
    return {
      check: key.startsWith('ops:service:tls:')
        ? '알림 시점의 만료 안내와 현재 인증서 만료일을 비교하세요.'
        : '최근 응답 코드와 장애 시작 시각을 확인하고 같은 시간대에 다른 서비스도 실패했는지 비교하세요.',
      action: [
        '서비스 모니터',
        () => {
          dlg.close()
          view(4)
        },
      ],
    }
  if (key === 'ops:login')
    return {
      check: '로그인 방식과 실패 시각을 대조하고 본인이 시도한 시간과 일치하는지 확인하세요.',
      action: ['보안 모니터', () => showProtection('security')],
    }
  return null
}
function diagnosticPlan(alert: DiagnosticAlert, ctx: GuideContext): GuidePlan | null {
  if (!alert.level) return null
  const key = alert.key
  if (key === 'cpu' || key === 'memory') return usageGuide(key, ctx)
  if (key === 'volume1' || key === 'storage') {
    const pair = ctx.status?.[key]
    return {
      check: '저장 공간 추이에서 최근 증가량과 소진 예측을 확인하고 백업 일정과 비교하세요.',
      evidence:
        pair?.[1] > 0 && pair[0] >= 0 && pair[0] <= pair[1]
          ? '남은 공간 ' + size(pair[1] - pair[0]) + ' / 전체 ' + size(pair[1])
          : undefined,
      action: ['저장 공간 추이', () => void showVolume(key === 'volume1' ? 2 : 3)],
    }
  }
  if (key.startsWith('smart:'))
    return {
      check: smartCheck(alert),
      action: ctx.admin ? ['디스크 상세 진단', () => smartDetails(key.split(':')[1])] : undefined,
    }
  if (key === 'temp')
    return {
      check: '같은 시간대에 CPU 부하가 높았는지 확인하고 작업 종료 후 온도 변화를 살펴보세요.',
      action: ['CPU 모니터', () => showUsage(0)],
    }
  return ctx.admin ? adminGuide(alert, ctx) : null
}
// 단계가 바뀌어도 최초 감지 시각이 같으면 하나의 사건으로 셉니다.
function recentIncidents(alert: DiagnosticAlert, ctx: GuideContext) {
  const now = ctx.status?.time
  if (!now) return 0
  const starts = new Set<number>()
  for (const item of [...ctx.events, alert]) {
    const start = item.start || item.time
    if (item.key === alert.key && item.level > 0 && start <= now && start > now - 86400)
      starts.add(start)
  }
  return starts.size
}
