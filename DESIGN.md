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

## 4. Spacing Grid, Radii & Motion

- **Base Grid**: Strict `4px / 8px` spacing scale (`--cm-space-1: 4px`, `--cm-space-2: 8px`, `--cm-space-3: 12px`, `--cm-space-4: 16px`).
- **Radii**:
  - Grouped Cards: `14px` (`--cm-radius-card`)
  - Bottom Sheets / Drawers: `18px` top corners (`--cm-radius-sheet`)
  - Buttons & Chips: `10px` (`--cm-radius-btn`) / `12px` primary CTA (`--cm-radius-cta`)
  - Segmented Control Track: `8px`, active thumb: `6px`
  - Pills, Capsules, Status Bars, Toggles: `999px` (`--cm-radius-pill`)
- **Restrained Micro-Motion**:
  - Interactive press: `transform: scale(0.985)` over `110ms ease`.
  - Bottom sheet / drawer entrance: `220ms cubic-bezier(0.22, 1, 0.36, 1)`.
  - Online status dot: subtle `2.2s` breathing halo; zero flashy shimmer or bouncing loops.
  - Honors `prefers-reduced-motion: reduce`.

---

## 5. Signature Data Visualization: Water-Level Efficiency Bars

- **X-axis**: Fixed time buckets for the selected window (`1D`, `7D`, `30D`, `全部` / `All`).
- **Empty buckets (`ΔCU === 0`)**: Rendered as blank space—no bar outline, no zero-height tick.
- **Active buckets (`ΔCU > 0`)**:
  - **Outer capsule height**: Proportional to bucket `∑ ΔCU` normalized against the window maximum.
  - **Inner fill height**: Proportional to CU-weighted average GPU utilization (`0%–100%`) growing upward from the bottom of the capsule.
  - **Semantic fill color**: Emerald green (`--cm-green`) when `utilPct >= 50%`; muted gray (`--cm-low-util`) when `utilPct < 50%`.
  - **Diagnostic payoff**: A tall outer shell with a shallow gray inner fill instantly exposes empty GPU burn ("壳高水浅").
