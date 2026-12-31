import type { AvailabilityRecord, ColabSession, GpuTierId, PriorityTierEntry } from './protocol'

export interface GpuTierSpec {
  id: GpuTierId
  apiKey: string
  label: string
  vramLabel: string
  rateText: string
  ratePerHr: number
  args: string[]
}

export const GPU_TIERS: Record<GpuTierId, GpuTierSpec> = {
  G4: {
    id: 'G4',
    apiKey: 'G4',
    label: 'G4',
    vramLabel: '96G',
    rateText: '15.0/h',
    ratePerHr: 15.0,
    args: ['--gpu', 'G4']
  },
  A100: {
    id: 'A100',
    apiKey: 'A100',
    label: 'A100',
    vramLabel: '80G',
    rateText: '11.7/h',
    ratePerHr: 11.7,
    args: ['--gpu', 'A100', '--high-mem']
  },
  L4: {
    id: 'L4',
    apiKey: 'L4',
    label: 'L4',
    vramLabel: '24G',
    rateText: '2.2/h',
    ratePerHr: 2.2,
    args: ['--gpu', 'L4']
  },
  T4: {
    id: 'T4',
    apiKey: 'T4',
    label: 'T4',
    vramLabel: '16G',
    rateText: '1.2/h',
    ratePerHr: 1.2,
    args: ['--gpu', 'T4']
  }
}

export const GPU_TIER_IDS: readonly GpuTierId[] = ['G4', 'A100', 'L4', 'T4']

export const DEFAULT_LAUNCH_CHAIN: readonly PriorityTierEntry[] = [
  { id: 'G4', enabled: true },
  { id: 'A100', enabled: true },
  { id: 'L4', enabled: true },
  { id: 'T4', enabled: true }
]

export function normalizeTierId(raw: string): GpuTierId | null {
  const upper = String(raw ?? '').trim().toUpperCase()
  if (upper === 'G4') return 'G4'
  if (upper === 'A100' || upper.startsWith('A100-')) return 'A100'
  if (upper === 'L4') return 'L4'
  if (upper === 'T4') return 'T4'
  return null
}

/**
 * Ensures all 4 tiers appear exactly once and at least 1 tier remains enabled.
 */
export function normalizeLaunchChain(
  input?: readonly Partial<PriorityTierEntry>[] | null
): PriorityTierEntry[] {
  const out: PriorityTierEntry[] = []
  const seen = new Set<GpuTierId>()

  if (Array.isArray(input)) {
    for (const item of input) {
      if (!item || typeof item.id !== 'string') continue
      const normalized = normalizeTierId(item.id)
      if (!normalized || seen.has(normalized)) continue
      seen.add(normalized)
      out.push({ id: normalized, enabled: item.enabled !== false })
    }
  }

  for (const id of GPU_TIER_IDS) {
    if (!seen.has(id)) {
      seen.add(id)
      out.push({ id, enabled: true })
    }
  }

  if (!out.some((entry) => entry.enabled)) {
    out[0].enabled = true
  }
  return out
}

export function reorderLaunchChain(
  chain: readonly PriorityTierEntry[],
  fromIndex: number,
  toIndex: number
): PriorityTierEntry[] {
  const list = normalizeLaunchChain(chain)
  if (
    fromIndex < 0 ||
    fromIndex >= list.length ||
    toIndex < 0 ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return list
  }
  const [moved] = list.splice(fromIndex, 1)
  list.splice(toIndex, 0, moved)
  return list
}

export function toggleTierInChain(
  chain: readonly PriorityTierEntry[],
  tierId: GpuTierId
): { chain: PriorityTierEntry[]; changed: boolean; reason?: 'min_one' } {
  const list = normalizeLaunchChain(chain)
  const target = list.find((item) => item.id === tierId)
  if (!target) return { chain: list, changed: false }

  if (target.enabled) {
    const enabledCount = list.filter((item) => item.enabled).length
    if (enabledCount <= 1) {
      return { chain: list, changed: false, reason: 'min_one' }
    }
    target.enabled = false
    return { chain: list, changed: true }
  }

  target.enabled = true
  return { chain: list, changed: true }
}

export function getEnabledTierIds(
  chain: readonly PriorityTierEntry[],
  ineligibleGpus: readonly string[] = []
): GpuTierId[] {
  const blocked = new Set(ineligibleGpus.map((g) => g.toUpperCase()))
  return normalizeLaunchChain(chain)
    .filter((entry) => entry.enabled && !blocked.has(GPU_TIERS[entry.id].apiKey))
    .map((entry) => entry.id)
}

export function filterEligibleTiers(
  tiers: readonly string[],
  ineligibleGpus: readonly string[] = []
): GpuTierSpec[] {
  const blocked = new Set(ineligibleGpus.map((g) => g.toUpperCase()))
  const out: GpuTierSpec[] = []
  const seen = new Set<GpuTierId>()
  for (const raw of tiers) {
    const id = normalizeTierId(raw)
    if (!id || seen.has(id)) continue
    const spec = GPU_TIERS[id]
    if (blocked.has(spec.apiKey)) continue
    seen.add(id)
    out.push(spec)
  }
  return out
}

export type AllocErrorKind = 'entitlement' | 'capacity' | 'timeout' | 'auth' | 'other'

export function classifyAllocError(stderrOrMsg: string): AllocErrorKind {
  const lower = stderrOrMsg.toLowerCase()
  if (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('unauth') ||
    lower.includes('oauth') ||
    lower.includes('login')
  ) {
    return 'auth'
  }
  if (
    lower.includes('rejected accelerator') ||
    lower.includes('entitlement') ||
    lower.includes('http 400') ||
    lower.includes('status 400')
  ) {
    return 'entitlement'
  }
  if (lower.includes('timed out') || lower.includes('etimedout')) {
    return 'timeout'
  }
  if (
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504') ||
    lower.includes('412') ||
    lower.includes('precondition failed') ||
    lower.includes('too many active sessions') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('capacity')
  ) {
    return 'capacity'
  }
  return 'other'
}

export function buildColabNotebookUrl(
  endpoint: string,
  host = 'https://colab.research.google.com'
): string {
  const cleanHost = host.replace(/\/+$/, '')
  const backendPath = `/tun/m/${endpoint}`
  return `${cleanHost}/notebooks/empty.ipynb?dbu=${encodeURIComponent(backendPath)}#datalabBackendUrl=${cleanHost}${backendPath}`
}

export interface HourlyAvailability {
  hour: number
  ok: number
  failed: number
  total: number
  rate: number | null
}

export function summarizeAvailabilityByHour(
  records: readonly AvailabilityRecord[],
  tierFilter = 'ALL'
): HourlyAvailability[] {
  const normalizedFilter = tierFilter === 'ALL' ? 'ALL' : normalizeTierId(tierFilter) ?? tierFilter
  const buckets: HourlyAvailability[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    ok: 0,
    failed: 0,
    total: 0,
    rate: null
  }))
  for (const r of records) {
    const recTier = normalizeTierId(r.tier) ?? r.tier
    if (normalizedFilter !== 'ALL' && recTier !== normalizedFilter) continue
    if (r.outcome === 'entitlement') continue
    const h = Math.max(0, Math.min(23, Math.floor(r.hour)))
    const b = buckets[h]
    b.total += 1
    if (r.outcome === 'ok') b.ok += 1
    else b.failed += 1
  }
  for (const b of buckets) {
    b.rate = b.total > 0 ? b.ok / b.total : null
  }
  return buckets
}

export function updateIdleTracker(
  prevIdleMap: Record<string, number>,
  sessions: readonly ColabSession[],
  nowMs: number
): Record<string, number> {
  const next: Record<string, number> = {}
  for (const s of sessions) {
    const isBusy =
      String(s.status ?? '').toUpperCase().startsWith('BUSY') ||
      (typeof s.utilPct === 'number' && s.utilPct >= 10)
    if (!isBusy) {
      next[s.endpoint] = typeof prevIdleMap[s.endpoint] === 'number' ? prevIdleMap[s.endpoint] : nowMs
    }
  }
  return next
}
