import type {
  AcceleratorKind,
  AvailabilityRecord,
  ColabEligibility,
  ColabSession,
  GpuTierId,
  PriorityTierEntry
} from './protocol'

export interface GpuTierSpec {
  id: GpuTierId
  apiKey: string
  kind: AcceleratorKind
  label: string
  shortLabel: string
  vramLabel: string
  rateText: string
  ratePerHr: number
  defaultEnabled: boolean
  args: string[]
}

export const GPU_TIERS: Record<GpuTierId, GpuTierSpec> = {
  H100: {
    id: 'H100',
    apiKey: 'H100',
    kind: 'gpu',
    label: 'H100',
    shortLabel: 'H100',
    vramLabel: '80G',
    rateText: '~18.1/h',
    ratePerHr: 18.1,
    defaultEnabled: true,
    args: ['--gpu', 'H100']
  },
  G4: {
    id: 'G4',
    apiKey: 'G4',
    kind: 'gpu',
    label: 'G4',
    shortLabel: 'G4',
    vramLabel: '96G',
    rateText: '~15.0/h',
    ratePerHr: 15.0,
    defaultEnabled: true,
    args: ['--gpu', 'G4']
  },
  A100: {
    id: 'A100',
    apiKey: 'A100',
    kind: 'gpu',
    label: 'A100',
    shortLabel: 'A100',
    vramLabel: '80G',
    rateText: '~11.7/h',
    ratePerHr: 11.7,
    defaultEnabled: true,
    args: ['--gpu', 'A100', '--high-mem']
  },
  L4: {
    id: 'L4',
    apiKey: 'L4',
    kind: 'gpu',
    label: 'L4',
    shortLabel: 'L4',
    vramLabel: '24G',
    rateText: '~2.2/h',
    ratePerHr: 2.2,
    defaultEnabled: true,
    args: ['--gpu', 'L4']
  },
  T4: {
    id: 'T4',
    apiKey: 'T4',
    kind: 'gpu',
    label: 'T4',
    shortLabel: 'T4',
    vramLabel: '16G',
    rateText: '~1.2/h',
    ratePerHr: 1.2,
    defaultEnabled: true,
    args: ['--gpu', 'T4']
  },
  V6E1: {
    id: 'V6E1',
    apiKey: 'V6E1',
    kind: 'tpu',
    label: 'TPU v6e',
    shortLabel: 'v6e',
    vramLabel: '32G HBM',
    rateText: '~4.1/h',
    ratePerHr: 4.1,
    defaultEnabled: false,
    args: ['--tpu', 'V6E1']
  },
  V5E1: {
    id: 'V5E1',
    apiKey: 'V5E1',
    kind: 'tpu',
    label: 'TPU v5e',
    shortLabel: 'v5e',
    vramLabel: '16G HBM',
    rateText: '~2.9/h',
    ratePerHr: 2.9,
    defaultEnabled: false,
    args: ['--tpu', 'V5E1']
  }
}

export const DEFAULT_ELIGIBLE_GPUS: readonly GpuTierId[] = ['H100', 'G4', 'A100', 'L4', 'T4']
export const DEFAULT_ELIGIBLE_TPUS: readonly GpuTierId[] = ['V6E1', 'V5E1']
export const GPU_TIER_IDS: readonly GpuTierId[] = [...DEFAULT_ELIGIBLE_GPUS, ...DEFAULT_ELIGIBLE_TPUS]

export const DEFAULT_ELIGIBILITY: ColabEligibility = {
  eligibleGpus: [...DEFAULT_ELIGIBLE_GPUS],
  ineligibleGpus: [],
  eligibleTpus: [...DEFAULT_ELIGIBLE_TPUS]
}

export const DEFAULT_LAUNCH_CHAIN: readonly PriorityTierEntry[] = GPU_TIER_IDS.map((id) => ({
  id,
  enabled: GPU_TIERS[id].defaultEnabled
}))

export function normalizeTierId(raw: string): GpuTierId | null {
  const upper = String(raw ?? '').trim().toUpperCase()
  if (!upper) return null
  if (upper === 'H100' || upper.startsWith('H100-') || upper.includes('H100')) return 'H100'
  if (upper === 'G4') return 'G4'
  if (upper === 'A100' || upper.startsWith('A100-')) return 'A100'
  if (upper === 'L4') return 'L4'
  if (upper === 'T4') return 'T4'
  if (
    upper === 'V6E1' ||
    upper === 'V6E' ||
    upper === 'V6E-1' ||
    upper === 'TPU-V6E1' ||
    upper === 'TPU V6E' ||
    upper === 'TPU V6E-1'
  ) {
    return 'V6E1'
  }
  if (
    upper === 'V5E1' ||
    upper === 'V5E' ||
    upper === 'V5E-1' ||
    upper === 'TPU-V5E1' ||
    upper === 'TPU V5E' ||
    upper === 'TPU V5E-1'
  ) {
    return 'V5E1'
  }
  return null
}

/**
 * Resolves account eligibility with a graceful full-catalog fallback when colab.log
 * has not recorded `eligibleGpus` / `eligibleTpus` yet.
 */
export function resolveEffectiveEligibility(
  eligibility?: Partial<ColabEligibility> | null
): ColabEligibility {
  if (!eligibility) {
    return {
      eligibleGpus: [...DEFAULT_ELIGIBILITY.eligibleGpus],
      ineligibleGpus: [],
      eligibleTpus: [...DEFAULT_ELIGIBILITY.eligibleTpus]
    }
  }
  const eligibleGpus = Array.isArray(eligibility.eligibleGpus) ? [...eligibility.eligibleGpus] : []
  const ineligibleGpus = Array.isArray(eligibility.ineligibleGpus)
    ? [...eligibility.ineligibleGpus]
    : []
  const eligibleTpus = Array.isArray(eligibility.eligibleTpus) ? [...eligibility.eligibleTpus] : []
  const hasAny = eligibleGpus.length > 0 || eligibleTpus.length > 0
  if (!hasAny) {
    return {
      eligibleGpus: [...DEFAULT_ELIGIBILITY.eligibleGpus],
      ineligibleGpus,
      eligibleTpus: [...DEFAULT_ELIGIBILITY.eligibleTpus]
    }
  }
  return {
    eligibleGpus,
    ineligibleGpus,
    eligibleTpus
  }
}

/**
 * Returns the canonical ordered list of known accelerators unlocked for this account.
 */
export function getUnlockedTierIds(eligibility?: ColabEligibility | null): GpuTierId[] {
  const effective = resolveEffectiveEligibility(eligibility)
  const blocked = new Set(effective.ineligibleGpus.map((g) => normalizeTierId(g) ?? g.toUpperCase()))
  const unlocked = new Set<GpuTierId>()

  for (const raw of [...effective.eligibleGpus, ...effective.eligibleTpus]) {
    const id = normalizeTierId(raw)
    if (!id) continue
    if (blocked.has(id) || blocked.has(GPU_TIERS[id].apiKey)) continue
    unlocked.add(id)
  }

  const ordered = GPU_TIER_IDS.filter((id) => unlocked.has(id))
  return ordered.length > 0 ? ordered : [...GPU_TIER_IDS]
}

/**
 * Ensures every unlocked accelerator appears exactly once, smoothly migrates legacy
 * 4-GPU chains (inserting newly discovered GPUs like H100 by canonical rank and
 * appending TPUs as disabled by default), and guarantees at least 1 entry stays enabled.
 */
export function normalizeLaunchChain(
  input?: readonly Partial<PriorityTierEntry>[] | null,
  eligibility?: ColabEligibility | null
): PriorityTierEntry[] {
  const allowedIds = getUnlockedTierIds(eligibility)
  const allowedSet = new Set<GpuTierId>(allowedIds)
  const out: PriorityTierEntry[] = []
  const seen = new Set<GpuTierId>()

  if (Array.isArray(input)) {
    for (const item of input) {
      if (!item || typeof item.id !== 'string') continue
      const normalized = normalizeTierId(item.id)
      if (!normalized || !allowedSet.has(normalized) || seen.has(normalized)) continue
      seen.add(normalized)
      out.push({ id: normalized, enabled: item.enabled !== false })
    }
  }

  const canonicalRank = (id: GpuTierId) => GPU_TIER_IDS.indexOf(id)

  for (const id of allowedIds) {
    if (seen.has(id)) continue
    seen.add(id)
    const spec = GPU_TIERS[id]
    const entry: PriorityTierEntry = { id, enabled: spec.defaultEnabled }
    if (spec.kind === 'gpu') {
      const targetRank = canonicalRank(id)
      const insertAt = out.findIndex(
        (existing) => GPU_TIERS[existing.id].kind === 'tpu' || canonicalRank(existing.id) > targetRank
      )
      if (insertAt === -1) out.push(entry)
      else out.splice(insertAt, 0, entry)
    } else {
      out.push(entry)
    }
  }

  if (out.length > 0 && !out.some((entry) => entry.enabled)) {
    const firstGpu = out.find((entry) => GPU_TIERS[entry.id].kind === 'gpu')
    if (firstGpu) firstGpu.enabled = true
    else out[0].enabled = true
  }
  return out
}

export function reorderLaunchChain(
  chain: readonly PriorityTierEntry[],
  fromIndex: number,
  toIndex: number,
  eligibility?: ColabEligibility | null
): PriorityTierEntry[] {
  const list = normalizeLaunchChain(chain, eligibility)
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
  tierId: GpuTierId,
  eligibility?: ColabEligibility | null
): { chain: PriorityTierEntry[]; changed: boolean; reason?: 'min_one' } {
  const list = normalizeLaunchChain(chain, eligibility)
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

function isColabEligibility(
  value: readonly string[] | ColabEligibility | null | undefined
): value is ColabEligibility {
  return Boolean(value) && !Array.isArray(value)
}

export function getEnabledTierIds(
  chain: readonly PriorityTierEntry[],
  ineligibleOrEligibility: readonly string[] | ColabEligibility | null = []
): GpuTierId[] {
  if (isColabEligibility(ineligibleOrEligibility)) {
    return normalizeLaunchChain(chain, ineligibleOrEligibility)
      .filter((entry) => entry.enabled)
      .map((entry) => entry.id)
  }
  const blocked = new Set((ineligibleOrEligibility ?? []).map((g) => g.toUpperCase()))
  return normalizeLaunchChain(chain)
    .filter((entry) => entry.enabled && !blocked.has(GPU_TIERS[entry.id].apiKey))
    .map((entry) => entry.id)
}

export function filterEligibleTiers(
  tiers: readonly string[],
  ineligibleOrEligibility: readonly string[] | ColabEligibility | null = []
): GpuTierSpec[] {
  const isEligibilityObj = Boolean(ineligibleOrEligibility) && !Array.isArray(ineligibleOrEligibility)
  const allowedSet = isEligibilityObj
    ? new Set<GpuTierId>(getUnlockedTierIds(ineligibleOrEligibility as ColabEligibility))
    : null
  const blocked = new Set(
    (isEligibilityObj
      ? (ineligibleOrEligibility as ColabEligibility).ineligibleGpus
      : (ineligibleOrEligibility as readonly string[] | null) ?? []
    ).map((g) => g.toUpperCase())
  )
  const out: GpuTierSpec[] = []
  const seen = new Set<GpuTierId>()
  for (const raw of tiers) {
    const id = normalizeTierId(raw)
    if (!id || seen.has(id)) continue
    const spec = GPU_TIERS[id]
    if (blocked.has(spec.apiKey)) continue
    if (allowedSet && !allowedSet.has(id)) continue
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
