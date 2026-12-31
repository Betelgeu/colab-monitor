import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { buildEfficiencySeries, summarizeAvailability24h } from '../panel/charts.mjs'
import { formatDuration, formatElapsedTimer, formatRelativeTime, resolveLang, t } from '../panel/i18n.mjs'
import {
  buildColabNotebookUrl,
  classifyAllocError,
  DEFAULT_ELIGIBILITY,
  DEFAULT_LAUNCH_CHAIN,
  filterEligibleTiers,
  getEnabledTierIds,
  getUnlockedTierIds,
  GPU_TIERS,
  normalizeLaunchChain,
  normalizeTierId,
  reorderLaunchChain,
  resolveEffectiveEligibility,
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
import type { UsagePoint } from './protocol'
import * as workerModule from './worker'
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
  const points: UsagePoint[] = [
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

test('priority reorder & toggle validation enforces at least 1 enabled accelerator', () => {
  // Default chain enables all 5 GPUs in H100 -> G4 -> A100 -> L4 -> T4 order and keeps TPUs disabled
  assert.deepEqual(getEnabledTierIds(DEFAULT_LAUNCH_CHAIN), ['H100', 'G4', 'A100', 'L4', 'T4'])
  assert.equal(DEFAULT_LAUNCH_CHAIN.find((e) => e.id === 'V6E1')?.enabled, false)
  assert.equal(DEFAULT_LAUNCH_CHAIN.find((e) => e.id === 'V5E1')?.enabled, false)

  const moved = reorderLaunchChain(DEFAULT_LAUNCH_CHAIN, 2, 0)
  assert.deepEqual(
    moved.map((e) => e.id),
    ['A100', 'H100', 'G4', 'L4', 'T4', 'V6E1', 'V5E1']
  )

  // Disable T4, L4, A100, G4 -> only H100 left
  const step1 = toggleTierInChain(DEFAULT_LAUNCH_CHAIN, 'T4')
  assert.equal(step1.changed, true)
  assert.deepEqual(getEnabledTierIds(step1.chain), ['H100', 'G4', 'A100', 'L4'])

  const step2 = toggleTierInChain(step1.chain, 'L4')
  const step3 = toggleTierInChain(step2.chain, 'A100')
  const step4 = toggleTierInChain(step3.chain, 'G4')
  assert.deepEqual(getEnabledTierIds(step4.chain), ['H100'])

  // Disabling final accelerator H100 MUST be blocked
  const blocked = toggleTierInChain(step4.chain, 'H100')
  assert.equal(blocked.changed, false)
  assert.equal(blocked.reason, 'min_one')
  assert.deepEqual(getEnabledTierIds(blocked.chain), ['H100'])

  // Enabling TPU v6e adds it to enabled launch order
  const withTpu = toggleTierInChain(DEFAULT_LAUNCH_CHAIN, 'V6E1')
  assert.equal(withTpu.changed, true)
  assert.deepEqual(getEnabledTierIds(withTpu.chain), ['H100', 'G4', 'A100', 'L4', 'T4', 'V6E1'])

  // Corrupted all-disabled input is normalized so first GPU is enabled
  const repaired = normalizeLaunchChain([
    { id: 'H100', enabled: false },
    { id: 'G4', enabled: false },
    { id: 'A100', enabled: false },
    { id: 'L4', enabled: false },
    { id: 'T4', enabled: false },
    { id: 'V6E1', enabled: false },
    { id: 'V5E1', enabled: false }
  ])
  assert.equal(repaired.filter((e) => e.enabled).length, 1)
  assert.equal(repaired[0].id, 'H100')
})

test('migrates legacy 4-GPU chains cleanly and respects dynamic colab.log eligibility', () => {
  // 1) Parse latest eligibleGpus / eligibleTpus line from colab.log
  const multiLineLog = [
    '2026-12-30 10:00:00 - DEBUG - old payload',
    '{"currentBalance":100,"eligibleGpus":["L4","T4"],"eligibleTpus":[]}',
    '2026-12-31 14:55:00 - DEBUG - latest payload',
    '{"currentBalance":954.51,"consumptionRateHourly":0,"assignmentsCount":0,"eligibleGpus":["H100","G4","A100","L4","T4"],"eligibleTpus":["V6E1","V5E1"]}'
  ].join('\n')
  const parsed = parseColabLogMetadata(multiLineLog)
  assert.deepEqual(parsed.eligibility, {
    eligibleGpus: ['H100', 'G4', 'A100', 'L4', 'T4'],
    ineligibleGpus: [],
    eligibleTpus: ['V6E1', 'V5E1']
  })

  // Fallback when colab.log has no eligibility records yet, and defensive partial persisted objects
  assert.equal(parseColabLogMetadata('no json here\n').eligibility, null)
  assert.deepEqual(resolveEffectiveEligibility(null), DEFAULT_ELIGIBILITY)
  assert.deepEqual(
    resolveEffectiveEligibility({ eligibleGpus: ['G4', 'A100', 'L4', 'T4'] }),
    {
      eligibleGpus: ['G4', 'A100', 'L4', 'T4'],
      ineligibleGpus: [],
      eligibleTpus: []
    }
  )

  // 2) Legacy 4-card user-customized chain migrates smoothly:
  // preserves custom order (A100 -> G4 -> L4) and disabled T4, inserts H100 enabled, appends TPUs disabled
  const legacyCustom = [
    { id: 'A100' as const, enabled: true },
    { id: 'G4' as const, enabled: true },
    { id: 'L4' as const, enabled: true },
    { id: 'T4' as const, enabled: false }
  ]
  const migrated = normalizeLaunchChain(legacyCustom, parsed.eligibility)
  assert.deepEqual(
    migrated.map((e) => `${e.id}:${e.enabled ? 'on' : 'off'}`),
    ['H100:on', 'A100:on', 'G4:on', 'L4:on', 'T4:off', 'V6E1:off', 'V5E1:off']
  )

  // Once H100 is explicitly disabled or moved by user, migration respects it
  const userMovedH100 = normalizeLaunchChain(
    [
      { id: 'G4', enabled: true },
      { id: 'H100', enabled: false },
      { id: 'A100', enabled: true },
      { id: 'L4', enabled: true },
      { id: 'T4', enabled: true }
    ],
    parsed.eligibility
  )
  assert.deepEqual(getEnabledTierIds(userMovedH100, parsed.eligibility), ['G4', 'A100', 'L4', 'T4'])
  assert.equal(userMovedH100[1].id, 'H100')
  assert.equal(userMovedH100[1].enabled, false)

  // 3) Account-restricted eligibility only exposes unlocked accelerators
  const restricted = {
    eligibleGpus: ['A100', 'L4', 'T4'],
    ineligibleGpus: ['H100', 'G4'],
    eligibleTpus: ['V5E1']
  }
  assert.deepEqual(getUnlockedTierIds(restricted), ['A100', 'L4', 'T4', 'V5E1'])
  const restrictedChain = normalizeLaunchChain(undefined, restricted)
  assert.deepEqual(
    restrictedChain.map((e) => `${e.id}:${e.enabled ? 'on' : 'off'}`),
    ['A100:on', 'L4:on', 'T4:on', 'V5E1:off']
  )

  // 4) CLI arguments for H100 GPU and TPU V6E1 / V5E1
  assert.deepEqual(GPU_TIERS.H100.args, ['--gpu', 'H100'])
  assert.deepEqual(GPU_TIERS.G4.args, ['--gpu', 'G4'])
  assert.deepEqual(GPU_TIERS.A100.args, ['--gpu', 'A100', '--high-mem'])
  assert.deepEqual(GPU_TIERS.L4.args, ['--gpu', 'L4'])
  assert.deepEqual(GPU_TIERS.T4.args, ['--gpu', 'T4'])
  assert.deepEqual(GPU_TIERS.V6E1.args, ['--tpu', 'V6E1'])
  assert.deepEqual(GPU_TIERS.V5E1.args, ['--tpu', 'V5E1'])
  assert.equal(GPU_TIERS.V6E1.label, 'TPU v6e')
  assert.equal(GPU_TIERS.V5E1.label, 'TPU v5e')
  assert.equal(normalizeTierId('TPU v6e'), 'V6E1')
  assert.equal(normalizeTierId('TPU-V5E1'), 'V5E1')
  assert.equal(normalizeTierId('H100'), 'H100')

  const eligibleArgs = filterEligibleTiers(['H100', 'V6E1', 'V5E1'], parsed.eligibility).map((t) => ({
    id: t.id,
    args: t.args
  }))
  assert.deepEqual(eligibleArgs, [
    { id: 'H100', args: ['--gpu', 'H100'] },
    { id: 'V6E1', args: ['--tpu', 'V6E1'] },
    { id: 'V5E1', args: ['--tpu', 'V5E1'] }
  ])

  // Availability filtering supports H100 and TPU tiers
  const availRecords = [
    { at: 1, hour: 9, tier: 'H100', outcome: 'ok' as const },
    { at: 2, hour: 9, tier: 'V6E1', outcome: 'capacity' as const }
  ]
  assert.equal(summarizeAvailability24h(availRecords, 'H100')[9].tone, 'high')
  assert.equal(summarizeAvailability24h(availRecords, 'V6E1')[9].tone, 'low')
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

test('launchCoordinator broadcasts 5-GPU step-by-step launchProgress and supports mid-flight cancel', async () => {
  // 1) 5-card ladder skips H100 (capacity) -> skips G4 (capacity) -> acquires A100 -> clears progress
  const coord = createLaunchCoordinator()
  const events: Array<{
    active: boolean
    tiers: string[]
    currentTier: string | null
    skipped: Record<string, string | undefined>
  } | null> = []

  const res = await coord.run({
    mode: 'ladder',
    tiers: ['H100', 'G4', 'A100', 'L4', 'T4'],
    startedAt: 1000,
    onProgress: (p) => {
      events.push(
        p
          ? {
              active: p.active,
              tiers: [...p.tiers],
              currentTier: p.currentTier,
              skipped: { ...p.skippedTiers }
            }
          : null
      )
    },
    tryTier: async (tier) => {
      if (tier === 'H100' || tier === 'G4') return { kind: 'skip', reason: 'capacity' }
      if (tier === 'A100') return { kind: 'ok' }
      return { kind: 'skip', reason: 'capacity' }
    }
  })

  assert.equal(res.acquiredTier, 'A100')
  assert.equal(res.cancelled, false)
  assert.equal(coord.isActive(), false)
  assert.deepEqual(events, [
    { active: true, tiers: ['H100', 'G4', 'A100', 'L4', 'T4'], currentTier: 'H100', skipped: {} },
    {
      active: true,
      tiers: ['H100', 'G4', 'A100', 'L4', 'T4'],
      currentTier: 'H100',
      skipped: { H100: 'capacity' }
    },
    {
      active: true,
      tiers: ['H100', 'G4', 'A100', 'L4', 'T4'],
      currentTier: 'G4',
      skipped: { H100: 'capacity' }
    },
    {
      active: true,
      tiers: ['H100', 'G4', 'A100', 'L4', 'T4'],
      currentTier: 'G4',
      skipped: { H100: 'capacity', G4: 'capacity' }
    },
    {
      active: true,
      tiers: ['H100', 'G4', 'A100', 'L4', 'T4'],
      currentTier: 'A100',
      skipped: { H100: 'capacity', G4: 'capacity' }
    },
    null
  ])

  // 2) Cancel aborts the in-flight tier immediately and prevents trying subsequent tiers
  const attempted: string[] = []
  let aborted = false
  const cancelEvents: Array<unknown> = []
  const cancelCoord = createLaunchCoordinator()

  const runPromise = cancelCoord.run({
    mode: 'ladder',
    tiers: ['H100', 'G4', 'A100', 'L4', 'T4'],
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

  // Wait one microtask tick for tryTier('H100') to start, then cancel
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(cancelCoord.isActive(), true)
  assert.equal(cancelCoord.cancel(), true)

  const cancelRes = await runPromise
  assert.equal(aborted, true)
  assert.equal(cancelRes.cancelled, true)
  assert.equal(cancelRes.acquiredTier, null)
  assert.deepEqual(attempted, ['H100'])
  assert.equal(cancelEvents[cancelEvents.length - 1], null)
  assert.equal(cancelCoord.isActive(), false)
})

function createFakeColabCli(dir: string, scriptBody: string): string {
  const binPath = join(dir, 'fake-colab')
  writeFileSync(binPath, `#!/bin/sh\n${scriptBody}\n`, 'utf8')
  chmodSync(binPath, 0o755)
  return binPath
}

test('worker integration: activate, loadPersistedState, getState, refresh, updateSettings, and launchChain migration', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'colab-monitor-worker-test-'))
  try {
    const fakeBin = createFakeColabCli(
      dir,
      `
case "$1" in
  usage)
    echo "Current balance: 954.51 compute units"
    echo "Usage rate: 11.70/hr"
    echo "Active assignments: 1"
    ;;
  sessions)
    echo "[gpu-a100] ep-a100 | Hardware: A100 | Shape: High-RAM | Variant: GPU"
    ;;
  status)
    echo "[gpu-a100] ep-a100 | Hardware: A100 | Shape: High-RAM | Variant: GPU | Status: BUSY (train.py)"
    ;;
  ssh)
    echo "72, 40960, 81920"
    ;;
  *)
    exit 0
    ;;
esac
`
    )

    const persistedStartedAt = 1_700_000_000_000
    const host = mockHost({
      settings: {
        language: 'zh-CN',
        autoRefresh: false,
        refreshIntervalSec: 300,
        lowBalanceThreshold: 50,
        idleAlertMinutes: 15,
        colabBinPath: fakeBin
      },
      storage: {
        'colab-monitor:state': {
          status: 'ok',
          balance: 955.0,
          usageRate: 0,
          activeAssignments: 0,
          sessions: [],
          lastUpdated: persistedStartedAt,
          error: null,
          errorKind: 'none',
          colabPath: fakeBin,
          idleSinceByEndpoint: {}
        },
        'colab-monitor:session-meta': {
          'ep-a100': { startedAt: persistedStartedAt, cuSpent: 1.5 }
        },
        'colab-monitor:launch-chain': [
          { id: 'A100', enabled: true },
          { id: 'G4', enabled: true },
          { id: 'L4', enabled: true },
          { id: 'T4', enabled: false }
        ]
      }
    })

    const w = await mountWorker(workerModule, { host })
    try {
      const initial = await w.request('colab.getState', { locale: 'zh-CN' })
      assert.equal(
        initial.launchChain.some((entry) => entry.id === 'G4' && entry.enabled === true),
        true
      )
      assert.equal(
        initial.launchChain.some((entry) => entry.id === 'H100' && entry.enabled === true),
        true
      )

      const refreshed = await w.request('colab.refresh', { silent: false, locale: 'zh-CN' })
      assert.equal(refreshed.status, 'ok')
      assert.equal(refreshed.error, null)
      assert.equal(refreshed.balance, 954.51)
      assert.equal(refreshed.activeAssignments, 1)
      assert.equal(refreshed.sessions.length, 1)
      assert.equal(refreshed.sessions[0].endpoint, 'ep-a100')
      assert.equal(refreshed.sessions[0].utilPct, 72)
      assert.equal(refreshed.sessions[0].utilSource, 'nvidia-smi')
      assert.equal(refreshed.sessions[0].vramUsedGb, 40)
      assert.equal(refreshed.sessions[0].vramTotalGb, 80)
      assert.equal(refreshed.sessions[0].startedAt, persistedStartedAt)
      assert.equal(refreshed.sessions[0].sessionCuSpent, 1.99)
      assert.equal(
        refreshed.launchChain.some((entry) => entry.id === 'G4' && entry.enabled === true),
        true
      )

      // Updating settings persists and updates snapshot
      const updatedSettings = await w.request('colab.updateSettings', {
        language: 'en',
        lowBalanceThreshold: 120,
        idleAlertMinutes: 10
      })
      assert.equal(updatedSettings.settings.language, 'en')
      assert.equal(updatedSettings.settings.lowBalanceThreshold, 120)
      assert.equal(updatedSettings.settings.idleAlertMinutes, 10)
      assert.equal(host.data().settings.lowBalanceThreshold, 120)

      // Respect explicit user disable of G4 across subsequent refreshes
      const withoutG4 = refreshed.launchChain.map((entry) =>
        entry.id === 'G4' ? { ...entry, enabled: false } : entry
      )
      const afterChainUpdate = await w.request('colab.updateLaunchChain', { chain: withoutG4 })
      assert.equal(
        afterChainUpdate.launchChain.find((entry) => entry.id === 'G4')?.enabled,
        false
      )
      const refreshedAgain = await w.request('colab.refresh', { silent: true })
      assert.equal(refreshedAgain.status, 'ok')
      assert.equal(
        refreshedAgain.launchChain.find((entry) => entry.id === 'G4')?.enabled,
        false
      )

      assert.deepEqual(w.refusals, [])
      assert.equal(
        w.logs.some((line) => line.includes('refresh failed') || line.includes('skipped:')),
        false
      )
    } finally {
      await w.deactivate()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('worker integration: colab.launch and all notifications.show calls conform to Orca host schema with zero refusals', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'colab-monitor-launch-test-'))
  try {
    const markerFile = join(dir, 'launched')
    const fakeBin = createFakeColabCli(
      dir,
      `
MARKER="${markerFile}"
case "$1" in
  usage)
    echo "Current balance: 42.00 compute units"
    if [ -f "$MARKER" ]; then
      echo "Usage rate: 15.00/hr"
      echo "Active assignments: 1"
    else
      echo "Usage rate: 0.00/hr"
      echo "Active assignments: 0"
    fi
    ;;
  sessions)
    if [ -f "$MARKER" ]; then
      echo "[gpu-test] ep-g4-1 | Hardware: G4 | Shape: High-RAM | Variant: GPU"
    fi
    ;;
  status)
    if [ -f "$MARKER" ]; then
      echo "[gpu-test] ep-g4-1 | Hardware: G4 | Shape: High-RAM | Variant: GPU | Status: IDLE"
    fi
    ;;
  ssh)
    echo "0, 1024, 98304"
    ;;
  new)
    if printf '%s\n' "$@" | grep -qx "H100"; then
      echo "HTTP 503 capacity unavailable" >&2
      exit 1
    fi
    touch "$MARKER"
    echo "Allocated G4"
    ;;
  *)
    exit 0
    ;;
esac
`
    )

    const thirtyMinsAgo = Date.now() - 30 * 60_000
    const host = mockHost({
      settings: {
        language: 'en',
        autoRefresh: false,
        refreshIntervalSec: 300,
        lowBalanceThreshold: 50,
        idleAlertMinutes: 15,
        colabBinPath: fakeBin
      },
      storage: {
        'colab-monitor:state': {
          status: 'ok',
          balance: 42.0,
          usageRate: 0,
          activeAssignments: 0,
          sessions: [],
          lastUpdated: thirtyMinsAgo,
          error: null,
          errorKind: 'none',
          colabPath: fakeBin,
          idleSinceByEndpoint: { 'ep-g4-1': thirtyMinsAgo }
        }
      }
    })

    const w = await mountWorker(workerModule, { host })
    try {
      // Wait for initial silent refresh to complete cleanly
      const boot = await w.request('colab.refresh', { silent: true })
      assert.equal(boot.status, 'ok')

      // Launch ladder: H100 -> 503 capacity skip -> G4 -> acquired + ready notification + idle alert
      const launched = await w.request('colab.launch', {
        tiers: ['H100', 'G4'],
        mode: 'ladder',
        sessionName: 'gpu-test'
      })
      assert.equal(launched.status, 'ok')
      assert.equal(launched.error, null)
      assert.equal(launched.sessions.length, 1)
      assert.equal(launched.sessions[0].hardware, 'G4')
      assert.deepEqual(
        launched.availability.map((r) => `${r.tier}:${r.outcome}`),
        ['H100:capacity', 'G4:ok']
      )

      const notifCalls = host.callsOf('notifications.show') as Array<Record<string, unknown>>
      assert.ok(notifCalls.length >= 2, `expected low-balance + ready notifications, got ${notifCalls.length}`)
      assert.equal(
        notifCalls.some((p) => String(p.title).includes('Low')),
        true
      )
      assert.equal(
        notifCalls.some((p) => String(p.title).includes('G4 Ready')),
        true
      )
      for (const params of notifCalls) {
        assert.equal('tone' in params, false, 'notifications.show must not pass unsupported tone key')
        assert.equal(typeof params.title, 'string')
      }

      assert.deepEqual(w.refusals, [])
      assert.equal(
        w.logs.some((line) => line.includes('notification skipped')),
        false,
        `unexpected notification error logs: ${w.logs.join('; ')}`
      )
    } finally {
      await w.deactivate()
    }

    // Also verify idle alert notification path against Orca host schema (markerFile already exists -> ep-g4-1 is IDLE)
    const idleHost = mockHost({
      settings: {
        language: 'en',
        autoRefresh: false,
        refreshIntervalSec: 300,
        lowBalanceThreshold: 0,
        idleAlertMinutes: 15,
        colabBinPath: fakeBin
      },
      storage: {
        'colab-monitor:state': {
          status: 'ok',
          balance: 42.0,
          usageRate: 15.0,
          activeAssignments: 1,
          sessions: [],
          lastUpdated: thirtyMinsAgo,
          error: null,
          errorKind: 'none',
          colabPath: fakeBin,
          idleSinceByEndpoint: { 'ep-g4-1': thirtyMinsAgo }
        }
      }
    })
    const wIdle = await mountWorker(workerModule, { host: idleHost })
    try {
      const idleSnap = await wIdle.request('colab.refresh', { silent: true })
      assert.equal(idleSnap.status, 'ok')
      const idleNotifs = idleHost.callsOf('notifications.show') as Array<Record<string, unknown>>
      assert.equal(
        idleNotifs.some((p) => String(p.title).includes('Idle Runtime Alert')),
        true
      )
      for (const params of idleNotifs) {
        assert.equal('tone' in params, false, 'idle notifications.show must not pass unsupported tone key')
      }
      assert.deepEqual(wIdle.refusals, [])
      assert.equal(
        wIdle.logs.some((line) => line.includes('notification skipped')),
        false
      )
    } finally {
      await wIdle.deactivate()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
