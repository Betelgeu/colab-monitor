// Bilingual dictionary (简体中文 + English) for Colab Monitor (Apple Precision).

export function resolveLang(setting, orcaLocale) {
  if (setting === 'zh-CN' || setting === 'en') return setting
  return typeof orcaLocale === 'string' && orcaLocale.toLowerCase().startsWith('zh')
    ? 'zh-CN'
    : 'en'
}

const MESSAGES = {
  en: {
    'app.brand': 'Colab',
    'app.loading': 'Loading…',
    'app.outsideOrca': 'Open this panel inside Orca to view live Colab metrics.',
    'header.cuUnit': '{val} CU',
    'header.refresh': 'Refresh',
    'header.settings': 'Settings',
    'header.stateIdle': 'Idle',
    'header.stateLaunching': 'Launching',
    'header.stateLive': 'Live',
    'header.stateLiveRate': 'Live · {rate}/h',
    'header.cliMissing': 'Install google-colab-cli to connect',
    'header.authNeeded': 'Run colab whoami in terminal to sign in',
    'header.errorFallback': 'Unable to reach Colab CLI',

    'eff.title': 'Compute Efficiency',
    'eff.range1D': '1D',
    'eff.range7D': '7D',
    'eff.range30D': '30D',
    'eff.rangeALL': 'All',
    'eff.summary': '{range} {cu} CU · Avg {util}%',
    'eff.summaryNoUtil': '{range} {cu} CU',
    'eff.empty': 'No compute usage recorded in this window yet.',
    'eff.legendHigh': 'High util',
    'eff.legendLow': 'Low util',
    'eff.legendFormula': 'Height = CU / Fill = Util%',
    'eff.tipBurn': '{cu} CU · Util {util}%',
    'eff.sourceNvidia': 'GPU Telemetry',
    'eff.sourceKernel': 'Kernel State',

    'avail.title': 'Launch Success Rate',
    'avail.all': 'All',
    'avail.tipEmpty': '{hour}:00 · No attempts',
    'avail.tipStat': '{hour}:00 · {ok}/{total} ({pct}%)',

    'idle.title': 'No Active Runtime',
    'idle.sub': '0.00 CU/hr · No charges',
    'idle.badge': 'Standby',

    'launching.titleLadder': 'Allocating GPU…',
    'launching.titleLadderAccel': 'Allocating Runtime…',
    'launching.titleSingle': 'Allocating {tier} · {vram}…',
    'launching.cancel': 'Cancel',
    'launching.stepSkipCapacity': 'Full',
    'launching.stepSkipEntitlement': 'Locked',
    'launching.stepSkipTimeout': 'Timeout',
    'launching.stepSkipError': 'Skip',
    'launching.stepActive': 'Trying',
    'launching.stepPending': 'Next',
    'launching.stepSingleActive': 'Direct',
    'launching.subTrying': 'Trying {tier} · {vram} runtime',
    'launching.subStep': 'Step {idx} / {total}',
    'launching.subSingle': 'Direct launch',

    'session.connectedBadge': 'Connected',
    'session.utilInline': 'Util {pct}%',
    'session.vram': 'VRAM {used}/{total}G',
    'session.uptime': 'Up {time}',
    'session.running': 'Running',
    'session.rateUnit': '{rate}/hr',
    'session.ssh': 'Terminal SSH',
    'session.openWeb': 'Open Web',
    'session.stop': 'Stop',
    'session.stopping': 'Stopping…',

    'launch.ctaAuto': 'Priority Launch',
    'launch.ctaSingle': 'Launch {tier} Instance',
    'launch.singleSub': 'Direct · {vram} · {rate}',
    'launch.ctaLaunchingLadder': 'Launching ({tier})…',
    'launch.ctaLaunchingSingle': 'Launching {tier}…',
    'launch.orderBtn': 'Order',
    'launch.noEnabled': 'Enable at least 1 accelerator in Order',

    'reorder.title': 'Launch Priority',
    'reorder.sub': 'Enable accelerators and drag to set fallback order',
    'reorder.done': 'Done',
    'reorder.minOne': 'Keep at least one accelerator enabled',

    'settings.title': 'Settings',
    'settings.done': 'Done',
    'settings.secMonitor': 'Monitoring',
    'settings.autoRefresh': 'Auto-refresh',
    'settings.interval': 'Refresh interval',
    'settings.secAlerts': 'Alerts',
    'settings.lowBalance': 'Low-balance alert',
    'settings.idleAlert': 'Idle runtime alert',
    'settings.secGeneral': 'General',
    'settings.language': 'Language',
    'settings.langAuto': 'Follow Orca',
    'settings.cliPath': 'CLI path',
    'settings.cliPlaceholder': 'Auto-detect',
    'settings.cliDetected': 'Detected: {path}',
    'settings.cliNotFound': 'CLI not found in default paths',
    'settings.secData': 'Records & Logs',
    'settings.usageCount': 'Usage samples',
    'settings.availCount': 'Launch attempts',
    'settings.viewLogs': 'Recent Samples',
    'settings.hideLogs': 'Hide Samples',
    'settings.noLogs': 'No samples recorded yet.',
    'settings.clearHistory': 'Clear Usage',
    'settings.clearAvail': 'Clear Launches',
    'settings.off': 'Off',
    'settings.minUnit': '{n} min',
    'settings.hrUnit': '1 hour',

    'toast.refreshed': 'Synced',
    'toast.sshCopied': 'Copied: {cmd}',
    'toast.stopping': 'Stopping runtime…',
    'toast.stopped': 'Runtime stopped',
    'toast.launched': 'Launch finished',
    'toast.launchCancelled': 'Launch cancelled',
    'toast.cleared': 'Records cleared',
    'toast.minOne': 'Keep at least 1 accelerator enabled',
    'toast.saved': 'Saved',

    'time.justNow': 'just now',
    'time.secAgo': '{n}s ago',
    'time.minAgo': '{n}m ago',
    'time.hrAgo': '{n}h ago',
    'time.dayAgo': '{n}d ago'
  },
  'zh-CN': {
    'app.brand': 'Colab',
    'app.loading': '加载中…',
    'app.outsideOrca': '请在 Orca 侧边栏中打开此面板。',
    'header.cuUnit': '{val} CU',
    'header.refresh': '刷新',
    'header.settings': '设置',
    'header.stateIdle': '未连接',
    'header.stateLaunching': '开卡中',
    'header.stateLive': '运行中',
    'header.stateLiveRate': '运行中 · {rate}/h',
    'header.cliMissing': '未检测到 colab CLI，请先安装 google-colab-cli',
    'header.authNeeded': '请在终端运行 colab whoami 完成登录',
    'header.errorFallback': '暂时无法读取 Colab 状态',

    'eff.title': '算力效率',
    'eff.range1D': '1D',
    'eff.range7D': '7D',
    'eff.range30D': '30D',
    'eff.rangeALL': '全部',
    'eff.summary': '{range} {cu} CU · 均值 {util}%',
    'eff.summaryNoUtil': '{range} {cu} CU',
    'eff.empty': '当前时段暂无算力消耗记录',
    'eff.legendHigh': '高利用',
    'eff.legendLow': '低利用',
    'eff.legendFormula': '柱高=消耗CU / 水位=利用率',
    'eff.tipBurn': '消耗 {cu} CU · 利用率 {util}%',
    'eff.sourceNvidia': 'GPU实测',
    'eff.sourceKernel': '内核活跃',

    'avail.title': '开卡成功率',
    'avail.all': '全部',
    'avail.tipEmpty': '{hour}:00 · 暂无记录',
    'avail.tipStat': '{hour}:00 · 成功 {ok}/{total} ({pct}%)',

    'idle.title': '未连接实例',
    'idle.sub': '当前 0.00 CU/hr · 未产生费用',
    'idle.badge': '待命',

    'launching.titleLadder': '正在分配 GPU…',
    'launching.titleLadderAccel': '正在分配加速卡…',
    'launching.titleSingle': '正在分配 {tier} · {vram}…',
    'launching.cancel': '取消',
    'launching.stepSkipCapacity': '无货',
    'launching.stepSkipEntitlement': '未授权',
    'launching.stepSkipTimeout': '超时',
    'launching.stepSkipError': '跳过',
    'launching.stepActive': '申请中',
    'launching.stepPending': '顺延',
    'launching.stepSingleActive': '直连申请中',
    'launching.subTrying': '正在尝试 {tier} · {vram} 运行时',
    'launching.subStep': '第 {idx} / {total} 顺位',
    'launching.subSingle': '单卡直连',

    'session.connectedBadge': '已连接',
    'session.utilInline': '利用 {pct}%',
    'session.vram': '显存 {used}/{total}G',
    'session.uptime': '已运行 {time}',
    'session.running': '运行中',
    'session.rateUnit': '{rate}/hr',
    'session.ssh': '终端 SSH',
    'session.openWeb': '打开网页',
    'session.stop': '停止',
    'session.stopping': '停止中…',

    'launch.ctaAuto': '一键顺位开卡',
    'launch.ctaSingle': '启动 {tier} 实例',
    'launch.singleSub': '单卡直连 · {vram} · {rate}',
    'launch.ctaLaunchingLadder': '正在顺位开卡 ({tier})…',
    'launch.ctaLaunchingSingle': '正在启动 {tier}…',
    'launch.orderBtn': '顺位',
    'launch.noEnabled': '请先在顺位中启用至少一张卡',

    'reorder.title': '调整开卡顺位',
    'reorder.sub': '选择常用加速卡，拖拽调整自动顺延顺序',
    'reorder.done': '完成',
    'reorder.minOne': '至少保留 1 张开启的加速卡',

    'settings.title': '设置',
    'settings.done': '完成',
    'settings.secMonitor': '刷新与轮询',
    'settings.autoRefresh': '后台自动刷新',
    'settings.interval': '刷新间隔',
    'settings.secAlerts': '通知提醒',
    'settings.lowBalance': '低余额提醒',
    'settings.idleAlert': '闲置提醒',
    'settings.secGeneral': '通用与环境',
    'settings.language': '界面语言',
    'settings.langAuto': '跟随 Orca',
    'settings.cliPath': 'CLI 路径',
    'settings.cliPlaceholder': '自动检测',
    'settings.cliDetected': '当前路径：{path}',
    'settings.cliNotFound': '默认路径下未找到 colab CLI',
    'settings.secData': '记录与数据',
    'settings.usageCount': '算力采样记录',
    'settings.availCount': '开卡统计记录',
    'settings.viewLogs': '查看采样记录',
    'settings.hideLogs': '收起记录',
    'settings.noLogs': '暂无采样记录',
    'settings.clearHistory': '清空采样',
    'settings.clearAvail': '清空开卡',
    'settings.off': '关闭',
    'settings.minUnit': '{n} 分钟',
    'settings.hrUnit': '1 小时',

    'toast.refreshed': '已刷新',
    'toast.sshCopied': '已复制：{cmd}',
    'toast.stopping': '正在停止实例…',
    'toast.stopped': '已发送停止指令',
    'toast.launched': '开卡流程已完成',
    'toast.launchCancelled': '已取消开卡',
    'toast.cleared': '已清空记录',
    'toast.minOne': '至少保留 1 张加速卡',
    'toast.saved': '已保存',

    'time.justNow': '刚刚',
    'time.secAgo': '{n}秒前',
    'time.minAgo': '{n}分钟前',
    'time.hrAgo': '{n}小时前',
    'time.dayAgo': '{n}天前'
  }
}

export function t(lang, key, vars = {}) {
  const dict = MESSAGES[lang] ?? MESSAGES.en
  let str = dict[key] ?? MESSAGES.en[key] ?? key
  for (const [k, v] of Object.entries(vars)) {
    str = str.replaceAll(`{${k}}`, String(v))
  }
  return str
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0m'
  const totalMin = Math.max(0, Math.floor(ms / 60_000))
  if (totalMin < 60) return `${totalMin}m`
  const hrs = Math.floor(totalMin / 60)
  const mins = totalMin % 60
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`
}

export function formatElapsedTimer(ms) {
  const totalSec = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000))
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function formatRelativeTime(lang, ms, nowMs = Date.now()) {
  if (!Number.isFinite(ms)) return '--'
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000))
  if (diffSec < 10) return t(lang, 'time.justNow')
  if (diffSec < 60) return t(lang, 'time.secAgo', { n: diffSec })
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return t(lang, 'time.minAgo', { n: diffMin })
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return t(lang, 'time.hrAgo', { n: diffHr })
  return t(lang, 'time.dayAgo', { n: Math.floor(diffHr / 24) })
}

export function formatRangeLabel(lang, range) {
  if (lang === 'zh-CN') {
    if (range === '1D') return '今日'
    if (range === '7D') return '7日'
    if (range === '30D') return '30日'
    return '累计'
  }
  if (range === 'ALL') return 'All'
  return range
}
