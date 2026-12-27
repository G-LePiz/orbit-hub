interface Window {
  hubUpdating?: boolean
}
interface Navigator {
  standalone?: boolean
}
interface SessionProfile {
  role: 'admin' | 'viewer' | 'guest' | 'user'
  name: string
  key: string
  local: boolean
  apps: number[]
  until: number
  migrate?: boolean
  dbOwner: boolean
  menus?: ('statistics' | 'timeline')[]
  layouts?: Partial<Record<HomeScreen, WidgetRow[]>>
}
interface DiskReading {
  status: string
  attrs?: Record<string, number>
  last?: { status: string }
}
interface ContainerStats {
  running: number[]
  cpu?: number[]
  memory?: number[]
}
type UsagePair = [used: number, total: number]
interface NasStatus {
  time: number
  uptime: number
  cpu: number
  measured: number
  volume1?: UsagePair
  storage?: UsagePair
  memory: UsagePair
  containers?: ContainerInfo[]
  past?: TrafficPoint[]
  history?: TrafficPoint[]
  dsm?: unknown
  app?: unknown
  health?: unknown
}
interface ContainerInfo {
  image?: string
  instance?: string
  started?: string
  restarts?: number
  limit?: number
  check?: string
  failures?: number
  exitCode?: number
  oom?: boolean
  io?: string[]
  name: string
  state: string
  cpu: string | null
  memory: string | null
  project?: string
}
type ChartMode = 'enter' | 'period' | 'update'
type Thresholds = [warning: number, critical: number]
interface DatabaseConfig {
  auto: boolean
  alerts: boolean
  schedule: string
  days: number
  connections: Thresholds
  latency: Thresholds
  age: Thresholds
}
interface DatabaseReport {
  config: DatabaseConfig
  level: 0 | 1 | 2
  failures: number
  daily: number
  samples: [timestamp: number, bytes: number][]
  info: {
    at: number
    total: number
    used: number
    capacity: number
    latency: number
    cache: number | null
    version: number
    uptime: number
  }
}

type TrafficPoint = [time: number, download: number, upload: number]
type Summary = [
  average: number,
  peak: number,
  min: number,
  first: number,
  last: number,
  count: number,
]
interface UsageHistory {
  start: number
  end: number
  step: number
  previous: boolean
  first: number | null
  latest: number | null
  saved: boolean
  totals: Record<string, Summary>
  points: [number, Record<string, [number, number]>][]
  apps?: Record<string, ContainerStats>
}
interface DatabaseFile {
  name: string
  size: number
  at: number
}
interface DatabaseListing {
  files: DatabaseFile[]
  busy: boolean
  error: boolean
  last: number | null
}
