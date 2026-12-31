# Colab Monitor — Design System (`DESIGN.md`)

## 1. Design Philosophy: Apple Precision (macOS Sequoia Sidebar Instrument)

Colab Monitor is designed as a native macOS Sequoia sidebar instrument for Orca: calm, high-density without clutter, and ruthlessly subtractive. Every pixel earns its place by answering one of four real-time operational questions:

1. **Am I wasting compute?** — Water-level efficiency bars juxtapose CU burn (capsule height) against actual GPU utilization (inner water level).
2. **When can I grab a GPU?** — 24-hour allocation success bars surface peak vs. off-peak availability at a glance.
3. **What is burning right now?** — A focused active-runtime card with live GPU utilization, VRAM, elapsed time, and direct SSH / Web / Stop controls.
4. **How do I launch in one click?** — Single-tap GPU override chips, a charcoal priority-ladder launch CTA, and a bottom-sheet priority reorder drawer.

### Core Restraint Rules
- **Single-screen architecture**: No multi-tab chrome, no redundant status badges, no fabricated 90-day FIFO estimates, no decorative KPI cards.
- **No fake data**: Idle time buckets (`ΔCU === 0`) render as pure empty space—never placeholder gray bars. Missing GPU telemetry omits pills rather than displaying `--%`.
- **Quiet chrome**: Low-frequency preferences, logs, and destructive `Clear` controls live inside the Settings drawer (`⚙️`), never cluttering the main canvas.
- **Strict color discipline**: Charcoal primary CTA in light mode (`#1D1D1F`) and high-contrast porcelain-white primary CTA in dark mode (`#F5F5F7`). Never use generic bright system-blue buttons or neon gradients.

---

## 2. Typography & Numeric Precision

```css
--cm-font-sans: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', system-ui, sans-serif;
--cm-font-display: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang SC', system-ui, sans-serif;
--cm-font-mono: ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace;
```

- **Tabular numerals**: Every balance, CU delta, utilization percentage, VRAM ratio, hourly rate, and axis tick MUST apply `font-variant-numeric: tabular-nums`.
- **Scale**:
  - Brand Title (`Colab`): `19px`, weight `700`, tracking `-0.025em`
  - Card Title (`算力效率`, `开卡成功率`, `A100 · 80G`): `15px`, weight `650`, tracking `-0.015em`
  - Primary CTA Label: `14px`, weight `650`
  - Body / Action Button: `13px`, weight `550–600`
  - Metadata / Subline: `12px`, weight `450`
  - Micro Legend / Axis / Segmented Control: `11px`, weight `500–600`

---

## 3. Color & Surface Design Tokens

All panel styling MUST consume `--cm-*` design tokens defined in `panel/style.css`. Component rules must never hardcode scattered hex values.

### Light Mode (Primary — Porcelain Canvas)
| Token | Value | Role |
|---|---|---|
| `--cm-bg` | `#F5F5F7` | Porcelain sidebar canvas |
| `--cm-surface` | `#FFFFFF` | Grouped card & sheet surface |
| `--cm-surface-subtle` | `#F2F2F7` | Segmented tracks, secondary buttons, empty capsule fill |
| `--cm-surface-chip` | `#FAFAFC` | GPU selection chips, reorder button fill |
| `--cm-border` | `#E5E5EA` | Card hairline borders & dividers |
| `--cm-border-strong` | `#D1D1D6` | Capsule outlines, interactive chip borders |
| `--cm-fg` | `#1D1D1F` | Primary ink |
| `--cm-fg-secondary` | `#6E6E73` | Secondary labels & inactive segmented text |
| `--cm-fg-muted` | `#8E8E93` | Axis labels, legend captions, metadata |
| `--cm-cta-bg` | `#1D1D1F` | Primary charcoal action button background |
| `--cm-cta-fg` | `#FFFFFF` | Primary charcoal action button ink |
| `--cm-green` | `#30D158` | High GPU utilization (`≥50%`), online dot, high availability, toggle ON |
| `--cm-green-ink` | `#1B8A38` | Accessible green text on soft green pill |
| `--cm-green-soft` | `rgba(48, 209, 88, 0.14)` | Utilization badge background |
| `--cm-red` | `#FF453A` | Stop action, failed allocation bar, critical error |
| `--cm-amber` | `#FF9F0A` | Partial success availability bar, warning |
| `--cm-low-util` | `#AEAEB2` | Low GPU utilization (`<50%`) water fill |
| `--cm-bar-empty` | `#E5E5EA` | 24h availability slot with no records |
| `--cm-scrim` | `rgba(0, 0, 0, 0.24)` | Modal / bottom-sheet backdrop |

### Dark Mode (Low-Glare Charcoal Hierarchy)
Automatically activates on `html.dark` or `@media (prefers-color-scheme: dark)` when `.light` is not set.

| Token | Value | Role |
|---|---|---|
| `--cm-bg` | `#111214` | Low-glare obsidian canvas |
| `--cm-surface` | `#1A1C20` | Elevated card & sheet surface |
| `--cm-surface-subtle` | `#24272E` | Segmented tracks, secondary buttons, capsule interior |
| `--cm-surface-chip` | `#20232A` | GPU selection chips, reorder button fill |
| `--cm-border` | `#2A2D34` | Hairline borders & dividers |
| `--cm-border-strong` | `#3A3E48` | Capsule outlines, interactive chip borders |
| `--cm-fg` | `#F5F5F7` | Primary porcelain ink |
| `--cm-fg-secondary` | `#A1A6B3` | Secondary labels |
| `--cm-fg-muted` | `#7E8492` | Axis labels, legend captions, metadata |
| `--cm-cta-bg` | `#F5F5F7` | High-contrast white primary action button |
| `--cm-cta-fg` | `#111214` | Crisp dark ink on primary action button |
| `--cm-green` | `#30D158` | High utilization, online dot, toggle ON |
| `--cm-green-ink` | `#5BE27C` | Accessible green text on dark soft pill |
| `--cm-green-soft` | `rgba(48, 209, 88, 0.16)` | Utilization badge background |
| `--cm-red` | `#FF564B` | Stop action, failed allocation bar |
| `--cm-amber` | `#FFB340` | Partial availability bar |
| `--cm-low-util` | `#636773` | Low utilization water fill |
| `--cm-bar-empty` | `#2A2D34` | 24h availability slot with no records |
| `--cm-scrim` | `rgba(0, 0, 0, 0.56)` | Modal / bottom-sheet backdrop |

---

## 4. Three-State Runtime Visual System & Motion 1 Tokens

Colab Monitor separates the three runtime lifecycles with distinct color temperature, border grammar, and restrained 60fps micro-motion (all automatically paused under `prefers-reduced-motion: reduce`):

| State | Header Pill | Instance Card Grammar | Motion |
|---|---|---|---|
| **1. Idle (`未连接`)** | Muted gray dot + `未连接` / `Idle` | Recessed surface (`--cm-idle-bg`) + `1px dashed` border (`--cm-idle-border`), hollow gray ring + `待命` badge; no SSH/Web/Stop actions | Static / zero visual noise |
| **2. Launching (`开卡中`)** | Amber pulsing dot + `开卡中` / `Launching` | **Motion 1 (Amber Breathing + Step-by-Step Ladder)**: `1.5px` warm amber border (`--cm-amber-border`), subtle amber top gradient (`--cm-amber-card-bg`), slow shimmer sweep (`2.8s`), dual-ring amber beacon (`1.6s`), live `MM:SS` timer, clickable `取消` button, adaptive multi-tier stepper (`skip` / `active` / `pending`, single-row up to 5 tiers or compact 2-row grid for 6–7), and sweeping indeterminate amber progress track (`1.5s`) | `cm-amber-shimmer`, `cm-ping-soft`, `cm-step-breathe`, `cm-sweep-indet`, `cm-cta-spinner` |
| **3. Connected (`运行中`)** | Emerald pulsing dot + `运行中 · <rate>/h` | `1.5px` emerald border (`--cm-green-border`), subtle emerald top mist (`--cm-green-card-bg`), dual-ring green beacon (`2.2s`), `已连接` pill, live GPU utilization/VRAM/uptime + right-aligned hourly rate, `4px` utilization progress bar, and `终端 SSH` / `打开网页` / coral-red tinted `停止` | Subtle green beacon pulse (`2.2s`) |

- **Base Grid**: Strict `4px / 8px` spacing scale (`--cm-space-1: 4px`, `--cm-space-2: 8px`, `--cm-space-3: 12px`, `--cm-space-4: 16px`).
- **Radii**:
  - Grouped Cards: `14px` (`--cm-radius-card`)
  - Bottom Sheets / Drawers: `18px` top corners (`--cm-radius-sheet`)
  - Buttons & Chips: `10px` (`--cm-radius-btn`) / `12px` primary CTA (`--cm-radius-cta`)
  - Segmented Control Track: `8px`, active thumb: `6px`
  - Pills, Capsules, Status Bars, Toggles: `999px` (`--cm-radius-pill`)
- **Empty State Restraint**: When Compute Efficiency has zero burn in the selected range, omit the card subtitle completely and display a single quiet centered message inside the chart area—never duplicate the empty caption.

---

## 5. Signature Data Visualization: Water-Level Efficiency Bars

- **X-axis**: Fixed time buckets for the selected window (`1D`, `7D`, `30D`, `全部` / `All`).
- **Empty buckets (`ΔCU === 0`)**: Rendered as blank space—no bar outline, no zero-height tick.
- **Active buckets (`ΔCU > 0`)**:
  - **Outer capsule height**: Proportional to bucket `∑ ΔCU` normalized against the window maximum.
  - **Inner fill height**: Proportional to CU-weighted average GPU utilization (`0%–100%`) growing upward from the bottom of the capsule.
  - **Semantic fill color**: Emerald green (`--cm-green`) when `utilPct >= 50%`; muted gray (`--cm-low-util`) when `utilPct < 50%`.
  - **Diagnostic payoff**: A tall outer shell with a shallow gray inner fill instantly exposes empty GPU burn ("壳高水浅").

---

## 6. Dynamic Accelerator Catalog & 380px Restraint

- **Account-aware catalog**: Reads the latest `eligibleGpus` and `eligibleTpus` from `~/.config/colab-cli/colab.log` (gracefully falling back to `H100 / G4 / A100 / L4 / T4` + `TPU v6e / v5e` when absent).
- **Subtractive main canvas**:
  - The **Order (`⇅ 顺位`)** bottom sheet acts as both the priority sorter and the full unlocked accelerator pool (5 GPUs enabled by default: `H100 → G4 → A100 → L4 → T4`; `TPU v6e` / `TPU v5e` default to OFF so they never hijack GPU fallback unless explicitly enabled).
  - The main Quick Launch chip strip renders only enabled accelerators (single equal-width 5-column row at 360–380px; auto-wraps to a balanced 2-row grid when 6–7 are enabled).
  - The **Launch Success Rate** filter strip spans a dedicated full-width segmented control directly beneath the card title so `All / H100 / G4 / A100 / L4 / T4` stays balanced with zero collision in both Chinese and English.
  - The Order sheet constrains `.cm-reorder-list` with a scrollable `max-height` inside a flex-column sheet so the bottom primary launch CTA is never pushed off-screen.
