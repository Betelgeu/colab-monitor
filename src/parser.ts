import type {
  ColabEligibility,
  ColabSession,
  ColabSnapshot,
  DailyUsageRollup,
  HealthLevel,
  UsagePoint,
  UtilSource
} from './protocol'

export interface ParsedUsage {
  balance: number
  usageRate: number
  activeAssignments: number
}

export interface ParsedGpuTelemetry {
  utilPct: number
  vramUsedGb: number
  vramTotalGb: number
}

export const DAY_MS = 24 * 60 * 60 * 1000
export const MAX_DAILY_ROLLUP_DAYS = 365
export const MAX_DETAIL_DAYS = 7

const BALANCE_RE = /Current balance:\s*([0-9]+(?:\.[0-9]+)?)\s*compute units/i
const RATE_RE = /Usage rate:\s*([0-9]+(?:\.[0-9]+)?)\s*\/hr/i
const ACTIVE_RE = /Active assignments:\s*([0-9]+)/i
const SESSION_LINE_RE = /^\[([^\]]+)\]\s+(\S+)\s+\|\s+(.+)$/
const URL_RE = /https:\/\/[^\s"'<>]+/i

export function parseUsageOutput(stdout: string): ParsedUsage | null {
  const balanceMatch = stdout.match(BALANCE_RE)
  const rateMatch = stdout.match(RATE_RE)
  const activeMatch = stdout.match(ACTIVE_RE)
  if (!balanceMatch || !rateMatch || !activeMatch) return null
  return {
    balance: Number.parseFloat(balanceMatch[1]),
    usageRate: Number.parseFloat(rateMatch[1]),
    activeAssignments: Number.parseInt(activeMatch[1], 10)
  }
}

export function parseSessionLines(stdout: string): ColabSession[] {
  const sessions: ColabSession[] = []
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('[colab]')) continue
    const match = line.match(SESSION_LINE_RE)
    if (!match) continue
    const [, name, endpoint, rest] = match
    const kv = new Map<string, string>()
    for (const segment of rest.split('|')) {
      const idx = segment.indexOf(':')
      if (idx === -1) continue
      const key = segment.slice(0, idx).trim().toLowerCase()
      const value = segment.slice(idx + 1).trim()
      kv.set(key, value)
    }
    sessions.push({
      name: name.trim(),
      endpoint: endpoint.trim(),
      hardware: kv.get('hardware') ?? 'Unknown',
      shape: kv.get('shape') ?? 'Standard',
      variant: kv.get('variant') ?? 'DEFAULT',
      status: kv.get('status') ?? null,
      isOrphan: name.trim() === '?',
      utilPct: null,
      utilSource: null,
      vramUsedGb: null,
      vramTotalGb: null,
      startedAt: null,
      sessionCuSpent: null
    })
  }
  return sessions
}

export function mergeSessions(
  serverSessions: readonly ColabSession[],
  statusSessions: readonly ColabSession[]
): ColabSession[] {
  const statusByEndpoint = new Map<string, ColabSession>()
  for (const s of statusSessions) {
    statusByEndpoint.set(s.endpoint, s)
  }
  const merged: ColabSession[] = []
  const seen = new Set<string>()
  for (const srv of serverSessions) {
    const st = statusByEndpoint.get(srv.endpoint)
    seen.add(srv.endpoint)
    merged.push({
      ...srv,
      name: srv.isOrphan && st ? st.name : srv.name,
      status: st?.status ?? srv.status ?? 'ACTIVE',
      isOrphan: srv.isOrphan && !st
    })
  }
  for (const st of statusSessions) {
    if (!seen.has(st.endpoint)) {
      merged.push(st)
    }
  }
  return merged
}

/**
 * Parses `nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits`.
 * Averages utilization and sums VRAM across multiple GPUs if present.
 */
export function parseNvidiaSmiOutput(stdout: string): ParsedGpuTelemetry | null {
  const rows: Array<{ util: number; usedMiB: number; totalMiB: number }> = []
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const parts = line.split(',').map((s) => s.trim())
    if (parts.length < 3) continue
    const util = Number.parseFloat(parts[0])
    const usedMiB = Number.parseFloat(parts[1])
    const totalMiB = Number.parseFloat(parts[2])
    if (
      !Number.isFinite(util) ||
      !Number.isFinite(usedMiB) ||
      !Number.isFinite(totalMiB) ||
      util < 0 ||
      util > 100 ||
      usedMiB < 0 ||
      totalMiB <= 0
    ) {
      continue
    }
    rows.push({ util, usedMiB, totalMiB })
  }
  if (rows.length === 0) return null

  const avgUtil = rows.reduce((sum, r) => sum + r.util, 0) / rows.length
  const totalUsedMiB = rows.reduce((sum, r) => sum + r.usedMiB, 0)
  const totalCapMiB = rows.reduce((sum, r) => sum + r.totalMiB, 0)
  return {
    utilPct: Math.max(0, Math.min(100, Math.round(avgUtil))),
    vramUsedGb: Math.round(totalUsedMiB / 1024),
    vramTotalGb: Math.max(1, Math.round(totalCapMiB / 1024))
  }
}

/**
 * Fallback utilization estimate from `colab status` kernel state when nvidia-smi via SSH is unavailable.
 */
export function deriveKernelUtil(status: string | null | undefined): number | null {
  const upper = String(status ?? '').trim().toUpperCase()
  if (upper.startsWith('BUSY')) return 100
  if (upper.startsWith('IDLE')) return 0
  return null
}

/**
 * Extracts a Colab notebook URL from `colab url -s <name>` stdout.
 */
export function parseColabUrlOutput(stdout: string): string | null {
  const match = stdout.match(URL_RE)
  if (!match) return null
  return match[0].replace(/[.,;)]+$/, '')
}

/**
 * Extracts accelerator eligibility from google-colab-cli's local debug log (`~/.config/colab-cli/colab.log`).
 */
export function parseColabLogMetadata(logText: string): {
  eligibility: ColabEligibility | null
} {
  let eligibility: ColabEligibility | null = null

  const dedupeStrings = (arr: unknown): string[] => {
    if (!Array.isArray(arr)) return []
    const out: string[] = []
    const seen = new Set<string>()
    for (const v of arr) {
      if (typeof v !== 'string') continue
      const clean = v.trim()
      if (!clean) continue
      const key = clean.toUpperCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(clean)
    }
    return out
  }

  for (const rawLine of logText.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed.includes('eligibleGpus') && !trimmed.includes('eligibleTpus')) continue
    const jsonStart = trimmed.indexOf('{')
    if (jsonStart === -1) continue
    try {
      const obj = JSON.parse(trimmed.slice(jsonStart)) as {
        eligibleGpus?: unknown
        ineligibleGpus?: unknown
        eligibleTpus?: unknown
      }
      if (!Array.isArray(obj.eligibleGpus) && !Array.isArray(obj.eligibleTpus)) continue
      const eligibleGpus = dedupeStrings(obj.eligibleGpus)
      const ineligibleGpus = dedupeStrings(obj.ineligibleGpus)
      const eligibleTpus = dedupeStrings(obj.eligibleTpus)
      eligibility = { eligibleGpus, ineligibleGpus, eligibleTpus }
    } catch {
      // Ignore malformed JSON log lines
    }
  }

  return { eligibility }
}

export function formatLocalDateKey(ms: number): string {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function localMidnightMs(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime()
}

export function shouldRecordUsagePoint(
  points: readonly UsagePoint[],
  next: UsagePoint,
  minIntervalMs = 10 * 60 * 1000
): boolean {
  if (points.length === 0) return true
  if (next.deltaCu > 0) return true
  const prev = points[points.length - 1]
  if (Math.abs(prev.balance - next.balance) >= 0.01) return true
  if (Math.abs(prev.usageRate - next.usageRate) >= 0.01) return true
  if (prev.hardware !== next.hardware) return true
  if (
    prev.utilPct !== next.utilPct &&
    (prev.utilPct === null || next.utilPct === null || Math.abs(prev.utilPct - next.utilPct) >= 5)
  ) {
    return true
  }
  return next.at - prev.at >= minIntervalMs
}

export function pruneUsagePoints(
  points: readonly UsagePoint[],
  nowMs: number,
  maxAgeDays = MAX_DETAIL_DAYS,
  maxCount = 2400
): UsagePoint[] {
  const cutoff = nowMs - maxAgeDays * DAY_MS
  const recent = points.filter((p) => p.at >= cutoff)
  return recent.length > maxCount ? recent.slice(-maxCount) : recent
}

export function upsertDailyUsage(
  rollups: readonly DailyUsageRollup[],
  point: UsagePoint,
  nowMs: number = point.at
): DailyUsageRollup[] {
  if (point.deltaCu <= 0) {
    const cutoff = nowMs - MAX_DAILY_ROLLUP_DAYS * DAY_MS
    return rollups.filter((r) => r.ts >= cutoff)
  }

  const date = formatLocalDateKey(point.at)
  const ts = localMidnightMs(point.at)
  const next = rollups.map((r) => ({ ...r }))
  const existing = next.find((r) => r.date === date)

  const pickSource = (a: UtilSource | null, b: UtilSource | null): UtilSource | null => {
    if (a === 'nvidia-smi' || b === 'nvidia-smi') return 'nvidia-smi'
    return a ?? b ?? null
  }

  if (existing) {
    existing.deltaCu = Number((existing.deltaCu + point.deltaCu).toFixed(4))
    if (typeof point.utilPct === 'number' && Number.isFinite(point.utilPct)) {
      existing.weightedUtilSum += point.deltaCu * point.utilPct
      existing.weightedUtilCu += point.deltaCu
    }
    existing.utilSource = pickSource(existing.utilSource, point.utilSource)
  } else {
    next.push({
      date,
      ts,
      deltaCu: Number(point.deltaCu.toFixed(4)),
      weightedUtilSum:
        typeof point.utilPct === 'number' && Number.isFinite(point.utilPct)
          ? point.deltaCu * point.utilPct
          : 0,
      weightedUtilCu:
        typeof point.utilPct === 'number' && Number.isFinite(point.utilPct) ? point.deltaCu : 0,
      utilSource: point.utilSource
    })
  }

  const cutoff = nowMs - MAX_DAILY_ROLLUP_DAYS * DAY_MS
  return next.filter((r) => r.ts >= cutoff).sort((a, b) => a.ts - b.ts)
}

export function computeHealthLevel(
  state: Pick<ColabSnapshot, 'status' | 'balance' | 'usageRate' | 'activeAssignments' | 'settings'>
): HealthLevel {
  if (state.status === 'error') return 'critical'
  if (state.balance === null) return 'unknown'
  if (state.balance < state.settings.lowBalanceThreshold) return 'critical'
  const rate = state.usageRate ?? 0
  if (rate >= 5) return 'strained'
  if (rate > 0 || state.activeAssignments > 0) return 'busy'
  return 'ok'
}

export function classifyError(stderrOrMessage: string): 'missing_cli' | 'auth' | 'command' {
  const lower = stderrOrMessage.toLowerCase()
  if (lower.includes('enoent') || lower.includes('not found') || lower.includes('未找到')) {
    return 'missing_cli'
  }
  if (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('unauth') ||
    lower.includes('token') ||
    lower.includes('credential') ||
    lower.includes('login') ||
    lower.includes('oauth')
  ) {
    return 'auth'
  }
  return 'command'
}
