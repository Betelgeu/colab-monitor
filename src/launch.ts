import type { GpuTierId, LaunchProgress, SkipReason } from './protocol'

export type TierAttemptOutcome =
  | { kind: 'ok' }
  | { kind: 'auth'; message: string }
  | { kind: 'skip'; reason: SkipReason }

export interface LaunchRunResult {
  acquiredTier: GpuTierId | null
  cancelled: boolean
  authError: string | null
  finalProgress: LaunchProgress | null
}

/**
 * Coordinates single-flight priority-ladder GPU launching with step-by-step
 * `LaunchProgress` snapshots and immediate mid-flight cancellation.
 */
export function createLaunchCoordinator() {
  let active = false
  let cancelRequested = false
  let activeAbort: (() => void) | null = null

  async function run(params: {
    mode: 'ladder' | 'single'
    tiers: readonly GpuTierId[]
    startedAt?: number
    tryTier: (tier: GpuTierId, setAbort: (fn: (() => void) | null) => void) => Promise<TierAttemptOutcome>
    onProgress: (progress: LaunchProgress | null) => void | Promise<void>
  }): Promise<LaunchRunResult> {
    if (active) {
      return { acquiredTier: null, cancelled: false, authError: null, finalProgress: null }
    }
    active = true
    cancelRequested = false
    activeAbort = null

    const startedAt = params.startedAt ?? Date.now()
    const tiers = [...params.tiers]
    const skippedTiers: Partial<Record<GpuTierId, SkipReason>> = {}

    try {
      for (const tier of tiers) {
        if (cancelRequested) break

        await params.onProgress({
          active: true,
          mode: params.mode,
          startedAt,
          tiers,
          currentTier: tier,
          skippedTiers: { ...skippedTiers },
          message: null
        })

        const outcome = await params.tryTier(tier, (abortFn) => {
          activeAbort = abortFn
        })
        activeAbort = null

        if (cancelRequested) break

        if (outcome.kind === 'ok') {
          await params.onProgress(null)
          return { acquiredTier: tier, cancelled: false, authError: null, finalProgress: null }
        }

        if (outcome.kind === 'auth') {
          await params.onProgress(null)
          return {
            acquiredTier: null,
            cancelled: false,
            authError: outcome.message,
            finalProgress: null
          }
        }

        skippedTiers[tier] = outcome.reason
        await params.onProgress({
          active: true,
          mode: params.mode,
          startedAt,
          tiers,
          currentTier: tier,
          skippedTiers: { ...skippedTiers },
          message: null
        })
      }

      if (cancelRequested) {
        await params.onProgress(null)
        return { acquiredTier: null, cancelled: true, authError: null, finalProgress: null }
      }

      const exhausted: LaunchProgress = {
        active: false,
        mode: params.mode,
        startedAt,
        tiers,
        currentTier: null,
        skippedTiers: { ...skippedTiers },
        message: 'exhausted'
      }
      await params.onProgress(exhausted)
      return { acquiredTier: null, cancelled: false, authError: null, finalProgress: exhausted }
    } finally {
      active = false
      activeAbort = null
    }
  }

  function cancel(): boolean {
    if (!active) return false
    cancelRequested = true
    try {
      activeAbort?.()
    } catch {
      // Ignore abort errors on already-exited processes
    }
    activeAbort = null
    return true
  }

  return {
    run,
    cancel,
    isActive: () => active
  }
}
