import { assert, test } from 'orca/testing'
import { buildEfficiencySeries, summarizeAvailability24h } from '../panel/charts.mjs'
import { formatDuration, formatElapsedTimer, formatRelativeTime, resolveLang, t } from '../panel/i18n.mjs'
import {
  buildColabNotebookUrl,
  classifyAllocError,
  DEFAULT_LAUNCH_CHAIN,
  filterEligibleTiers,
  getEnabledTierIds,
  normalizeLaunchChain,
  reorderLaunchChain,
  summarizeAvailabilityByHour,
  toggleTierInChain,
  updateIdleTracker
} from './allocator'
import { createLaunchCoordinator } from './launch'
import { chooseOwnKey, pluginKeyFromPath } from './open-panel'
import {
  computeHealthLevel,
  DAY_MS,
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
import { createRefreshRunner, resolveColabBin } from './worker'

test('activeRefresh lock recovers after early missing-CLI return and thrown errors', async () => {
  let cliAvailable = false
  let calls = 0

  const runner = createRefreshRunner(async () => {
    calls += 1
    if (!cliAvailable) {
      // Mirrors the historical bug where an early return before try/finally left activeRefresh stuck forever
      return { status: 'error', errorKind: 'missing_cli' }
    }
    return { status: 'ok', errorKind: 'none' }
  })

  const first = await runner.run()
  assert.equal(first.errorKind, 'missing_cli')
  assert.equal(runner.isRunning(), false)

  // Once CLI becomes available, the next refresh MUST execute instead of returning the cached missing_cli promise
  cliAvailable = true
  const second = await runner.run()
  assert.equal(second.status, 'ok')
  assert.equal(calls, 2)
  assert.equal(runner.isRunning(), false)

  // Thrown errors must also clear the lock
  let shouldThrow = true
  const errRunner = createRefreshRunner(async () => {
    if (shouldThrow) throw new Error('boom')
    return 'recovered'
  })
  await assert.rejects(() => errRunner.run(), /boom/)
  assert.equal(errRunner.isRunning(), false)
  shouldThrow = false
  assert.equal(await errRunner.run(), 'recovered')

  // Concurrent calls coalesce into one in-flight execution, then release
  let slowCalls = 0
  const slowRunner = createRefreshRunner(async () => {
    slowCalls += 1
    await new Promise((r) => setTimeout(r, 15))
    return slowCalls
  })
  const [a, b] = await Promise.all([slowRunner.run(), slowRunner.run()])
  assert.equal(a, 1)
  assert.equal(b, 1)
  assert.equal(slowRunner.isRunning(), false)
  assert.equal(await slowRunner.run(), 2)
})

test('resolveColabBin checks only standard public paths and user override', () => {
  const checked: string[] = []
  const missing = resolveColabBin(
    '',
    (p) => {
      checked.push(p)
      return false
    },
    '/home/tester'
  )
  assert.equal(missing, null)
  assert.deepEqual(checked, [
    '/home/tester/.local/bin/colab',
    '/opt/homebrew/bin/colab',
    '/usr/local/bin/colab'
  ])
  assert.equal(
    checked.some((p) => p.toLowerCase().includes('geminidock')),
    false
  )

  const custom = resolveColabBin('~/bin/colab', (p) => p === '/home/tester/bin/colab', '/home/tester')
  assert.equal(custom, '/home/tester/bin/colab')
})

test('parses colab usage, sessions, nvidia-smi CSV, kernel fallback, and colab url', () => {
  const sample = `Current balance: 954.87 compute units\nUsage rate: 11.70/hr\nActive assignments: 1\n`
  assert.deepEqual(parseUsageOutput(sample), {
    balance: 954.87,
    usageRate: 11.7,
    activeAssignments: 1
  })
  assert.equal(parseUsageOutput('invalid'), null)

  const server = parseSessionLines(
    '[?] ep-123 | Hardware: A100 | Shape: High-RAM | Variant: GPU\n[gpu2] ep-456 | Hardware: T4 | Shape: Standard | Variant: GPU\n'
  )
  const local = parseSessionLines(
    '[gpu1] ep-123 | Hardware: A100 | Shape: High-RAM | Variant: GPU | Status: BUSY (train.py)\n'
  )
  const merged = mergeSessions(server, local)
  assert.equal(merged.length, 2)
  assert.equal(merged[0].name, 'gpu1')
  assert.equal(merged[0].isOrphan, false)
  assert.equal(merged[0].status, 'BUSY (train.py)')
  assert.equal(merged[1].name, 'gpu2')

  assert.deepEqual(parseNvidiaSmiOutput('86, 55296, 81920\n'), {
    utilPct: 86,
    vramUsedGb: 54,
    vramTotalGb: 80
  })
  assert.deepEqual(parseNvidiaSmiOutput('Warning: motd\n80, 20480, 40960\n40, 10240, 40960\n'), {
    utilPct: 60,
    vramUsedGb: 30,
    vramTotalGb: 80
  })
  assert.equal(parseNvidiaSmiOutput('SSH connection refused'), null)

  assert.equal(deriveKernelUtil('BUSY (train.py)'), 100)
  assert.equal(deriveKernelUtil('IDLE'), 0)
  assert.equal(deriveKernelUtil('ACTIVE'), null)

  assert.equal(
    parseColabUrlOutput('Notebook URL: https://colab.research.google.com/drive/abc123\n'),
    'https://colab.research.google.com/drive/abc123'
  )
})

test('water-level efficiency chart aggregates weighted utilization and skips idle buckets', () => {
  const now = new Date(2026, 11, 20, 18, 0, 0).getTime()
  const HOUR = 60 * 60 * 1000

  // Empty data produces zero active bars (never fabricates bars)
  const empty = buildEfficiencySeries({ usagePoints: [], dailyUsage: [], range: '7D', nowMs: now })
  assert.equal(empty.activeCount, 0)
  assert.equal(empty.totalCu, 0)
  assert.equal(empty.avgUtilPct, null)
  assert.equal(empty.buckets.every((b) => b.active === false), true)

  // Weighted average inside one 12h bucket: 30 CU @ 80% + 10 CU @ 20% = 65%
  // Separate bucket: 20 CU @ 30% -> low util (isHighUtil = false)
  // Zero-delta point in another bucket MUST remain inactive (idle)
  const points = [
    { at: now - 3 * HOUR, deltaCu: 30, usageRate: 11.7, balance: 920, utilPct: 80, utilSource: 'nvidia-smi', hardware: 'A100' },
    { at: now - 2 * HOUR, deltaCu: 10, usageRate: 11.7, balance: 910, utilPct: 20, utilSource: 'kernel-state', hardware: 'A100' },
    { at: now - 30 * HOUR, deltaCu: 20, usageRate: 2.2, balance: 950, utilPct: 30, utilSource: 'nvidia-smi', hardware: 'L4' },
    { at: now - 60 * HOUR, deltaCu: 0, usageRate: 0, balance: 970, utilPct: null, utilSource: null, hardware: null }
  ]

  const series7d = buildEfficiencySeries({ usagePoints: points, range: '7D', nowMs: now, lang: 'zh-CN' })
  assert.equal(series7d.buckets.length, 14)
  assert.equal(series7d.activeCount, 2)
  assert.equal(series7d.totalCu, 60)
  // Overall weighted avg = (30*80 + 10*20 + 20*30) / 60 = 3200 / 60 = 53%
  assert.equal(series7d.avgUtilPct, 53)

  const activeBuckets = series7d.buckets.filter((b) => b.active)
  assert.equal(activeBuckets.length, 2)

  // Low-util bucket (20 CU, 30%)
  const lowBucket = activeBuckets[0]
  assert.equal(lowBucket.deltaCu, 20)
  assert.equal(lowBucket.heightRatio, 0.5)
  assert.equal(lowBucket.utilPct, 30)
  assert.equal(lowBucket.isHighUtil, false)

  // High-util bucket (40 CU, 65%, nvidia-smi takes precedence over kernel-state)
  const highBucket = activeBuckets[1]
  assert.equal(highBucket.deltaCu, 40)
  assert.equal(highBucket.heightRatio, 1)
  assert.equal(highBucket.utilPct, 65)
  assert.equal(highBucket.isHighUtil, true)
  assert.equal(highBucket.utilSource, 'nvidia-smi')

  // All 12 remaining slots are strictly idle (no bar rendered)
  const idleBuckets = series7d.buckets.filter((b) => !b.active)
  assert.equal(idleBuckets.length, 12)
  assert.equal(idleBuckets.every((b) => b.deltaCu === 0 && b.heightRatio === 0 && b.utilPct === null), true)

  // 30D aggregation from dailyUsage rollups
  let rollups = upsertDailyUsage([], points[0], now)
  rollups = upsertDailyUsage(rollups, points[1], now)
  rollups = upsertDailyUsage(rollups, points[2], now)
  const series30d = buildEfficiencySeries({ dailyUsage: rollups, range: '30D', nowMs: now })
  assert.equal(series30d.totalCu, 60)
  assert.equal(series30d.avgUtilPct, 53)
  assert.ok(series30d.activeCount >= 1)

  const seriesAll = buildEfficiencySeries({ dailyUsage: rollups, range: 'ALL', nowMs: now })
  assert.equal(seriesAll.totalCu, 60)
  assert.equal(seriesAll.avgUtilPct, 53)
})

test('prunes old usage points beyond 7 days and deduplicates idle samples', () => {
  const now = 1_750_000_000_000
  const oldPoint = {
    at: now - 8 * DAY_MS,
    deltaCu: 1,
    usageRate: 1,
    balance: 500,
    utilPct: 50,
    utilSource: 'nvidia-smi' as const,
    hardware: 'L4'
  }
  const freshPoint = {
    at: now - 1000,
    deltaCu: 0,
    usageRate: 0,
    balance: 499,
    utilPct: null,
    utilSource: null,
    hardware: null
  }
  const pruned = pruneUsagePoints([oldPoint, freshPoint], now)
  assert.equal(pruned.length, 1)
  assert.equal(pruned[0].at, freshPoint.at)

  assert.equal(
    shouldRecordUsagePoint([freshPoint], { ...freshPoint, at: now + 30_000 }),
    false
  )
  assert.equal(
    shouldRecordUsagePoint([freshPoint], { ...freshPoint, at: now + 30_000, deltaCu: 0.25 }),
    true
  )
})

test('24h launch success rate filters per GPU including legacy A100-80/40 normalization', () => {
  const records = [
    { at: 1, hour: 2, tier: 'G4', outcome: 'ok' as const },
    { at: 2, hour: 2, tier: 'G4', outcome: 'capacity' as const },
    { at: 3, hour: 2, tier: 'G4', outcome: 'entitlement' as const },
    { at: 4, hour: 8, tier: 'A100-80', outcome: 'ok' as const },
    { at: 5, hour: 8, tier: 'A100-40', outcome: 'ok' as const },
    { at: 6, hour: 18, tier: 'L4', outcome: 'capacity' as const }
  ]

  const all = summarizeAvailabilityByHour(records, 'ALL')
  assert.equal(all[2].ok, 1)
  assert.equal(all[2].total, 2)
  assert.equal(all[2].rate, 0.5)
  assert.equal(all[8].rate, 1)
  assert.equal(all[18].rate, 0)
  assert.equal(all[12].rate, null)

  const a100 = summarizeAvailability24h(records, 'A100')
  assert.equal(a100[8].ok, 2)
  assert.equal(a100[8].tone, 'high')
  assert.equal(a100[2].total, 0)
  assert.equal(a100[2].tone, 'empty')

  const l4 = summarizeAvailability24h(records, 'L4')
  assert.equal(l4[18].tone, 'low')
})

test('priority reorder & toggle validation enforces at least 1 enabled GPU', () => {
  const moved = reorderLaunchChain(DEFAULT_LAUNCH_CHAIN, 2, 0)
  assert.deepEqual(
    moved.map((e) => e.id),
    ['L4', 'G4', 'A100', 'T4']
  )

  // Disable T4 -> G4, A100, L4 remain enabled
  const step1 = toggleTierInChain(DEFAULT_LAUNCH_CHAIN, 'T4')
  assert.equal(step1.changed, true)
  assert.deepEqual(getEnabledTierIds(step1.chain), ['G4', 'A100', 'L4'])

  // Disable L4 and A100 -> only G4 left
  const step2 = toggleTierInChain(step1.chain, 'L4')
  const step3 = toggleTierInChain(step2.chain, 'A100')
  assert.deepEqual(getEnabledTierIds(step3.chain), ['G4'])

  // Disabling final GPU G4 MUST be blocked
  const blocked = toggleTierInChain(step3.chain, 'G4')
  assert.equal(blocked.changed, false)
  assert.equal(blocked.reason, 'min_one')
  assert.deepEqual(getEnabledTierIds(blocked.chain), ['G4'])

  // Corrupted all-disabled input is normalized so first GPU is enabled
  const repaired = normalizeLaunchChain([
    { id: 'G4', enabled: false },
    { id: 'A100', enabled: false },
    { id: 'L4', enabled: false },
    { id: 'T4', enabled: false }
  ])
  assert.equal(repaired.filter((e) => e.enabled).length, 1)
  assert.equal(repaired[0].id, 'G4')
})

test('parses eligibility, computes health levels, classifies alloc errors, and resolves i18n', () => {
  const log = [
    '2026-11-26 17:10:52,134 - DEBUG - body',
    '{"currentBalance":200,"eligibleGpus":["G4","A100","L4","T4"],"ineligibleGpus":["H100"],"eligibleTpus":["V6E1"]}'
  ].join('\n')
  const meta = parseColabLogMetadata(log)
  assert.deepEqual(meta.eligibility, {
    eligibleGpus: ['G4', 'A100', 'L4', 'T4'],
    ineligibleGpus: ['H100'],
    eligibleTpus: ['V6E1']
  })

  const settings = {
    language: 'auto' as const,
    autoRefresh: true,
    refreshIntervalSec: 300,
    lowBalanceThreshold: 50,
    idleAlertMinutes: 15,
    colabBinPath: ''
  }
  assert.equal(
    computeHealthLevel({ status: 'ok', balance: 30, usageRate: 0, activeAssignments: 0, settings }),
    'critical'
  )
  assert.equal(
    computeHealthLevel({ status: 'ok', balance: 200, usageRate: 11.7, activeAssignments: 1, settings }),
    'strained'
  )
  assert.equal(
    computeHealthLevel({ status: 'ok', balance: 200, usageRate: 0, activeAssignments: 0, settings }),
    'ok'
  )

  assert.equal(classifyAllocError('Backend rejected accelerator G4 (HTTP 400)'), 'entitlement')
  assert.equal(classifyAllocError('Backend returned HTTP 503 capacity unavailable'), 'capacity')
  assert.equal(classifyAllocError('Allocation request timed out'), 'timeout')
  assert.equal(classifyAllocError('HTTP 401 unauthorized oauth token'), 'auth')
  assert.equal(filterEligibleTiers(['G4', 'A100', 'G4'], ['G4']).map((x) => x.id).join(','), 'A100')
  assert.ok(buildColabNotebookUrl('ep-demo').includes('/tun/m/ep-demo'))

  const idleMap = updateIdleTracker(
    { 'ep-1': 1000 },
    [
      {
        name: 's1',
        endpoint: 'ep-1',
        hardware: 'A100',
        shape: 'High-RAM',
        variant: 'GPU',
        status: 'IDLE',
        isOrphan: false,
        utilPct: 0,
        utilSource: 'nvidia-smi',
        vramUsedGb: 1,
        vramTotalGb: 80,
        startedAt: 1000,
        sessionCuSpent: 0.5
      },
      {
        name: 's2',
        endpoint: 'ep-2',
        hardware: 'L4',
        shape: 'Standard',
        variant: 'GPU',
        status: 'BUSY (run.py)',
        isOrphan: false,
        utilPct: 86,
        utilSource: 'nvidia-smi',
        vramUsedGb: 12,
        vramTotalGb: 24,
        startedAt: 1000,
        sessionCuSpent: 1.2
      }
    ],
    5000
  )
  assert.deepEqual(idleMap, { 'ep-1': 1000 })

  assert.equal(
    pluginKeyFromPath(
      '/Users/demo/Library/Application Support/Orca/plugins/Denszh.colab-monitor/abc123def4567890/src/open-panel.ts',
      'colab-monitor'
    ),
    'Denszh.colab-monitor'
  )
  assert.equal(
    chooseOwnKey(
      [{ key: 'Denszh.colab-monitor', status: 'running', isDev: false, panels: true }],
      'Denszh.colab-monitor',
      'colab-monitor'
    ),
    'Denszh.colab-monitor'
  )

  assert.equal(resolveLang('auto', 'zh-CN'), 'zh-CN')
  assert.equal(resolveLang('en', 'zh-CN'), 'en')
  assert.equal(t('zh-CN', 'eff.title'), '算力效率')
  assert.equal(formatDuration(24 * 60_000), '24m')
  assert.equal(formatDuration(95 * 60_000), '1h 35m')
  assert.equal(formatElapsedTimer(12_400), '00:12')
  assert.equal(formatElapsedTimer(125_000), '02:05')
  assert.equal(formatRelativeTime('en', 10_000, 15_000), 'just now')
})

test('launchCoordinator broadcasts step-by-step launchProgress and supports mid-flight cancel', async () => {
  // 1) Ladder skips G4 (capacity) -> acquires A100 -> clears progress
  const coord = createLaunchCoordinator()
  const events: Array<{ active: boolean; currentTier: string | null; skipped: Record<string, string | undefined> } | null> = []

  const res = await coord.run({
    mode: 'ladder',
    tiers: ['G4', 'A100', 'L4', 'T4'],
    startedAt: 1000,
    onProgress: (p) => {
      events.push(
        p ? { active: p.active, currentTier: p.currentTier, skipped: { ...p.skippedTiers } } : null
      )
    },
    tryTier: async (tier) => {
      if (tier === 'G4') return { kind: 'skip', reason: 'capacity' }
      if (tier === 'A100') return { kind: 'ok' }
      return { kind: 'skip', reason: 'capacity' }
    }
  })

  assert.equal(res.acquiredTier, 'A100')
  assert.equal(res.cancelled, false)
  assert.equal(coord.isActive(), false)
  assert.deepEqual(events, [
    { active: true, currentTier: 'G4', skipped: {} },
    { active: true, currentTier: 'G4', skipped: { G4: 'capacity' } },
    { active: true, currentTier: 'A100', skipped: { G4: 'capacity' } },
    null
  ])

  // 2) Cancel aborts the in-flight tier immediately and prevents trying subsequent tiers
  const attempted: string[] = []
  let aborted = false
  const cancelEvents: Array<unknown> = []
  const cancelCoord = createLaunchCoordinator()

  const runPromise = cancelCoord.run({
    mode: 'ladder',
    tiers: ['G4', 'A100', 'L4'],
    startedAt: 2000,
    onProgress: (p) => {
      cancelEvents.push(p ? p.currentTier : null)
    },
    tryTier: async (tier, setAbort) => {
      attempted.push(tier)
      return new Promise((resolve) => {
        setAbort(() => {
          aborted = true
          resolve({ kind: 'skip', reason: 'error' })
        })
      })
    }
  })

  // Wait one microtask tick for tryTier('G4') to start, then cancel
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(cancelCoord.isActive(), true)
  assert.equal(cancelCoord.cancel(), true)

  const cancelRes = await runPromise
  assert.equal(aborted, true)
  assert.equal(cancelRes.cancelled, true)
  assert.equal(cancelRes.acquiredTier, null)
  assert.deepEqual(attempted, ['G4'])
  assert.equal(cancelEvents[cancelEvents.length - 1], null)
  assert.equal(cancelCoord.isActive(), false)
})
