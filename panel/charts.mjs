// Pure data aggregation and rendering helpers for Colab Monitor (zero DOM dependencies).

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

export const HIGH_UTIL_THRESHOLD = 50

function pad2(n) {
  return String(n).padStart(2, '0')
}

function formatMonthDay(ms) {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

function formatHourRange(startMs, endMs) {
  const s = new Date(startMs)
  const e = new Date(endMs)
  return `${pad2(s.getHours())}:00–${pad2(e.getHours())}:00`
}

function formatHalfDayLabel(startMs, lang) {
  const d = new Date(startMs)
  const md = `${d.getMonth() + 1}/${d.getDate()}`
  const isAm = d.getHours() < 12
  if (lang === 'zh-CN') return `${md} ${isAm ? '上午' : '下午'}`
  return `${md} ${isAm ? 'AM' : 'PM'}`
}

function pickSource(prev, next) {
  if (prev === 'nvidia-smi' || next === 'nvidia-smi') return 'nvidia-smi'
  return prev ?? next ?? null
}

function localMidnight(ms) {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime()
}

function normalizeDailyEntries(usagePoints, dailyUsage) {
  // Prefer dailyUsage entries when present; also fold in any usagePoints days not yet in dailyUsage.
  const byDate = new Map()
  for (const r of Array.isArray(dailyUsage) ? dailyUsage : []) {
    if (!r || typeof r.ts !== 'number' || typeof r.deltaCu !== 'number') continue
    if (r.deltaCu <= 0) continue
    byDate.set(r.date ?? String(r.ts), {
      ts: r.ts,
      deltaCu: r.deltaCu,
      weightedUtilSum: r.weightedUtilSum ?? 0,
      weightedUtilCu: r.weightedUtilCu ?? 0,
      utilSource: r.utilSource ?? null
    })
  }

  // Fallback synthesis from usagePoints if dailyUsage is empty
  if (byDate.size === 0 && Array.isArray(usagePoints)) {
    for (const p of usagePoints) {
      if (!p || typeof p.at !== 'number' || typeof p.deltaCu !== 'number' || p.deltaCu <= 0) continue
      const ts = localMidnight(p.at)
      const key = String(ts)
      let row = byDate.get(key)
      if (!row) {
        row = { ts, deltaCu: 0, weightedUtilSum: 0, weightedUtilCu: 0, utilSource: null }
        byDate.set(key, row)
      }
      row.deltaCu += p.deltaCu
      if (typeof p.utilPct === 'number' && Number.isFinite(p.utilPct)) {
        row.weightedUtilSum += p.deltaCu * p.utilPct
        row.weightedUtilCu += p.deltaCu
      }
      row.utilSource = pickSource(row.utilSource, p.utilSource)
    }
  }

  return [...byDate.values()].sort((a, b) => a.ts - b.ts)
}

/**
 * Aggregates compute usage into water-level efficiency buckets for 1D, 7D, 30D, or ALL.
 *
 * Strict semantics:
 * - Idle buckets (`deltaCu === 0`) have `active: false` and MUST NOT render any bar.
 * - Active buckets compute CU-weighted average GPU utilization (`0-100`).
 * - Outer capsule `heightRatio` is normalized against the window's peak bucket `deltaCu`.
 * - Water fill color: `isHighUtil = utilPct >= 50`.
 */
export function buildEfficiencySeries({
  usagePoints = [],
  dailyUsage = [],
  range = '7D',
  nowMs = Date.now(),
  lang = 'zh-CN'
} = {}) {
  const safeRange = ['1D', '7D', '30D', 'ALL'].includes(range) ? range : '7D'
  const points = Array.isArray(usagePoints) ? usagePoints : []

  let rawBuckets = []

  if (safeRange === '1D' || safeRange === '7D') {
    const slotCount = safeRange === '1D' ? 12 : 14
    const slotMs = safeRange === '1D' ? 2 * HOUR_MS : 12 * HOUR_MS
    // Align end to the next boundary so the current slot covers nowMs cleanly
    const endMs = Math.ceil(nowMs / slotMs) * slotMs
    const startMs = endMs - slotCount * slotMs

    rawBuckets = Array.from({ length: slotCount }, (_, idx) => {
      const bStart = startMs + idx * slotMs
      const bEnd = bStart + slotMs
      return {
        index: idx,
        startMs: bStart,
        endMs: bEnd,
        label:
          safeRange === '1D'
            ? formatHourRange(bStart, bEnd)
            : formatHalfDayLabel(bStart, lang),
        deltaCu: 0,
        weightedUtilSum: 0,
        weightedUtilCu: 0,
        utilSource: null
      }
    })

    for (const p of points) {
      if (!p || typeof p.at !== 'number' || typeof p.deltaCu !== 'number' || p.deltaCu <= 0) continue
      if (p.at < startMs || p.at > endMs) continue
      const idx = Math.min(slotCount - 1, Math.max(0, Math.floor((p.at - startMs) / slotMs)))
      const b = rawBuckets[idx]
      b.deltaCu += p.deltaCu
      if (typeof p.utilPct === 'number' && Number.isFinite(p.utilPct)) {
        b.weightedUtilSum += p.deltaCu * p.utilPct
        b.weightedUtilCu += p.deltaCu
      }
      b.utilSource = pickSource(b.utilSource, p.utilSource)
    }
  } else if (safeRange === '30D') {
    const slotCount = 15
    const slotDays = 2
    const todayEnd = localMidnight(nowMs) + DAY_MS
    const startMs = todayEnd - slotCount * slotDays * DAY_MS
    const daily = normalizeDailyEntries(points, dailyUsage)

    rawBuckets = Array.from({ length: slotCount }, (_, idx) => {
      const bStart = startMs + idx * slotDays * DAY_MS
      const bEnd = bStart + slotDays * DAY_MS
      return {
        index: idx,
        startMs: bStart,
        endMs: bEnd,
        label: `${formatMonthDay(bStart)}–${formatMonthDay(bEnd - DAY_MS)}`,
        deltaCu: 0,
        weightedUtilSum: 0,
        weightedUtilCu: 0,
        utilSource: null
      }
    })

    for (const d of daily) {
      if (d.ts < startMs || d.ts >= todayEnd) continue
      const idx = Math.min(
        slotCount - 1,
        Math.max(0, Math.floor((d.ts - startMs) / (slotDays * DAY_MS)))
      )
      const b = rawBuckets[idx]
      b.deltaCu += d.deltaCu
      b.weightedUtilSum += d.weightedUtilSum
      b.weightedUtilCu += d.weightedUtilCu
      b.utilSource = pickSource(b.utilSource, d.utilSource)
    }
  } else {
    // ALL
    const daily = normalizeDailyEntries(points, dailyUsage)
    if (daily.length === 0) {
      return {
        range: safeRange,
        buckets: [],
        activeCount: 0,
        totalCu: 0,
        avgUtilPct: null,
        maxDeltaCu: 0
      }
    }
    const todayEnd = localMidnight(nowMs) + DAY_MS
    const firstTs = Math.min(daily[0].ts, localMidnight(nowMs))
    const totalDays = Math.max(1, Math.round((todayEnd - firstTs) / DAY_MS))
    const slotCount = Math.min(14, Math.max(7, totalDays))
    const spanMs = Math.max(slotCount * DAY_MS, todayEnd - firstTs)
    const startMs = todayEnd - spanMs
    const slotMs = spanMs / slotCount

    rawBuckets = Array.from({ length: slotCount }, (_, idx) => {
      const bStart = startMs + idx * slotMs
      const bEnd = bStart + slotMs
      const label =
        slotMs <= DAY_MS * 1.1
          ? formatMonthDay(bStart)
          : `${formatMonthDay(bStart)}–${formatMonthDay(Math.max(bStart, bEnd - DAY_MS))}`
      return {
        index: idx,
        startMs: bStart,
        endMs: bEnd,
        label,
        deltaCu: 0,
        weightedUtilSum: 0,
        weightedUtilCu: 0,
        utilSource: null
      }
    })

    for (const d of daily) {
      if (d.ts < startMs || d.ts >= todayEnd) continue
      const idx = Math.min(slotCount - 1, Math.max(0, Math.floor((d.ts - startMs) / slotMs)))
      const b = rawBuckets[idx]
      b.deltaCu += d.deltaCu
      b.weightedUtilSum += d.weightedUtilSum
      b.weightedUtilCu += d.weightedUtilCu
      b.utilSource = pickSource(b.utilSource, d.utilSource)
    }
  }

  let maxDeltaCu = 0
  let totalCu = 0
  let totalWeightedSum = 0
  let totalWeightedCu = 0
  let activeCount = 0

  for (const b of rawBuckets) {
    if (b.deltaCu > 0.0001) {
      activeCount += 1
      totalCu += b.deltaCu
      if (b.deltaCu > maxDeltaCu) maxDeltaCu = b.deltaCu
      totalWeightedSum += b.weightedUtilSum
      totalWeightedCu += b.weightedUtilCu
    }
  }

  const buckets = rawBuckets.map((b) => {
    const active = b.deltaCu > 0.0001
    if (!active) {
      return {
        index: b.index,
        startMs: b.startMs,
        endMs: b.endMs,
        label: b.label,
        active: false,
        deltaCu: 0,
        heightRatio: 0,
        utilPct: null,
        isHighUtil: false,
        utilSource: null
      }
    }
    const utilPct =
      b.weightedUtilCu > 0
        ? Math.max(0, Math.min(100, Math.round(b.weightedUtilSum / b.weightedUtilCu)))
        : 0
    return {
      index: b.index,
      startMs: b.startMs,
      endMs: b.endMs,
      label: b.label,
      active: true,
      deltaCu: Number(b.deltaCu.toFixed(2)),
      heightRatio: maxDeltaCu > 0 ? b.deltaCu / maxDeltaCu : 0,
      utilPct,
      isHighUtil: utilPct >= HIGH_UTIL_THRESHOLD,
      utilSource: b.utilSource
    }
  })

  const avgUtilPct =
    totalWeightedCu > 0
      ? Math.max(0, Math.min(100, Math.round(totalWeightedSum / totalWeightedCu)))
      : null

  return {
    range: safeRange,
    buckets,
    activeCount,
    totalCu: Number(totalCu.toFixed(1)),
    avgUtilPct,
    maxDeltaCu: Number(maxDeltaCu.toFixed(2))
  }
}

export function normalizeTierKey(raw) {
  const upper = String(raw ?? '').trim().toUpperCase()
  if (!upper) return ''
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
  return upper
}

export function summarizeAvailability24h(records = [], tierFilter = 'ALL') {
  const filterKey = tierFilter === 'ALL' ? 'ALL' : normalizeTierKey(tierFilter)
  const buckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    ok: 0,
    failed: 0,
    total: 0,
    rate: null,
    tone: 'empty'
  }))

  for (const r of Array.isArray(records) ? records : []) {
    if (!r || r.outcome === 'entitlement') continue
    const recTier = normalizeTierKey(r.tier)
    if (filterKey !== 'ALL' && recTier !== filterKey) continue
    const h = Math.max(0, Math.min(23, Math.floor(r.hour)))
    const b = buckets[h]
    b.total += 1
    if (r.outcome === 'ok') b.ok += 1
    else b.failed += 1
  }

  for (const b of buckets) {
    if (b.total === 0) {
      b.rate = null
      b.tone = 'empty'
    } else {
      b.rate = b.ok / b.total
      if (b.rate >= 0.7) b.tone = 'high'
      else if (b.rate >= 0.3) b.tone = 'mid'
      else b.tone = 'low'
    }
  }

  return buckets
}
