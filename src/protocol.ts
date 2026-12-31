// Shared panel <-> worker contract for Colab Monitor (Apple Precision).

export type HealthLevel = 'ok' | 'busy' | 'strained' | 'critical' | 'unknown'

export type AcceleratorKind = 'gpu' | 'tpu'

export type AcceleratorId = 'H100' | 'G4' | 'A100' | 'L4' | 'T4' | 'V6E1' | 'V5E1'

export type GpuTierId = AcceleratorId

export type UtilSource = 'nvidia-smi' | 'kernel-state'

export type SkipReason = 'capacity' | 'entitlement' | 'timeout' | 'error'

export interface PriorityTierEntry {
  id: GpuTierId
  enabled: boolean
}

export interface ColabSession {
  name: string
  endpoint: string
  hardware: string
  shape: string
  variant: string
  status: string | null
  isOrphan: boolean
  utilPct: number | null
  utilSource: UtilSource | null
  vramUsedGb: number | null
  vramTotalGb: number | null
  startedAt: number | null
  sessionCuSpent: number | null
}

export interface UsagePoint {
  at: number
  deltaCu: number
  usageRate: number
  balance: number
  utilPct: number | null
  utilSource: UtilSource | null
  hardware: string | null
}

export interface DailyUsageRollup {
  date: string
  ts: number
  deltaCu: number
  weightedUtilSum: number
  weightedUtilCu: number
  utilSource: UtilSource | null
}

export interface ColabEligibility {
  eligibleGpus: string[]
  ineligibleGpus: string[]
  eligibleTpus: string[]
}

export interface LaunchProgress {
  active: boolean
  mode: 'ladder' | 'single'
  startedAt: number
  tiers: GpuTierId[]
  currentTier: GpuTierId | null
  skippedTiers: Partial<Record<GpuTierId, SkipReason>>
  message: string | null
}

export interface AvailabilityRecord {
  at: number
  hour: number
  tier: string
  outcome: 'ok' | 'capacity' | 'entitlement' | 'error'
}

export interface ColabSettings {
  language: 'auto' | 'en' | 'zh-CN'
  autoRefresh: boolean
  refreshIntervalSec: number
  lowBalanceThreshold: number
  idleAlertMinutes: number
  colabBinPath: string
}

export interface ColabSnapshot {
  status: 'idle' | 'ok' | 'error'
  balance: number | null
  usageRate: number | null
  activeAssignments: number
  sessions: ColabSession[]
  usagePoints: UsagePoint[]
  dailyUsage: DailyUsageRollup[]
  availability: AvailabilityRecord[]
  eligibility: ColabEligibility | null
  launchChain: PriorityTierEntry[]
  launchProgress: LaunchProgress | null
  lastUpdated: number | null
  error: string | null
  errorKind: 'none' | 'missing_cli' | 'auth' | 'command'
  colabPath: string | null
  refreshing: boolean
  idleSinceByEndpoint: Record<string, number>
  settings: ColabSettings
}

declare module 'orca' {
  interface PluginRequests {
    'colab.getState': { input: { locale?: string } | undefined; output: ColabSnapshot }
    'colab.refresh': { input: { silent?: boolean; locale?: string } | undefined; output: ColabSnapshot }
    'colab.launch': {
      input:
        | {
            tiers?: GpuTierId[]
            mode?: 'single' | 'ladder'
            sessionName?: string
          }
        | undefined
      output: ColabSnapshot
    }
    'colab.cancelLaunch': { output: ColabSnapshot }
    'colab.updateLaunchChain': {
      input: { chain: PriorityTierEntry[] }
      output: ColabSnapshot
    }
    'colab.openWeb': {
      input: { target: string; endpoint: string }
      output: { url: string }
    }
    'colab.stopSession': { input: { target: string }; output: ColabSnapshot }
    'colab.stopAll': { output: ColabSnapshot }
    'colab.clearHistory': { output: ColabSnapshot }
    'colab.clearAvailability': { output: ColabSnapshot }
    'colab.updateSettings': { input: Partial<ColabSettings>; output: ColabSnapshot }
  }
  interface PluginPanelEvents {
    'colab.state': ColabSnapshot
  }
}
