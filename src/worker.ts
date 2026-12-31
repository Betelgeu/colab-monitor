import { execFile, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  buildColabNotebookUrl,
  classifyAllocError,
  DEFAULT_ELIGIBILITY,
  DEFAULT_LAUNCH_CHAIN,
  filterEligibleTiers,
  getEnabledTierIds,
  GPU_TIERS,
  normalizeLaunchChain,
  resolveEffectiveEligibility,
  updateIdleTracker
} from './allocator'
import { createLaunchCoordinator } from './launch'
import { openOwnPanel } from './open-panel'
import { createRefreshRunner, resolveColabBin } from './refresh'
import {
  classifyError,
  computeHealthLevel,
  deriveKernelUtil,
  mergeSessions,
  parseColabLogMetadata,
  parseColabUrlOutput,
  parseNvidiaSmiOutput,
  parseSessionLines,
  parseUsageOutput,
  pruneUsagePoints,
  shouldRecordUsagePoint,
  upsertDailyUsage
} from './parser'
import type {
  AvailabilityRecord,
  ColabEligibility,
  ColabSession,
  ColabSettings,
  ColabSnapshot,
  DailyUsageRollup,
  GpuTierId,
  LaunchProgress,
  PriorityTierEntry,
  UsagePoint,
  UtilSource
} from './protocol'

const STORAGE_STATE_KEY = 'colab-monitor:state'
const STORAGE_USAGE_POINTS_KEY = 'colab-monitor:usage-points'
const STORAGE_DAILY_USAGE_KEY = 'colab-monitor:daily-usage'
const STORAGE_LEGACY_HISTORY_KEY = 'colab-monitor:history'
const STORAGE_AVAIL_KEY = 'colab-monitor:availability'
const STORAGE_LAUNCH_CHAIN_KEY = 'colab-monitor:launch-chain'
const STORAGE_SESSION_META_KEY = 'colab-monitor:session-meta'
const STORAGE_LOW_NOTIFIED_KEY = 'colab-monitor:low-notified'

const MAX_AVAILABILITY_RECORDS = 500
const NVIDIA_SMI_TIMEOUT_MS = 8_000
const NVIDIA_SMI_ARGS = [
  'nvidia-smi',
  '--query-gpu=utilization.gpu,memory.used,memory.total',
  '--format=csv,noheader,nounits'
]

export const DEFAULT_SETTINGS: ColabSettings = {
  language: 'auto',
  autoRefresh: true,
  refreshIntervalSec: 300,
  lowBalanceThreshold: 50,
  idleAlertMinutes: 15,
  colabBinPath: ''
}

interface SessionMeta {
  startedAt: number
  cuSpent: number
}

let pollTimer: ReturnType<typeof setInterval> | null = null
let activeRefresh: Promise<ColabSnapshot> | null = null
let activeLaunch: Promise<ColabSnapshot> | null = null
const launchCoordinator = createLaunchCoordinator()
let currentState: ColabSnapshot = makeInitialState()
let sessionMetaByEndpoint: Record<string, SessionMeta> = {}
let lastLocale = 'en'
const idleNotifiedEndpoints = new Set<string>()
const disposables: Array<{ dispose(): void }> = []

export function makeInitialState(): ColabSnapshot {
  return {
    status: 'idle',
    balance: null,
    usageRate: null,
    activeAssignments: 0,
    sessions: [],
    usagePoints: [],
    dailyUsage: [],
    availability: [],
    eligibility: {
      eligibleGpus: [...DEFAULT_ELIGIBILITY.eligibleGpus],
      ineligibleGpus: [],
      eligibleTpus: [...DEFAULT_ELIGIBILITY.eligibleTpus]
    },
    launchChain: DEFAULT_LAUNCH_CHAIN.map((e) => ({ ...e })),
    launchProgress: null,
    lastUpdated: null,
    error: null,
    errorKind: 'none',
    colabPath: null,
    refreshing: false,
    idleSinceByEndpoint: {},
    settings: { ...DEFAULT_SETTINGS }
  }
}

function effectiveLang(settings: ColabSettings): 'zh-CN' | 'en' {
  if (settings.language === 'zh-CN' || settings.language === 'en') {
    return settings.language
  }
  return lastLocale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
}

function readLocalLogMetadata(): { eligibility: ColabEligibility | null } {
  try {
    const logPath = join(homedir(), '.config/colab-cli/colab.log')
    const raw = readFileSync(logPath, 'utf8')
    return parseColabLogMetadata(raw)
  } catch {
    return { eligibility: null }
  }
}

function buildEnv(): NodeJS.ProcessEnv {
  const home = homedir()
  const extraPaths = [
    join(home, '.local/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin'
  ]
  const existing = process.env.PATH ?? ''
  return {
    ...process.env,
    PATH: [...extraPaths, existing].filter(Boolean).join(':'),
    NO_COLOR: '1'
  }
}

function execColab(
  binPath: string,
  args: string[],
  timeoutMs = 20_000,
  onChild?: (child: ChildProcess | null) => void
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      binPath,
      args,
      { env: buildEnv(), timeout: timeoutMs, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        onChild?.(null)
        if (error) {
          const detail = (stderr || stdout || error.message || 'Unknown error').trim()
          reject(new Error(detail))
          return
        }
        resolve({ stdout: stdout ?? '', stderr: stderr ?? '' })
      }
    )
    onChild?.(child)
  })
}

async function sampleSessionTelemetry(
  binPath: string,
  session: ColabSession
): Promise<{
  utilPct: number | null
  utilSource: UtilSource | null
  vramUsedGb: number | null
  vramTotalGb: number | null
}> {
  const isGpu =
    String(session.variant ?? '').toUpperCase().includes('GPU') ||
    /^(G4|A100|L4|T4|H100|V100|P100)/i.test(session.hardware)

  if (isGpu && !session.isOrphan && session.name) {
    try {
      const res = await execColab(
        binPath,
        ['ssh', '-s', session.name, '--', ...NVIDIA_SMI_ARGS],
        NVIDIA_SMI_TIMEOUT_MS
      )
      const parsed = parseNvidiaSmiOutput(res.stdout)
      if (parsed) {
        return {
          utilPct: parsed.utilPct,
          utilSource: 'nvidia-smi',
          vramUsedGb: parsed.vramUsedGb,
          vramTotalGb: parsed.vramTotalGb
        }
      }
    } catch {
      // SSH unavailable / non-CLI runtime / rate-limited — gracefully fall back to kernel state.
    }
  }

  const kernelUtil = deriveKernelUtil(session.status)
  return {
    utilPct: kernelUtil,
    utilSource: kernelUtil !== null ? 'kernel-state' : null,
    vramUsedGb: null,
    vramTotalGb: null
  }
}

async function readSettings(orca: OrcaWorkerApi): Promise<ColabSettings> {
  try {
    const all = await orca.settings.get()
    const lang =
      all.language === 'en' || all.language === 'zh-CN' || all.language === 'auto'
        ? all.language
        : DEFAULT_SETTINGS.language
    return {
      language: lang,
      autoRefresh:
        typeof all.autoRefresh === 'boolean' ? all.autoRefresh : DEFAULT_SETTINGS.autoRefresh,
      refreshIntervalSec:
        typeof all.refreshIntervalSec === 'number' && all.refreshIntervalSec >= 30
          ? Math.floor(all.refreshIntervalSec)
          : DEFAULT_SETTINGS.refreshIntervalSec,
      lowBalanceThreshold:
        typeof all.lowBalanceThreshold === 'number' && all.lowBalanceThreshold >= 0
          ? all.lowBalanceThreshold
          : DEFAULT_SETTINGS.lowBalanceThreshold,
      idleAlertMinutes:
        typeof all.idleAlertMinutes === 'number' && all.idleAlertMinutes >= 0
          ? Math.floor(all.idleAlertMinutes)
          : DEFAULT_SETTINGS.idleAlertMinutes,
      colabBinPath:
        typeof all.colabBinPath === 'string' ? all.colabBinPath : DEFAULT_SETTINGS.colabBinPath
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

function migrateLegacyHistory(raw: unknown, nowMs: number): {
  usagePoints: UsagePoint[]
  dailyUsage: DailyUsageRollup[]
} {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { usagePoints: [], dailyUsage: [] }
  }
  const sorted = raw
    .filter(
      (item): item is { at: number; balance: number; usageRate: number; activeAssignments: number } =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as { at?: unknown }).at === 'number' &&
        typeof (item as { balance?: unknown }).balance === 'number' &&
        typeof (item as { usageRate?: unknown }).usageRate === 'number'
    )
    .sort((a, b) => a.at - b.at)

  const usagePoints: UsagePoint[] = []
  let dailyUsage: DailyUsageRollup[] = []

  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i]
    const prev = i > 0 ? sorted[i - 1] : null
    const deltaCu =
      prev && cur.balance < prev.balance ? Number((prev.balance - cur.balance).toFixed(4)) : 0
    const point: UsagePoint = {
      at: cur.at,
      deltaCu,
      usageRate: cur.usageRate,
      balance: cur.balance,
      utilPct: deltaCu > 0 ? (cur.usageRate > 0 ? 100 : 0) : null,
      utilSource: deltaCu > 0 ? 'kernel-state' : null,
      hardware: null
    }
    usagePoints.push(point)
    dailyUsage = upsertDailyUsage(dailyUsage, point, nowMs)
  }

  return {
    usagePoints: pruneUsagePoints(usagePoints, nowMs),
    dailyUsage
  }
}

async function loadPersistedState(orca: OrcaWorkerApi): Promise<void> {
  const settings = await readSettings(orca)
  const now = Date.now()

  const [
    storedPoints,
    storedDaily,
    storedAvail,
    storedChain,
    storedSessionMeta,
    storedState
  ] = await Promise.all([
    orca.storage.get(STORAGE_USAGE_POINTS_KEY),
    orca.storage.get(STORAGE_DAILY_USAGE_KEY),
    orca.storage.get(STORAGE_AVAIL_KEY),
    orca.storage.get(STORAGE_LAUNCH_CHAIN_KEY),
    orca.storage.get(STORAGE_SESSION_META_KEY),
    orca.storage.get(STORAGE_STATE_KEY)
  ])

  let usagePoints: UsagePoint[] = Array.isArray(storedPoints)
    ? (storedPoints as unknown[]).filter(
        (item): item is UsagePoint =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as UsagePoint).at === 'number' &&
          typeof (item as UsagePoint).deltaCu === 'number' &&
          typeof (item as UsagePoint).balance === 'number'
      )
    : []

  let dailyUsage: DailyUsageRollup[] = Array.isArray(storedDaily)
    ? (storedDaily as unknown[]).filter(
        (item): item is DailyUsageRollup =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as DailyUsageRollup).date === 'string' &&
          typeof (item as DailyUsageRollup).ts === 'number' &&
          typeof (item as DailyUsageRollup).deltaCu === 'number'
      )
    : []

  if (usagePoints.length === 0 && dailyUsage.length === 0) {
    const legacy = await orca.storage.get(STORAGE_LEGACY_HISTORY_KEY)
    const migrated = migrateLegacyHistory(legacy, now)
    usagePoints = migrated.usagePoints
    dailyUsage = migrated.dailyUsage
  }

  const availability: AvailabilityRecord[] = Array.isArray(storedAvail)
    ? (storedAvail as unknown[]).filter(
        (item): item is AvailabilityRecord =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as AvailabilityRecord).at === 'number' &&
          typeof (item as AvailabilityRecord).hour === 'number' &&
          typeof (item as AvailabilityRecord).tier === 'string' &&
          typeof (item as AvailabilityRecord).outcome === 'string'
      )
    : []

  if (storedSessionMeta && typeof storedSessionMeta === 'object') {
    sessionMetaByEndpoint = {}
    for (const [ep, val] of Object.entries(storedSessionMeta as Record<string, unknown>)) {
      if (
        val &&
        typeof val === 'object' &&
        typeof (val as SessionMeta).startedAt === 'number' &&
        typeof (val as SessionMeta).cuSpent === 'number'
      ) {
        sessionMetaByEndpoint[ep] = {
          startedAt: (val as SessionMeta).startedAt,
          cuSpent: (val as SessionMeta).cuSpent
        }
      }
    }
  }

  const logMeta = readLocalLogMetadata()

  if (storedState && typeof storedState === 'object') {
    const s = storedState as Partial<ColabSnapshot>
    const eligibility = resolveEffectiveEligibility(logMeta.eligibility ?? s.eligibility ?? null)
    const launchChain = normalizeLaunchChain(
      Array.isArray(storedChain) ? (storedChain as Partial<PriorityTierEntry>[]) : undefined,
      eligibility
    )
    currentState = {
      ...makeInitialState(),
      ...s,
      eligibility,
      usagePoints: pruneUsagePoints(usagePoints, now),
      dailyUsage,
      availability,
      launchChain,
      launchProgress: null,
      settings,
      refreshing: false
    }
  } else {
    const eligibility = resolveEffectiveEligibility(logMeta.eligibility)
    const launchChain = normalizeLaunchChain(
      Array.isArray(storedChain) ? (storedChain as Partial<PriorityTierEntry>[]) : undefined,
      eligibility
    )
    currentState = {
      ...makeInitialState(),
      eligibility,
      usagePoints: pruneUsagePoints(usagePoints, now),
      dailyUsage,
      availability,
      launchChain,
      settings
    }
  }
}

async function persistAndBroadcast(orca: OrcaWorkerApi, state: ColabSnapshot): Promise<void> {
  currentState = state
  try {
    const {
      usagePoints: _omitPoints,
      dailyUsage: _omitDaily,
      availability: _omitAvail,
      launchChain: _omitChain,
      refreshing: _omitRefreshing,
      launchProgress: _omitLaunchProgress,
      ...meta
    } = state
    await Promise.all([
      orca.storage.set(STORAGE_STATE_KEY, meta as unknown as Record<string, never>),
      orca.storage.set(STORAGE_USAGE_POINTS_KEY, state.usagePoints as unknown as never[]),
      orca.storage.set(STORAGE_DAILY_USAGE_KEY, state.dailyUsage as unknown as never[]),
      orca.storage.set(STORAGE_AVAIL_KEY, state.availability as unknown as never[]),
      orca.storage.set(STORAGE_LAUNCH_CHAIN_KEY, state.launchChain as unknown as never[]),
      orca.storage.set(STORAGE_SESSION_META_KEY, sessionMetaByEndpoint as unknown as Record<string, never>)
    ])
  } catch (err) {
    orca.log(`storage write failed: ${String(err)}`)
  }
  orca.panels.post('colab.state', state)
  await updateStatusBar(orca, state)
}

async function updateStatusBar(orca: OrcaWorkerApi, state: ColabSnapshot): Promise<void> {
  const zh = effectiveLang(state.settings) === 'zh-CN'
  const clip = (s: string) => (s.length > 240 ? `${s.slice(0, 237)}...` : s)
  try {
    if (state.launchProgress?.active) {
      const tierId = state.launchProgress.currentTier ?? state.launchProgress.tiers[0]
      const tierLabel = tierId ? (GPU_TIERS[tierId]?.label ?? tierId) : 'GPU'
      await orca.host.call('statusBar.update', {
        id: 'colab-usage',
        text: `Colab ${tierLabel}…`,
        icon: 'refresh',
        tone: 'accent',
        tooltip: clip(
          zh ? `正在尝试分配 ${tierLabel} 实例…` : `Allocating ${tierLabel} runtime…`
        )
      })
      return
    }
    if (state.status === 'error') {
      await orca.host.call('statusBar.update', {
        id: 'colab-usage',
        text: 'Colab !',
        icon: 'warning',
        tone: 'danger',
        tooltip: clip(
          zh
            ? `Colab 监控异常：${state.error ?? '请检查登录或 CLI'}（点击打开面板）`
            : `Colab Monitor error: ${state.error ?? 'check auth or CLI'} (click to open)`
        )
      })
      return
    }
    if (state.balance === null) {
      await orca.host.call('statusBar.update', {
        id: 'colab-usage',
        text: 'Colab --',
        icon: 'gauge',
        tone: 'neutral',
        tooltip: zh ? 'Colab 算力监控（点击打开面板）' : 'Colab Monitor — click to open'
      })
      return
    }

    const balText = state.balance >= 100 ? state.balance.toFixed(0) : state.balance.toFixed(1)
    const rate = state.usageRate ?? 0
    const level = computeHealthLevel(state)
    const low = state.balance < state.settings.lowBalanceThreshold

    if (rate > 0 || state.activeAssignments > 0) {
      const rateText = rate > 0 ? ` · ${rate.toFixed(1)}/h` : ''
      await orca.host.call('statusBar.update', {
        id: 'colab-usage',
        text: `Colab ${balText} CU${rateText}`,
        icon: 'zap',
        tone: level === 'critical' ? 'danger' : 'warning',
        tooltip: clip(
          zh
            ? `计费中：${state.activeAssignments} 个活跃实例，${rate.toFixed(2)} CU/hr，余额 ${state.balance.toFixed(2)} CU`
            : `Active: ${state.activeAssignments} runtime(s), ${rate.toFixed(2)} CU/hr, ${state.balance.toFixed(2)} CU left`
        )
      })
      return
    }

    await orca.host.call('statusBar.update', {
      id: 'colab-usage',
      text: `Colab ${balText} CU`,
      icon: 'gauge',
      tone: low ? 'danger' : 'success',
      tooltip: clip(
        zh
          ? `空闲：余额 ${state.balance.toFixed(2)} CU，活跃实例 0`
          : `Idle: ${state.balance.toFixed(2)} CU left, 0 active runtimes`
      )
    })
  } catch (err) {
    orca.log(`statusBar.update skipped: ${String(err)}`)
  }
}

async function maybeNotifyLowBalance(
  orca: OrcaWorkerApi,
  balance: number,
  threshold: number,
  settings: ColabSettings
): Promise<void> {
  if (threshold <= 0) return
  const zh = effectiveLang(settings) === 'zh-CN'
  const already = (await orca.storage.get(STORAGE_LOW_NOTIFIED_KEY)) === true
  if (balance < threshold && !already) {
    await orca.storage.set(STORAGE_LOW_NOTIFIED_KEY, true)
    try {
      await orca.host.call('notifications.show', {
        title: zh ? 'Colab 算力余额偏低' : 'Colab Compute Units Low',
        body: zh
          ? `当前余额 ${balance.toFixed(2)} CU，低于预警阈值 ${threshold} CU。`
          : `Remaining balance ${balance.toFixed(2)} CU is below your ${threshold} CU threshold.`,
        tone: 'warning'
      })
    } catch (err) {
      orca.log(`notification skipped: ${String(err)}`)
    }
  } else if (balance >= threshold && already) {
    await orca.storage.set(STORAGE_LOW_NOTIFIED_KEY, false)
  }
}

async function checkIdleAlerts(
  orca: OrcaWorkerApi,
  sessions: readonly ColabSession[],
  idleSinceByEndpoint: Record<string, number>,
  settings: ColabSettings,
  nowMs: number
): Promise<void> {
  for (const ep of [...idleNotifiedEndpoints]) {
    if (!idleSinceByEndpoint[ep]) idleNotifiedEndpoints.delete(ep)
  }
  if (settings.idleAlertMinutes <= 0) return
  const thresholdMs = settings.idleAlertMinutes * 60_000
  const zh = effectiveLang(settings) === 'zh-CN'

  for (const s of sessions) {
    const since = idleSinceByEndpoint[s.endpoint]
    if (!since || idleNotifiedEndpoints.has(s.endpoint)) continue
    if (nowMs - since >= thresholdMs) {
      idleNotifiedEndpoints.add(s.endpoint)
      const mins = Math.round((nowMs - since) / 60_000)
      try {
        await orca.host.call('notifications.show', {
          title: zh ? 'Colab 实例闲置提醒' : 'Colab Idle Runtime Alert',
          body: zh
            ? `${s.name} (${s.hardware}) 已连续闲置 ${mins} 分钟，如不用请及时停止以免浪费 CU。`
            : `${s.name} (${s.hardware}) has been IDLE for ${mins} min. Stop it if unused to save CU.`,
          tone: 'warning'
        })
      } catch (err) {
        orca.log(`idle notification skipped: ${String(err)}`)
      }
    }
  }
}

async function executeRefresh(orca: OrcaWorkerApi, silent: boolean): Promise<ColabSnapshot> {
  const settings = await readSettings(orca)
  const zh = effectiveLang(settings) === 'zh-CN'
  if (!silent) {
    currentState = { ...currentState, refreshing: true, settings }
    orca.panels.post('colab.state', currentState)
  }

  const binPath = resolveColabBin(settings.colabBinPath)
  if (!binPath) {
    const next: ColabSnapshot = {
      ...currentState,
      status: 'error',
      error: settings.colabBinPath
        ? zh
          ? `未找到可执行文件：${settings.colabBinPath}`
          : `Executable not found: ${settings.colabBinPath}`
        : zh
          ? '未检测到 colab CLI，请安装 google-colab-cli'
          : 'colab CLI not found — install google-colab-cli',
      errorKind: 'missing_cli',
      colabPath: null,
      refreshing: false,
      settings
    }
    await persistAndBroadcast(orca, next)
    return next
  }

  try {
    const usageRes = await execColab(binPath, ['usage'])
    const usage = parseUsageOutput(usageRes.stdout)
    if (!usage) {
      throw new Error(`Unexpected colab usage output: ${usageRes.stdout.slice(0, 180)}`)
    }

    const [sessionsRes, statusRes] = await Promise.allSettled([
      execColab(binPath, ['sessions']),
      execColab(binPath, ['status'])
    ])

    const serverSessions =
      sessionsRes.status === 'fulfilled' ? parseSessionLines(sessionsRes.value.stdout) : []
    const localStatus =
      statusRes.status === 'fulfilled' ? parseSessionLines(statusRes.value.stdout) : []
    const rawSessions = mergeSessions(serverSessions, localStatus)
    if (storedSessionMeta && typeof storedSessionMeta === 'object') {
    sessionMetaByEndpoint = {}
    for (const [ep, val] of Object.entries(storedSessionMeta as Record<string, unknown>)) {
      if (
        val &&
        typeof val === 'object' &&
        typeof (val as SessionMeta).startedAt === 'number' &&
        typeof (val as SessionMeta).cuSpent === 'number'
      ) {
        sessionMetaByEndpoint[ep] = {
          startedAt: (val as SessionMeta).startedAt,
          cuSpent: (val as SessionMeta).cuSpent
        }
      }
    }
  }

  const logMeta = readLocalLogMetadata()

    const now = Date.now()
    const prevBalance = currentState.balance
    const deltaCu =
      prevBalance !== null && usage.balance < prevBalance
        ? Number((prevBalance - usage.balance).toFixed(4))
        : 0

    // Sample GPU telemetry (nvidia-smi via SSH -> kernel-state fallback) only when active sessions exist
    const telemetryResults = await Promise.all(
      rawSessions.map((s) => sampleSessionTelemetry(binPath, s))
    )

    // Update per-session start time & cumulative CU spent
    const nextMeta: Record<string, SessionMeta> = {}
    const perSessionDelta = rawSessions.length > 0 ? deltaCu / rawSessions.length : 0

    const sessions: ColabSession[] = rawSessions.map((s, idx) => {
      const tel = telemetryResults[idx]
      const prev = sessionMetaByEndpoint[s.endpoint]
      const meta: SessionMeta = {
        startedAt: prev?.startedAt ?? now,
        cuSpent: Number(((prev?.cuSpent ?? 0) + perSessionDelta).toFixed(4))
      }
      nextMeta[s.endpoint] = meta
      return {
        ...s,
        utilPct: tel.utilPct,
        utilSource: tel.utilSource,
        vramUsedGb: tel.vramUsedGb,
        vramTotalGb: tel.vramTotalGb,
        startedAt: meta.startedAt,
        sessionCuSpent: meta.cuSpent
      }
    })
    sessionMetaByEndpoint = nextMeta

    // Aggregate primary utilization & hardware for this polling point
    const activeWithUtil = sessions.filter((s) => typeof s.utilPct === 'number')
    const pointUtilPct =
      activeWithUtil.length > 0
        ? Math.round(
            activeWithUtil.reduce((sum, s) => sum + (s.utilPct ?? 0), 0) / activeWithUtil.length
          )
        : null
    const pointUtilSource: UtilSource | null =
      activeWithUtil.some((s) => s.utilSource === 'nvidia-smi')
        ? 'nvidia-smi'
        : activeWithUtil.length > 0
          ? 'kernel-state'
          : null
    const pointHardware = sessions[0]?.hardware ?? null

    const point: UsagePoint = {
      at: now,
      deltaCu,
      usageRate: usage.usageRate,
      balance: usage.balance,
      utilPct: pointUtilPct,
      utilSource: pointUtilSource,
      hardware: pointHardware
    }

    const prevPoints = currentState.usagePoints
    const usagePoints = shouldRecordUsagePoint(prevPoints, point)
      ? pruneUsagePoints([...prevPoints, point], now)
      : pruneUsagePoints(prevPoints, now)
    const dailyUsage = upsertDailyUsage(currentState.dailyUsage, point, now)

    const idleSinceByEndpoint = updateIdleTracker(currentState.idleSinceByEndpoint, sessions, now)

    const nextEligibility = resolveEffectiveEligibility(
      logMeta.eligibility ?? currentState.eligibility
    )
    const nextLaunchChain = normalizeLaunchChain(currentState.launchChain, nextEligibility)

    const next: ColabSnapshot = {
      ...currentState,
      status: 'ok',
      balance: usage.balance,
      usageRate: usage.usageRate,
      activeAssignments: usage.activeAssignments,
      sessions,
      usagePoints,
      dailyUsage,
      eligibility: nextEligibility,
      launchChain: nextLaunchChain,
      lastUpdated: now,
      error: null,
      errorKind: 'none',
      colabPath: binPath,
      refreshing: false,
      idleSinceByEndpoint,
      settings
    }

    await maybeNotifyLowBalance(orca, usage.balance, settings.lowBalanceThreshold, settings)
    await checkIdleAlerts(orca, sessions, idleSinceByEndpoint, settings, now)
    await persistAndBroadcast(orca, next)
    return next
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const kind = classifyError(msg)
    orca.log(`refresh failed (${kind}): ${msg}`)
    const next: ColabSnapshot = {
      ...currentState,
      status: 'error',
      error: msg.slice(0, 320),
      errorKind: kind,
      colabPath: binPath,
      refreshing: false,
      settings
    }
    await persistAndBroadcast(orca, next)
    return next
  }
}

async function runRefresh(orca: OrcaWorkerApi, silent = false): Promise<ColabSnapshot> {
  if (activeRefresh) return activeRefresh

  const task = (async (): Promise<ColabSnapshot> => {
    try {
      return await executeRefresh(orca, silent)
    } finally {
      if (activeRefresh === task) {
        activeRefresh = null
      }
    }
  })()

  activeRefresh = task
  return task
}

function appendAvailability(
  records: readonly AvailabilityRecord[],
  tier: string,
  outcome: AvailabilityRecord['outcome']
): AvailabilityRecord[] {
  const now = Date.now()
  const hour = new Date(now).getHours()
  return [...records, { at: now, hour, tier, outcome }].slice(-MAX_AVAILABILITY_RECORDS)
}

async function handleLaunch(
  orca: OrcaWorkerApi,
  input: {
    tiers?: GpuTierId[]
    mode?: 'single' | 'ladder'
    sessionName?: string
  }
): Promise<ColabSnapshot> {
  if (activeLaunch) return activeLaunch

  const task = (async (): Promise<ColabSnapshot> => {
    const settings = await readSettings(orca)
    const zh = effectiveLang(settings) === 'zh-CN'
    const binPath = resolveColabBin(settings.colabBinPath)
    if (!binPath) {
      return runRefresh(orca, false)
    }

    const mode = input.mode ?? (input.tiers && input.tiers.length === 1 ? 'single' : 'ladder')
    const effectiveEligibility = resolveEffectiveEligibility(currentState.eligibility)
    const requestedTiers: GpuTierId[] =
      input.tiers && input.tiers.length > 0
        ? input.tiers
        : getEnabledTierIds(currentState.launchChain, effectiveEligibility)

    const eligible = filterEligibleTiers(requestedTiers, effectiveEligibility)
    if (eligible.length === 0) {
      const next: ColabSnapshot = {
        ...currentState,
        launchProgress: null,
        error: zh ? '所选加速卡均不可用或未授权' : 'No eligible accelerators available in selection',
        status: 'error',
        errorKind: 'command'
      }
      await persistAndBroadcast(orca, next)
      return next
    }

    const sessionPrefix = eligible.every((t) => t.kind === 'tpu') ? 'tpu' : 'gpu'
    const sessionName =
      input.sessionName?.trim() ||
      `${sessionPrefix}-${new Date().toISOString().slice(11, 19).replaceAll(':', '')}`

    const before = await runRefresh(orca, true)
    const beforeEndpoints = new Set(before.sessions.map((s) => s.endpoint))
    let availability = currentState.availability
    const startedAt = Date.now()
    const eligibleIds = eligible.map((t) => t.id)

    const result = await launchCoordinator.run({
      mode,
      tiers: eligibleIds,
      startedAt,
      onProgress: async (progress: LaunchProgress | null) => {
        const localized: LaunchProgress | null =
          progress && progress.message === 'exhausted'
            ? {
                ...progress,
                message: zh ? '当前所选型号暂无可用余量' : 'No accelerator capacity available right now'
              }
            : progress
        currentState = { ...currentState, availability, launchProgress: localized }
        orca.panels.post('colab.state', currentState)
        await updateStatusBar(orca, currentState)
      },
      tryTier: async (tierId, setAbort) => {
        const tier = GPU_TIERS[tierId]
        try {
          await execColab(binPath, ['new', '-s', sessionName, ...tier.args], 45_000, (child) => {
            setAbort(
              child
                ? () => {
                    try {
                      child.kill('SIGTERM')
                    } catch {
                      // Ignore already exited child
                    }
                  }
                : null
            )
          })
          availability = appendAvailability(availability, tier.id, 'ok')
          return { kind: 'ok' }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          const kind = classifyAllocError(msg)

          if (kind === 'auth') {
            availability = appendAvailability(availability, tier.id, 'error')
            return {
              kind: 'auth',
              message: zh
                ? 'OAuth 授权已失效，请运行 colab whoami'
                : 'OAuth expired — run colab whoami'
            }
          }

          if (kind === 'timeout') {
            const afterTimeout = await runRefresh(orca, true)
            const leaked = afterTimeout.sessions.find((s) => !beforeEndpoints.has(s.endpoint))
            if (leaked) {
              availability = appendAvailability(availability, tier.id, 'ok')
              return { kind: 'ok' }
            }
            availability = appendAvailability(availability, tier.id, 'capacity')
            return { kind: 'skip', reason: 'timeout' }
          }

          if (kind === 'entitlement') {
            availability = appendAvailability(availability, tier.id, 'entitlement')
            return { kind: 'skip', reason: 'entitlement' }
          }

          if (kind === 'capacity') {
            availability = appendAvailability(availability, tier.id, 'capacity')
            return { kind: 'skip', reason: 'capacity' }
          }

          availability = appendAvailability(availability, tier.id, 'error')
          return { kind: 'skip', reason: 'error' }
        }
      }
    })

    if (result.authError) {
      const next: ColabSnapshot = {
        ...currentState,
        availability,
        launchProgress: null,
        status: 'error',
        errorKind: 'auth',
        error: result.authError
      }
      await persistAndBroadcast(orca, next)
      return next
    }

    if (result.acquiredTier) {
      const tier = GPU_TIERS[result.acquiredTier]
      currentState = { ...currentState, availability, launchProgress: null }
      const fresh = await runRefresh(orca, true)
      const created =
        fresh.sessions.find((s) => !beforeEndpoints.has(s.endpoint)) ??
        fresh.sessions.find((s) => s.name === sessionName)

      try {
        await orca.host.call('notifications.show', {
          title: zh ? `已启动 ${tier.label}` : `${tier.label} Ready`,
          body: zh
            ? `实例 ${created?.name ?? sessionName} 已就绪。`
            : `Runtime ${created?.name ?? sessionName} is running.`,
          tone: 'success'
        })
      } catch (err) {
        orca.log(`ready notification skipped: ${String(err)}`)
      }

      await persistAndBroadcast(orca, { ...fresh, availability, launchProgress: null })
      return currentState
    }

    await persistAndBroadcast(orca, {
      ...currentState,
      availability,
      launchProgress: result.cancelled ? null : currentState.launchProgress
    })
    return currentState
  })()

  activeLaunch = task
  try {
    return await task
  } finally {
    if (activeLaunch === task) {
      activeLaunch = null
    }
  }
}

function schedulePolling(orca: OrcaWorkerApi, settings: ColabSettings): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (!settings.autoRefresh) return
  const intervalMs = Math.max(30, settings.refreshIntervalSec) * 1000
  pollTimer = setInterval(() => {
    void runRefresh(orca, true)
  }, intervalMs)
}

async function stopTarget(orca: OrcaWorkerApi, target: string): Promise<ColabSnapshot> {
  const settings = await readSettings(orca)
  const binPath = resolveColabBin(settings.colabBinPath)
  if (!binPath) return runRefresh(orca, false)
  try {
    currentState = { ...currentState, refreshing: true }
    orca.panels.post('colab.state', currentState)
    await execColab(binPath, ['stop', '-s', target], 30_000)
    orca.log(`stopped session: ${target}`)
  } catch (err) {
    orca.log(`stop failed (${target}): ${String(err)}`)
  }
  return runRefresh(orca, false)
}

async function stopAllSessions(orca: OrcaWorkerApi): Promise<ColabSnapshot> {
  const settings = await readSettings(orca)
  const binPath = resolveColabBin(settings.colabBinPath)
  if (!binPath) return runRefresh(orca, false)
  try {
    currentState = { ...currentState, refreshing: true }
    orca.panels.post('colab.state', currentState)
    await execColab(binPath, ['stop', '--all'], 40_000)
    orca.log('stopped all active sessions')
  } catch (err) {
    orca.log(`stop --all failed: ${String(err)}`)
  }
  return runRefresh(orca, false)
}

async function resolveSessionWebUrl(target: string, endpoint: string): Promise<string> {
  const binPath = resolveColabBin(currentState.settings.colabBinPath)
  if (binPath && target && target !== '?') {
    try {
      const res = await execColab(binPath, ['url', '-s', target], 8_000)
      const parsed = parseColabUrlOutput(res.stdout)
      if (parsed) return parsed
    } catch {
      // Fall back to direct notebook backend URL
    }
  }
  return buildColabNotebookUrl(endpoint)
}

export async function activate(orca: OrcaWorkerApi): Promise<void> {
  await loadPersistedState(orca)
  await updateStatusBar(orca, currentState)
  schedulePolling(orca, currentState.settings)

  orca.panels.handle('colab.getState', async (input) => {
    if (input?.locale) lastLocale = input.locale
    return currentState
  })

  orca.panels.handle('colab.refresh', async (input) => {
    if (input?.locale) lastLocale = input.locale
    return runRefresh(orca, Boolean(input?.silent))
  })

  orca.panels.handle('colab.launch', async (input) => handleLaunch(orca, input ?? {}))

  orca.panels.handle('colab.cancelLaunch', async () => {
    launchCoordinator.cancel()
    const next: ColabSnapshot = { ...currentState, launchProgress: null }
    await persistAndBroadcast(orca, next)
    return next
  })

  orca.panels.handle('colab.updateLaunchChain', async ({ chain }) => {
    const normalized = normalizeLaunchChain(chain, currentState.eligibility)
    const next: ColabSnapshot = { ...currentState, launchChain: normalized }
    await persistAndBroadcast(orca, next)
    return next
  })

  orca.panels.handle('colab.openWeb', async ({ target, endpoint }) => {
    const url = await resolveSessionWebUrl(target, endpoint)
    return { url }
  })

  orca.panels.handle('colab.stopSession', async ({ target }) => stopTarget(orca, target))
  orca.panels.handle('colab.stopAll', async () => stopAllSessions(orca))

  orca.panels.handle('colab.clearHistory', async () => {
    const next: ColabSnapshot = { ...currentState, usagePoints: [], dailyUsage: [] }
    await persistAndBroadcast(orca, next)
    return next
  })

  orca.panels.handle('colab.clearAvailability', async () => {
    const next: ColabSnapshot = { ...currentState, availability: [] }
    await persistAndBroadcast(orca, next)
    return next
  })

  orca.panels.handle('colab.updateSettings', async (patch) => {
    for (const [k, v] of Object.entries(patch ?? {})) {
      if (v !== undefined) {
        await orca.settings.set(k, v as never)
      }
    }
    const settings = await readSettings(orca)
    const next: ColabSnapshot = { ...currentState, settings }
    schedulePolling(orca, settings)
    await persistAndBroadcast(orca, next)
    return next
  })

  orca.commands.register('colab.show', async () => {
    void runRefresh(orca, true)
    const opened = await openOwnPanel('colab-monitor', 'colab-monitor', (m) => orca.log(m))
    return opened ? 'Colab Monitor opened' : 'Could not open Colab Monitor panel'
  })

  orca.commands.register('colab.refresh', async () => {
    const state = await runRefresh(orca, false)
    const zh = effectiveLang(state.settings) === 'zh-CN'
    if (state.status === 'error') {
      return zh
        ? `Colab 刷新失败：${state.error ?? '未知错误'}`
        : `Colab refresh failed: ${state.error ?? 'unknown error'}`
    }
    return zh
      ? `Colab 余额 ${state.balance?.toFixed(2) ?? '--'} CU | 速率 ${(state.usageRate ?? 0).toFixed(2)}/hr | 活跃实例 ${state.activeAssignments}`
      : `Colab ${state.balance?.toFixed(2) ?? '--'} CU | ${(state.usageRate ?? 0).toFixed(2)}/hr | ${state.activeAssignments} active`
  })

  orca.commands.register('colab.stopAll', async () => {
    const state = await stopAllSessions(orca)
    const zh = effectiveLang(state.settings) === 'zh-CN'
    return zh
      ? `已执行停止全部实例，当前活跃实例：${state.activeAssignments}`
      : `Stopped all sessions. Active remaining: ${state.activeAssignments}`
  })

  disposables.push(
    orca.settings.onDidChange(async () => {
      const settings = await readSettings(orca)
      currentState = { ...currentState, settings }
      schedulePolling(orca, settings)
      orca.panels.post('colab.state', currentState)
      await updateStatusBar(orca, currentState)
    })
  )

  void runRefresh(orca, true)
}

export function deactivate(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  launchCoordinator.cancel()
  while (disposables.length > 0) {
    disposables.pop()?.dispose()
  }
}

export { createLaunchCoordinator, createRefreshRunner, GPU_TIERS, resolveColabBin }
export default activate
