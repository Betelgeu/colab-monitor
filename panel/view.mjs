// Apple Precision HTML View for Colab Monitor (shared by Orca panel and preview harness).
import { buildEfficiencySeries, summarizeAvailability24h } from './charts.mjs'
import { formatDuration, formatRangeLabel, formatRelativeTime, resolveLang, t } from './i18n.mjs'

const GPU_CATALOG = {
  G4: { id: 'G4', apiKey: 'G4', label: 'G4', vram: '96G', rate: '15.0/h' },
  A100: { id: 'A100', apiKey: 'A100', label: 'A100', vram: '80G', rate: '11.7/h' },
  L4: { id: 'L4', apiKey: 'L4', label: 'L4', vram: '24G', rate: '2.2/h' },
  T4: { id: 'T4', apiKey: 'T4', label: 'T4', vram: '16G', rate: '1.2/h' }
}

const GPU_ORDER_KEYS = ['G4', 'A100', 'L4', 'T4']

const DEFAULT_CHAIN = [
  { id: 'G4', enabled: true },
  { id: 'A100', enabled: true },
  { id: 'L4', enabled: true },
  { id: 'T4', enabled: true }
]

const ICONS = {
  refresh:
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>',
  settings:
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>',
  bolt:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M13.2 2.4 4.5 13.3a.8.8 0 0 0 .62 1.3h5.4l-.8 6.8a.6.6 0 0 0 1.07.44l8.7-10.9a.8.8 0 0 0-.62-1.3h-5.4l.8-6.8a.6.6 0 0 0-1.07-.44Z"/></svg>',
  reorder:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5v14"/><path d="m4 9 4-4 4 4"/><path d="M16 19V5"/><path d="m12 15 4 4 4-4"/></svg>',
  grip:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="5" y1="8" x2="19" y2="8"/><line x1="5" y1="12" x2="19" y2="12"/><line x1="5" y1="16" x2="19" y2="16"/></svg>'
}

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function normalizeChain(chain) {
  const out = []
  const seen = new Set()
  if (Array.isArray(chain)) {
    for (const item of chain) {
      if (!item || !GPU_CATALOG[item.id] || seen.has(item.id)) continue
      seen.add(item.id)
      out.push({ id: item.id, enabled: item.enabled !== false })
    }
  }
  for (const id of GPU_ORDER_KEYS) {
    if (!seen.has(id)) out.push({ id, enabled: true })
  }
  if (!out.some((e) => e.enabled)) out[0].enabled = true
  return out
}

function formatHardwareTitle(session) {
  const hw = String(session.hardware ?? 'GPU').trim()
  const vram =
    typeof session.vramTotalGb === 'number' && session.vramTotalGb > 0
      ? `${session.vramTotalGb}G`
      : GPU_CATALOG[hw.toUpperCase()]?.vram ?? null
  return vram ? `${hw} · ${vram}` : hw
}

function buildColabNotebookFallbackUrl(endpoint) {
  const host = 'https://colab.research.google.com'
  const backendPath = `/tun/m/${endpoint}`
  return `${host}/notebooks/empty.ipynb?dbu=${encodeURIComponent(backendPath)}#datalabBackendUrl=${host}${backendPath}`
}

export function mountColabView(root, options = {}) {
  const api = options.api
  const openExternal = options.openExternal ?? (() => {})
  const nowProvider = options.nowProvider ?? (() => Date.now())

  let state = options.initialState ?? null
  let orcaLocale = options.initialLocale ?? 'zh-CN'
  let effRange = options.initialRange ?? '7D'
  let availFilter = options.initialAvailFilter ?? 'ALL'
  let selectedChip = options.initialSelectedChip ?? null
  let activeOverlay = options.initialOverlay ?? null // null | 'reorder' | 'settings'
  let showLogsInSettings = options.initialShowLogs === true
  let busyStopTarget = null
  let toastText = null
  let toastTimer = 0
  let dragFromIndex = null
  let dragOverIndex = null

  function lang() {
    return resolveLang(state?.settings?.language, orcaLocale)
  }

  function showToast(text) {
    toastText = text
    if (toastTimer) clearTimeout(toastTimer)
    render()
    toastTimer = setTimeout(() => {
      toastText = null
      render()
    }, 2200)
  }

  async function copyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
  }

  async function doRefresh() {
    if (!api || state?.refreshing) return
    state = { ...state, refreshing: true }
    render()
    try {
      state = await api.request('colab.refresh', { silent: false, locale: orcaLocale })
      showToast(t(lang(), 'toast.refreshed'))
    } finally {
      render()
    }
  }

  async function doOpenWeb(target, endpoint) {
    if (api) {
      try {
        const res = await api.request('colab.openWeb', { target, endpoint })
        if (res?.url) {
          openExternal(res.url)
          return
        }
      } catch {
        // fallback below
      }
    }
    openExternal(buildColabNotebookFallbackUrl(endpoint))
  }

  async function doStopSession(target) {
    if (!api || busyStopTarget) return
    busyStopTarget = target
    render()
    try {
      state = await api.request('colab.stopSession', { target })
      showToast(t(lang(), 'toast.stopped'))
    } finally {
      busyStopTarget = null
      render()
    }
  }

  async function doLaunch() {
    if (!api) return
    if (state?.launchStatus?.active) {
      state = await api.request('colab.cancelLaunch')
      showToast(t(lang(), 'toast.launchCancelled'))
      return
    }
    const chain = normalizeChain(state?.launchChain)
    const tiers = selectedChip
      ? [selectedChip]
      : chain.filter((e) => e.enabled).map((e) => e.id)
    if (tiers.length === 0) {
      showToast(t(lang(), 'launch.noEnabled'))
      return
    }
    const mode = selectedChip ? 'single' : 'ladder'
    state = await api.request('colab.launch', { tiers, mode })
    showToast(t(lang(), 'toast.launched'))
  }

  async function commitLaunchChain(nextChain) {
    const normalized = normalizeChain(nextChain)
    state = { ...state, launchChain: normalized }
    render()
    if (api) {
      state = await api.request('colab.updateLaunchChain', { chain: normalized })
      render()
    }
  }

  function handleReorderMove(fromIdx, toIdx) {
    if (fromIdx === null || toIdx === null || fromIdx === toIdx) return
    const list = normalizeChain(state?.launchChain)
    if (fromIdx < 0 || fromIdx >= list.length || toIdx < 0 || toIdx >= list.length) return
    const [moved] = list.splice(fromIdx, 1)
    list.splice(toIdx, 0, moved)
    void commitLaunchChain(list)
  }

  function handleToggleTier(tierId) {
    const list = normalizeChain(state?.launchChain)
    const target = list.find((e) => e.id === tierId)
    if (!target) return
    if (target.enabled && list.filter((e) => e.enabled).length <= 1) {
      showToast(t(lang(), 'toast.minOne'))
      return
    }
    target.enabled = !target.enabled
    void commitLaunchChain(list)
  }

  async function doPatchSettings(patch) {
    if (!state) return
    state = { ...state, settings: { ...state.settings, ...patch } }
    render()
    if (api) {
      state = await api.request('colab.updateSettings', patch)
      render()
    }
  }

  async function doClearHistory() {
    if (api) {
      state = await api.request('colab.clearHistory')
    } else if (state) {
      state = { ...state, usagePoints: [], dailyUsage: [] }
    }
    showToast(t(lang(), 'toast.cleared'))
  }

  async function doClearAvailability() {
    if (api) {
      state = await api.request('colab.clearAvailability')
    } else if (state) {
      state = { ...state, availability: [] }
    }
    showToast(t(lang(), 'toast.cleared'))
  }

  function renderLaunchActionRow(l, inSheet = false) {
    const chain = normalizeChain(state.launchChain)
    const enabledIds = chain.filter((e) => e.enabled).map((e) => e.id)
    const launchStatus = state.launchStatus
    const isLaunching = launchStatus?.active === true

    let ctaMain = ''
    let ctaSub = ''

    if (isLaunching) {
      ctaMain = t(l, 'launch.trying', { tier: launchStatus.tryingTier ?? enabledIds[0] ?? 'GPU' })
      ctaSub = t(l, 'launch.cancelHint')
    } else if (selectedChip && GPU_CATALOG[selectedChip] && !inSheet) {
      const spec = GPU_CATALOG[selectedChip]
      ctaMain = t(l, 'launch.ctaSingle', { tier: spec.label })
      ctaSub = t(l, 'launch.singleSub', { vram: spec.vram, rate: spec.rate })
    } else {
      ctaMain = t(l, 'launch.ctaAuto')
      ctaSub = enabledIds.join(' → ')
    }

    const orderAct = inSheet ? 'close-overlay' : 'open-reorder'
    const orderActiveClass = inSheet ? ' cm-order-btn--active' : ''

    return `<div class="cm-launch-row">
      <button class="cm-cta-btn" data-act="launch" ${!isLaunching && enabledIds.length === 0 ? 'disabled' : ''}>
        <span class="cm-cta-main">${ICONS.bolt}<span>${esc(ctaMain)}</span></span>
        <span class="cm-cta-sub cm-num">${esc(ctaSub)}</span>
      </button>
      <button class="cm-order-btn${orderActiveClass}" data-act="${orderAct}" aria-expanded="${activeOverlay === 'reorder'}">
        ${ICONS.reorder}
        <span>${esc(t(l, 'launch.orderBtn'))}</span>
      </button>
    </div>`
  }

  function renderHeader(l) {
    const bal = state.balance
    const low = bal !== null && bal < (state.settings?.lowBalanceThreshold ?? 50)
    const balHtml =
      bal !== null
        ? `<span class="cm-balance-pill cm-num ${low ? 'cm-balance-pill--low' : ''}">${esc(
            t(l, 'header.cuUnit', { val: bal.toFixed(2) })
          )}</span>`
        : ''

    let noticeHtml = ''
    if (state.status === 'error') {
      const msg =
        state.errorKind === 'missing_cli'
          ? t(l, 'header.cliMissing')
          : state.errorKind === 'auth'
            ? t(l, 'header.authNeeded')
            : state.error || t(l, 'header.errorFallback')
      noticeHtml = `<div class="cm-notice" role="status"><span class="cm-notice-dot"></span><span>${esc(msg)}</span></div>`
    }

    return `<header class="cm-header">
      <div class="cm-header-left">
        <h1 class="cm-brand">${esc(t(l, 'app.brand'))}</h1>
        ${balHtml}
      </div>
      <div class="cm-header-actions">
        <button class="cm-icon-btn ${state.refreshing ? 'cm-icon-btn--spin' : ''}" data-act="refresh" title="${esc(t(l, 'header.refresh'))}" aria-label="${esc(t(l, 'header.refresh'))}" ${state.refreshing ? 'disabled' : ''}>
          ${ICONS.refresh}
        </button>
        <button class="cm-icon-btn" data-act="open-settings" title="${esc(t(l, 'header.settings'))}" aria-label="${esc(t(l, 'header.settings'))}">
          ${ICONS.settings}
        </button>
      </div>
    </header>${noticeHtml}`
  }

  function renderEfficiencyCard(l, nowMs) {
    const series = buildEfficiencySeries({
      usagePoints: state.usagePoints,
      dailyUsage: state.dailyUsage,
      range: effRange,
      nowMs,
      lang: l
    })

    const rangeLabel = formatRangeLabel(l, effRange)
    const subText =
      series.totalCu > 0
        ? series.avgUtilPct !== null
          ? t(l, 'eff.summary', {
              range: rangeLabel,
              cu: series.totalCu.toFixed(1),
              util: series.avgUtilPct
            })
          : t(l, 'eff.summaryNoUtil', {
              range: rangeLabel,
              cu: series.totalCu.toFixed(1)
            })
        : t(l, 'eff.empty')

    const ranges = [
      { id: '1D', label: t(l, 'eff.range1D') },
      { id: '7D', label: t(l, 'eff.range7D') },
      { id: '30D', label: t(l, 'eff.range30D') },
      { id: 'ALL', label: t(l, 'eff.rangeALL') }
    ]

    let barsHtml
    if (series.activeCount === 0) {
      barsHtml = `<div class="cm-eff-empty">${esc(t(l, 'eff.empty'))}</div>`
    } else {
      const cols = series.buckets.length
      barsHtml = `<div class="cm-eff-bars" style="grid-template-columns:repeat(${cols},minmax(0,1fr))" data-eff-bars>
        ${series.buckets
          .map((b) => {
            if (!b.active) {
              // Idle bucket (deltaCu === 0): strictly blank, zero bar drawn
              return `<div class="cm-cap-slot cm-cap-slot--empty" aria-hidden="true"></div>`
            }
            // Outer capsule height proportional to CU consumed; inner fill proportional to utilization %
            const shellPct = Math.max(24, Math.min(100, Math.round(b.heightRatio * 100)))
            const waterPct = b.utilPct > 0 ? Math.max(8, Math.min(100, b.utilPct)) : 4
            const waterCls = b.isHighUtil ? 'cm-cap-water--high' : 'cm-cap-water--low'
            const sourceText =
              b.utilSource === 'nvidia-smi'
                ? t(l, 'eff.sourceNvidia')
                : b.utilSource === 'kernel-state'
                  ? t(l, 'eff.sourceKernel')
                  : ''
            return `<div class="cm-cap-slot cm-cap-slot--active" data-eff-tip-label="${esc(b.label)}" data-eff-tip-cu="${esc(b.deltaCu.toFixed(1))}" data-eff-tip-util="${b.utilPct}" data-eff-tip-src="${esc(sourceText)}">
              <div class="cm-cap-shell" style="height:${shellPct}%">
                <div class="cm-cap-water ${waterCls}" style="height:${waterPct}%"></div>
              </div>
            </div>`
          })
          .join('')}
      </div>`
    }

    return `<section class="cm-card">
      <div class="cm-card-head">
        <div>
          <h2 class="cm-card-title">${esc(t(l, 'eff.title'))}</h2>
          <div class="cm-card-sub cm-num">${esc(subText)}</div>
        </div>
        <div class="cm-seg" role="group" aria-label="${esc(t(l, 'eff.title'))}">
          ${ranges
            .map(
              (r) =>
                `<button class="cm-seg-btn" data-act="set-range" data-range="${r.id}" aria-pressed="${effRange === r.id}">${esc(r.label)}</button>`
            )
            .join('')}
        </div>
      </div>
      <div class="cm-eff-stage" data-eff-stage>
        ${barsHtml}
        <div class="cm-tooltip cm-num" data-eff-tip hidden></div>
      </div>
      <div class="cm-eff-legend">
        <span class="cm-legend-dots">
          <span class="cm-legend-item"><span class="cm-dot cm-dot--green"></span>${esc(t(l, 'eff.legendHigh'))}</span>
          <span class="cm-legend-item"><span class="cm-dot cm-dot--gray"></span>${esc(t(l, 'eff.legendLow'))}</span>
        </span>
        <span>${esc(t(l, 'eff.legendFormula'))}</span>
      </div>
    </section>`
  }

  function renderAvailabilityCard(l) {
    const filters = [
      { id: 'ALL', label: t(l, 'avail.all') },
      { id: 'G4', label: 'G4' },
      { id: 'A100', label: 'A100' },
      { id: 'L4', label: 'L4' },
      { id: 'T4', label: 'T4' }
    ]
    const buckets = summarizeAvailability24h(state.availability, availFilter)

    return `<section class="cm-card">
      <div class="cm-card-head cm-card-head--center">
        <h2 class="cm-card-title">${esc(t(l, 'avail.title'))}</h2>
        <div class="cm-seg cm-seg--compact" role="group" aria-label="${esc(t(l, 'avail.title'))}">
          ${filters
            .map(
              (f) =>
                `<button class="cm-seg-btn" data-act="set-avail" data-filter="${f.id}" aria-pressed="${availFilter === f.id}">${esc(f.label)}</button>`
            )
            .join('')}
        </div>
      </div>
      <div class="cm-avail-stage" data-avail-stage>
        <div class="cm-avail-bars">
          ${buckets
            .map((b) => {
              const hr = String(b.hour).padStart(2, '0')
              const tip =
                b.total === 0
                  ? t(l, 'avail.tipEmpty', { hour: hr })
                  : t(l, 'avail.tipStat', {
                      hour: hr,
                      ok: b.ok,
                      total: b.total,
                      pct: Math.round(b.rate * 100)
                    })
              return `<div class="cm-avail-bar" data-tone="${b.tone}" data-avail-tip="${esc(tip)}" aria-label="${esc(tip)}"></div>`
            })
            .join('')}
        </div>
        <div class="cm-avail-axis cm-num">
          <span>00</span><span>06</span><span>12</span><span>18</span><span>23</span>
        </div>
        <div class="cm-tooltip cm-num" data-avail-tooltip hidden></div>
      </div>
    </section>`
  }

  function renderSessionsCard(l, nowMs) {
    const sessions = Array.isArray(state.sessions) ? state.sessions : []

    if (sessions.length === 0) {
      return `<section class="cm-card cm-card--idle">
        <div class="cm-idle-row cm-num">
          <span class="cm-dot cm-dot--muted"></span>
          <span>${esc(t(l, 'session.idleEmpty'))}</span>
        </div>
      </section>`
    }

    return `<section class="cm-card">
      ${sessions
        .map((s) => {
          const target = s.isOrphan ? s.endpoint : s.name
          const hwTitle = formatHardwareTitle(s)
          const hasUtil = typeof s.utilPct === 'number' && Number.isFinite(s.utilPct)
          const utilPillHtml = hasUtil
            ? `<span class="cm-util-pill cm-num ${s.utilPct < 50 ? 'cm-util-pill--low' : ''}">${esc(
                t(l, 'session.utilBadge', { pct: Math.round(s.utilPct) })
              )}</span>`
            : ''

          const cuText =
            typeof s.sessionCuSpent === 'number' && s.sessionCuSpent > 0
              ? `${s.sessionCuSpent.toFixed(2)} CU`
              : state.usageRate && state.usageRate > 0
                ? `${state.usageRate.toFixed(2)}/hr`
                : '0.00 CU'

          const metaParts = []
          if (
            typeof s.vramUsedGb === 'number' &&
            typeof s.vramTotalGb === 'number' &&
            s.vramTotalGb > 0
          ) {
            metaParts.push(
              t(l, 'session.vram', { used: s.vramUsedGb, total: s.vramTotalGb })
            )
          }
          if (typeof s.startedAt === 'number' && s.startedAt > 0) {
            metaParts.push(
              t(l, 'session.uptime', { time: formatDuration(Math.max(0, nowMs - s.startedAt)) })
            )
          } else if (metaParts.length === 0) {
            metaParts.push(s.status || t(l, 'session.running'))
          }

          const stopping = busyStopTarget === target
          const sshCmd = `colab ssh -s ${target}`

          return `<div class="cm-session-item">
            <div class="cm-session-top">
              <div class="cm-session-left">
                <span class="cm-live-dot" aria-hidden="true"></span>
                <span class="cm-session-hw">${esc(hwTitle)}</span>
                ${utilPillHtml}
              </div>
              <span class="cm-session-cu cm-num">${esc(cuText)}</span>
            </div>
            <div class="cm-session-meta cm-num">${esc(metaParts.join(' · '))}</div>
            <div class="cm-session-actions">
              <button class="cm-act-btn" data-act="copy-ssh" data-cmd="${esc(sshCmd)}">${esc(t(l, 'session.ssh'))}</button>
              <button class="cm-act-btn" data-act="open-web" data-target="${esc(target)}" data-endpoint="${esc(s.endpoint)}">${esc(t(l, 'session.openWeb'))}</button>
              <button class="cm-act-btn cm-act-btn--stop" data-act="stop-session" data-target="${esc(target)}" ${busyStopTarget ? 'disabled' : ''}>${esc(stopping ? t(l, 'session.stopping') : t(l, 'session.stop'))}</button>
            </div>
          </div>`
        })
        .join('')}
    </section>`
  }

  function renderQuickLaunchCard(l) {
    const ineligible = new Set((state.eligibility?.ineligibleGpus ?? []).map((g) => g.toUpperCase()))
    const launchMsg =
      state.launchStatus && !state.launchStatus.active && state.launchStatus.message
        ? `<div class="cm-launch-msg">${esc(state.launchStatus.message)}</div>`
        : ''

    return `<section class="cm-card">
      <div class="cm-gpu-chips" role="group">
        ${GPU_ORDER_KEYS.map((id) => {
          const spec = GPU_CATALOG[id]
          const locked = ineligible.has(spec.apiKey)
          const selected = selectedChip === id && !locked
          return `<button class="cm-gpu-chip" data-act="toggle-chip" data-tier="${id}" aria-pressed="${selected}" ${locked ? 'disabled' : ''}>${esc(spec.label)}</button>`
        }).join('')}
      </div>
      ${renderLaunchActionRow(l, false)}
      ${launchMsg}
    </section>`
  }

  function renderReorderSheet(l) {
    if (activeOverlay !== 'reorder') return ''
    const chain = normalizeChain(state.launchChain)

    return `<div class="cm-scrim" data-act="scrim-close">
      <div class="cm-sheet" role="dialog" aria-modal="true" aria-label="${esc(t(l, 'reorder.title'))}">
        <div class="cm-sheet-head">
          <div>
            <h2 class="cm-sheet-title">${esc(t(l, 'reorder.title'))}</h2>
            <div class="cm-sheet-sub">${esc(t(l, 'reorder.sub'))}</div>
          </div>
          <button class="cm-done-btn" data-act="close-overlay">${esc(t(l, 'reorder.done'))}</button>
        </div>

        <div class="cm-reorder-list" data-reorder-list>
          ${chain
            .map((entry, idx) => {
              const spec = GPU_CATALOG[entry.id]
              const rowCls = [
                'cm-reorder-row',
                !entry.enabled ? 'cm-reorder-row--disabled' : '',
                dragFromIndex === idx ? 'cm-reorder-row--dragging' : '',
                dragOverIndex === idx && dragFromIndex !== idx ? 'cm-reorder-row--drop-target' : ''
              ]
                .filter(Boolean)
                .join(' ')
              return `<div class="${rowCls}" data-reorder-idx="${idx}" data-tier="${entry.id}" draggable="true" tabindex="0">
                <span class="cm-drag-handle" data-drag-handle="${idx}" aria-hidden="true">${ICONS.grip}</span>
                <span class="cm-rank-badge cm-num">${idx + 1}</span>
                <div class="cm-reorder-info">
                  <div class="cm-reorder-name">${esc(spec.label)} · ${esc(spec.vram)}</div>
                  <div class="cm-reorder-rate cm-num">${esc(spec.rate)}</div>
                </div>
                <button class="cm-toggle" role="switch" aria-checked="${entry.enabled}" aria-label="${esc(spec.label)}" data-act="toggle-priority" data-tier="${entry.id}"></button>
              </div>`
            })
            .join('')}
        </div>

        <div class="cm-sheet-footer">
          ${renderLaunchActionRow(l, true)}
        </div>
      </div>
    </div>`
  }

  function renderSettingsDrawer(l, nowMs) {
    if (activeOverlay !== 'settings') return ''
    const s = state.settings
    const points = Array.isArray(state.usagePoints) ? state.usagePoints : []
    const avail = Array.isArray(state.availability) ? state.availability : []

    const recentRows = points
      .slice(-20)
      .reverse()
      .map(
        (p) => `<tr>
        <td>${esc(formatRelativeTime(l, p.at, nowMs))}</td>
        <td class="r cm-num">${p.balance.toFixed(2)}</td>
        <td class="r cm-num">${p.deltaCu > 0 ? `-${p.deltaCu.toFixed(2)}` : '—'}</td>
        <td class="r cm-num">${typeof p.utilPct === 'number' ? `${p.utilPct}%` : '—'}</td>
      </tr>`
      )
      .join('')

    return `<div class="cm-drawer" role="dialog" aria-modal="true" aria-label="${esc(t(l, 'settings.title'))}">
      <div class="cm-drawer-inner">
        <div class="cm-drawer-head">
          <h2 class="cm-drawer-title">${esc(t(l, 'settings.title'))}</h2>
          <button class="cm-done-btn" data-act="close-overlay">${esc(t(l, 'settings.done'))}</button>
        </div>

        <div class="cm-drawer-body">
          <div>
            <div class="cm-sec-label">${esc(t(l, 'settings.secMonitor'))}</div>
            <div class="cm-group">
              <div class="cm-setting-row">
                <span class="cm-setting-label">${esc(t(l, 'settings.autoRefresh'))}</span>
                <button class="cm-toggle" role="switch" aria-checked="${Boolean(s.autoRefresh)}" data-act="toggle-setting" data-key="autoRefresh"></button>
              </div>
              <div class="cm-setting-row">
                <span class="cm-setting-label">${esc(t(l, 'settings.interval'))}</span>
                <select class="cm-select cm-num" data-setting-select="refreshIntervalSec">
                  ${[
                    [60, t(l, 'settings.minUnit', { n: 1 })],
                    [180, t(l, 'settings.minUnit', { n: 3 })],
                    [300, t(l, 'settings.minUnit', { n: 5 })],
                    [900, t(l, 'settings.minUnit', { n: 15 })],
                    [1800, t(l, 'settings.minUnit', { n: 30 })],
                    [3600, t(l, 'settings.hrUnit')]
                  ]
                    .map(
                      ([val, label]) =>
                        `<option value="${val}" ${Number(s.refreshIntervalSec) === val ? 'selected' : ''}>${esc(label)}</option>`
                    )
                    .join('')}
                </select>
              </div>
            </div>
          </div>

          <div>
            <div class="cm-sec-label">${esc(t(l, 'settings.secAlerts'))}</div>
            <div class="cm-group">
              <div class="cm-setting-row">
                <span class="cm-setting-label">${esc(t(l, 'settings.lowBalance'))}</span>
                <div style="display:flex;align-items:center;gap:6px">
                  <input class="cm-input cm-input--num cm-num" type="number" min="0" step="10" value="${Number(s.lowBalanceThreshold ?? 50)}" data-setting-num="lowBalanceThreshold" />
                  <span style="font-size:12px;color:var(--cm-fg-muted)">CU</span>
                </div>
              </div>
              <div class="cm-setting-row">
                <span class="cm-setting-label">${esc(t(l, 'settings.idleAlert'))}</span>
                <select class="cm-select cm-num" data-setting-select="idleAlertMinutes">
                  ${[
                    [0, t(l, 'settings.off')],
                    [10, t(l, 'settings.minUnit', { n: 10 })],
                    [15, t(l, 'settings.minUnit', { n: 15 })],
                    [30, t(l, 'settings.minUnit', { n: 30 })],
                    [60, t(l, 'settings.minUnit', { n: 60 })]
                  ]
                    .map(
                      ([val, label]) =>
                        `<option value="${val}" ${Number(s.idleAlertMinutes) === val ? 'selected' : ''}>${esc(label)}</option>`
                    )
                    .join('')}
                </select>
              </div>
            </div>
          </div>

          <div>
            <div class="cm-sec-label">${esc(t(l, 'settings.secGeneral'))}</div>
            <div class="cm-group">
              <div class="cm-setting-row">
                <span class="cm-setting-label">${esc(t(l, 'settings.language'))}</span>
                <select class="cm-select" data-setting-str="language">
                  <option value="auto" ${s.language === 'auto' ? 'selected' : ''}>${esc(t(l, 'settings.langAuto'))}</option>
                  <option value="zh-CN" ${s.language === 'zh-CN' ? 'selected' : ''}>简体中文</option>
                  <option value="en" ${s.language === 'en' ? 'selected' : ''}>English</option>
                </select>
              </div>
              <div class="cm-setting-row">
                <div style="min-width:0">
                  <div class="cm-setting-label">${esc(t(l, 'settings.cliPath'))}</div>
                  <div class="cm-setting-caption" title="${esc(state.colabPath ?? '')}">${esc(
                    state.colabPath
                      ? t(l, 'settings.cliDetected', { path: state.colabPath })
                      : t(l, 'settings.cliNotFound')
                  )}</div>
                </div>
                <input class="cm-input" type="text" value="${esc(s.colabBinPath ?? '')}" placeholder="${esc(t(l, 'settings.cliPlaceholder'))}" data-setting-text="colabBinPath" />
              </div>
            </div>
          </div>

          <div>
            <div class="cm-sec-label">${esc(t(l, 'settings.secData'))}</div>
            <div class="cm-group">
              <div class="cm-setting-row">
                <span class="cm-setting-label">${esc(t(l, 'settings.usageCount'))}</span>
                <div style="display:flex;align-items:center;gap:10px">
                  <span class="cm-num" style="color:var(--cm-fg-muted)">${points.length}</span>
                  <button class="cm-done-btn" style="padding:4px 10px;font-size:11.5px" data-act="toggle-logs">
                    ${esc(showLogsInSettings ? t(l, 'settings.hideLogs') : t(l, 'settings.viewLogs'))}
                  </button>
                </div>
              </div>
              <div class="cm-setting-row">
                <span class="cm-setting-label">${esc(t(l, 'settings.availCount'))}</span>
                <span class="cm-num" style="color:var(--cm-fg-muted)">${avail.length}</span>
              </div>
              ${
                showLogsInSettings
                  ? `<div class="cm-log-panel">
                      ${
                        points.length === 0
                          ? `<div style="font-size:12px;color:var(--cm-fg-muted)">${esc(t(l, 'settings.noLogs'))}</div>`
                          : `<table class="cm-log-table">
                              <thead><tr>
                                <th>${l === 'zh-CN' ? '时间' : 'Time'}</th>
                                <th class="r">${l === 'zh-CN' ? '余额' : 'CU'}</th>
                                <th class="r">${l === 'zh-CN' ? '消耗' : 'Delta'}</th>
                                <th class="r">${l === 'zh-CN' ? '利用' : 'Util'}</th>
                              </tr></thead>
                              <tbody>${recentRows}</tbody>
                            </table>`
                      }
                    </div>`
                  : ''
              }
              <div class="cm-data-actions">
                <button class="cm-act-btn cm-act-btn--stop" data-act="clear-history" ${points.length === 0 && (state.dailyUsage?.length ?? 0) === 0 ? 'disabled' : ''}>
                  ${esc(t(l, 'settings.clearHistory'))}
                </button>
                <button class="cm-act-btn cm-act-btn--stop" data-act="clear-avail" ${avail.length === 0 ? 'disabled' : ''}>
                  ${esc(t(l, 'settings.clearAvail'))}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  }

  function bindInteractiveTooltips() {
    const effStage = root.querySelector('[data-eff-stage]')
    const effTip = root.querySelector('[data-eff-tip]')
    if (effStage && effTip) {
      const slots = effStage.querySelectorAll('.cm-cap-slot--active')
      const l = lang()
      for (const slot of slots) {
        slot.addEventListener('mouseenter', () => {
          const label = slot.getAttribute('data-eff-tip-label') || ''
          const cu = slot.getAttribute('data-eff-tip-cu') || '0'
          const util = slot.getAttribute('data-eff-tip-util') || '0'
          const src = slot.getAttribute('data-eff-tip-src') || ''
          const rect = slot.getBoundingClientRect()
          const stageRect = effStage.getBoundingClientRect()
          const centerX = Math.max(66, Math.min(stageRect.width - 66, rect.left - stageRect.left + rect.width / 2))
          effTip.style.left = `${centerX}px`
          effTip.innerHTML = `<div class="cm-tooltip-title">${esc(label)}${src ? ` · ${esc(src)}` : ''}</div><div class="cm-tooltip-sub">${esc(t(l, 'eff.tipBurn', { cu, util }))}</div>`
          effTip.hidden = false
        })
        slot.addEventListener('mouseleave', () => {
          effTip.hidden = true
        })
      }
    }

    const availStage = root.querySelector('[data-avail-stage]')
    const availTip = root.querySelector('[data-avail-tooltip]')
    if (availStage && availTip) {
      const bars = availStage.querySelectorAll('.cm-avail-bar')
      for (const bar of bars) {
        bar.addEventListener('mouseenter', () => {
          const text = bar.getAttribute('data-avail-tip') || ''
          const rect = bar.getBoundingClientRect()
          const stageRect = availStage.getBoundingClientRect()
          const centerX = Math.max(64, Math.min(stageRect.width - 64, rect.left - stageRect.left + rect.width / 2))
          availTip.style.left = `${centerX}px`
          availTip.textContent = text
          availTip.hidden = false
        })
        bar.addEventListener('mouseleave', () => {
          availTip.hidden = true
        })
      }
    }
  }

  function bindReorderInteractions() {
    const listEl = root.querySelector('[data-reorder-list]')
    if (!listEl) return

    const rows = [...listEl.querySelectorAll('.cm-reorder-row')]

    // HTML5 drag-and-drop
    for (const row of rows) {
      const idx = Number(row.getAttribute('data-reorder-idx'))
      row.addEventListener('dragstart', (ev) => {
        dragFromIndex = idx
        dragOverIndex = idx
        row.classList.add('cm-reorder-row--dragging')
        if (ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = 'move'
          ev.dataTransfer.setData('text/plain', String(idx))
        }
      })
      row.addEventListener('dragover', (ev) => {
        ev.preventDefault()
        if (dragFromIndex === null) return
        dragOverIndex = idx
        for (const r of rows) {
          const rIdx = Number(r.getAttribute('data-reorder-idx'))
          r.classList.toggle('cm-reorder-row--drop-target', rIdx === dragOverIndex && rIdx !== dragFromIndex)
        }
      })
      row.addEventListener('drop', (ev) => {
        ev.preventDefault()
        const from = dragFromIndex
        const to = idx
        dragFromIndex = null
        dragOverIndex = null
        handleReorderMove(from, to)
      })
      row.addEventListener('dragend', () => {
        dragFromIndex = null
        dragOverIndex = null
        render()
      })

      // Keyboard reordering (ArrowUp / ArrowDown)
      row.addEventListener('keydown', (ev) => {
        if (ev.key === 'ArrowUp' && idx > 0) {
          ev.preventDefault()
          handleReorderMove(idx, idx - 1)
        } else if (ev.key === 'ArrowDown' && idx < rows.length - 1) {
          ev.preventDefault()
          handleReorderMove(idx, idx + 1)
        }
      })
    }

    // Pointer drag on grip handle for reliable Electron / touch dragging
    const handles = listEl.querySelectorAll('[data-drag-handle]')
    for (const handle of handles) {
      handle.addEventListener('pointerdown', (ev) => {
        ev.preventDefault()
        const startIdx = Number(handle.getAttribute('data-drag-handle'))
        dragFromIndex = startIdx
        dragOverIndex = startIdx
        const startRow = rows[startIdx]
        startRow?.classList.add('cm-reorder-row--dragging')

        const onMove = (moveEv) => {
          const y = moveEv.clientY
          let bestIdx = startIdx
          for (const r of rows) {
            const rect = r.getBoundingClientRect()
            if (y >= rect.top && y <= rect.bottom) {
              bestIdx = Number(r.getAttribute('data-reorder-idx'))
              break
            }
          }
          dragOverIndex = bestIdx
          for (const r of rows) {
            const rIdx = Number(r.getAttribute('data-reorder-idx'))
            r.classList.toggle('cm-reorder-row--drop-target', rIdx === dragOverIndex && rIdx !== dragFromIndex)
          }
        }

        const onUp = () => {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
          const from = dragFromIndex
          const to = dragOverIndex
          dragFromIndex = null
          dragOverIndex = null
          if (from !== null && to !== null && from !== to) {
            handleReorderMove(from, to)
          } else {
            render()
          }
        }

        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
      })
    }
  }

  function render() {
    const l = lang()
    if (!state) {
      root.innerHTML = `<div style="padding:28px;text-align:center;color:var(--cm-fg-muted)">${esc(t(l, 'app.loading'))}</div>`
      return
    }
    const nowMs = nowProvider()

    root.innerHTML = `
      ${renderHeader(l)}
      <div class="cm-body">
        ${renderEfficiencyCard(l, nowMs)}
        ${renderAvailabilityCard(l)}
        ${renderSessionsCard(l, nowMs)}
        ${renderQuickLaunchCard(l)}
      </div>
      ${renderReorderSheet(l)}
      ${renderSettingsDrawer(l, nowMs)}
      ${toastText ? `<div class="cm-toast" role="status">${esc(toastText)}</div>` : ''}
    `

    bindInteractiveTooltips()
    if (activeOverlay === 'reorder') {
      bindReorderInteractions()
    }
  }

  root.addEventListener('click', (ev) => {
    const target = ev.target.closest('[data-act]')
    if (!target) return
    const act = target.getAttribute('data-act')

    if (act === 'scrim-close') {
      if (ev.target === target) {
        activeOverlay = null
        render()
      }
      return
    }

    switch (act) {
      case 'refresh':
        void doRefresh()
        break
      case 'open-settings':
        activeOverlay = 'settings'
        render()
        break
      case 'open-reorder':
        activeOverlay = 'reorder'
        render()
        break
      case 'close-overlay':
        activeOverlay = null
        render()
        break
      case 'set-range': {
        const nextRange = target.getAttribute('data-range')
        if (nextRange && nextRange !== effRange) {
          effRange = nextRange
          render()
        }
        break
      }
      case 'set-avail': {
        const nextFilter = target.getAttribute('data-filter')
        if (nextFilter && nextFilter !== availFilter) {
          availFilter = nextFilter
          render()
        }
        break
      }
      case 'copy-ssh': {
        const cmd = target.getAttribute('data-cmd')
        if (cmd) {
          void copyToClipboard(cmd).then(() => {
            showToast(t(lang(), 'toast.sshCopied', { cmd }))
          })
        }
        break
      }
      case 'open-web': {
        const sessTarget = target.getAttribute('data-target') || ''
        const endpoint = target.getAttribute('data-endpoint') || ''
        void doOpenWeb(sessTarget, endpoint)
        break
      }
      case 'stop-session': {
        const sessTarget = target.getAttribute('data-target')
        if (sessTarget) void doStopSession(sessTarget)
        break
      }
      case 'toggle-chip': {
        const tier = target.getAttribute('data-tier')
        selectedChip = selectedChip === tier ? null : tier
        render()
        break
      }
      case 'launch':
        void doLaunch()
        break
      case 'toggle-priority': {
        const tier = target.getAttribute('data-tier')
        if (tier) handleToggleTier(tier)
        break
      }
      case 'toggle-setting': {
        const key = target.getAttribute('data-key')
        if (key && state?.settings) {
          void doPatchSettings({ [key]: !state.settings[key] })
        }
        break
      }
      case 'toggle-logs':
        showLogsInSettings = !showLogsInSettings
        render()
        break
      case 'clear-history':
        void doClearHistory()
        break
      case 'clear-avail':
        void doClearAvailability()
        break
    }
  })

  root.addEventListener('change', (ev) => {
    const el = ev.target
    if (!(el instanceof HTMLElement)) return

    const numSel = el.getAttribute('data-setting-select')
    if (numSel) {
      const val = Number.parseInt(el.value, 10)
      if (Number.isFinite(val)) void doPatchSettings({ [numSel]: val })
      return
    }
    const strSel = el.getAttribute('data-setting-str')
    if (strSel) {
      void doPatchSettings({ [strSel]: el.value })
      return
    }
    const numInput = el.getAttribute('data-setting-num')
    if (numInput) {
      const val = Number.parseFloat(el.value)
      if (Number.isFinite(val) && val >= 0) void doPatchSettings({ [numInput]: val })
      return
    }
    const textInput = el.getAttribute('data-setting-text')
    if (textInput) {
      void doPatchSettings({ [textInput]: el.value.trim() })
    }
  })

  render()

  return {
    setState(next) {
      state = next
      render()
    },
    setLocale(nextLocale) {
      orcaLocale = nextLocale || 'en'
      render()
    },
    setOverlay(nextOverlay) {
      activeOverlay = nextOverlay
      render()
    }
  }
}
