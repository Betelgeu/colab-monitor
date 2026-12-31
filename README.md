# Colab Monitor

**English** · [简体中文](README.zh-CN.md)

A quiet Orca sidebar instrument for Google Colab — see compute efficiency, track hourly GPU availability, monitor live runtimes, and launch in one click.

### Three-State Live Feedback (Idle · Launching · Connected)

<table>
  <tr>
    <td align="center"><img src="media/en-state-idle.png" alt="Idle standby state" width="240" /><br /><sub>Idle · Standby</sub></td>
    <td align="center"><img src="media/en-state-launching.png" alt="Launching amber stepper state" width="240" /><br /><sub>Launching · Step-by-Step Ladder</sub></td>
    <td align="center"><img src="media/en-main-light.png" alt="Connected live state" width="240" /><br /><sub>Connected · Live Burn & Util</sub></td>
  </tr>
</table>

### Dark Theme, Priority Reorder & Settings

<table>
  <tr>
    <td align="center"><img src="media/en-main-dark.png" alt="Dark theme" width="240" /><br /><sub>Dark Theme</sub></td>
    <td align="center"><img src="media/en-reorder.png" alt="Launch priority sheet" width="240" /><br /><sub>Drag-to-Reorder Priority</sub></td>
    <td align="center"><img src="media/en-settings.png" alt="Settings drawer" width="240" /><br /><sub>Settings & Sample Logs</sub></td>
  </tr>
</table>

## What It Does

- **Unmistakable three-state feedback**: Idle stays quiet and dashed; Launching breathes warm amber with a live timer, step-by-step ladder progress, and one-click **Cancel**; Connected lights up emerald with a `Live · 11.7/h` header pill so you never forget an active GPU.
- **Catch idle burn fast**: Water-level efficiency bars pair CU spent (capsule height) with actual GPU utilization (fill height). Idle windows remain blank—tall shells with shallow gray fills stand out at a glance.
- **24-hour GPU launch success rate**: Track your local launch hit rate by hour across `G4`, `A100`, `L4`, and `T4`.
- **One-click priority launch & runtime controls**: Tap a chip for a single GPU or fall through your custom priority ladder (`G4 → A100 → L4 → T4`), then manage running GPUs with **Terminal SSH**, **Open Web**, and **Stop**.

## Install in Two Steps

1. Install and sign in to `google-colab-cli`:

```bash
pip install google-colab-cli && colab whoami
```

2. Install the plugin in Orca, confirm the permission prompt, and click **Colab** in the status bar:

```bash
orca plugin install https://github.com/Betelgeu/colab-monitor.git
```

---

Redesigned from [Denszh/colab-monitor](https://github.com/Denszh/colab-monitor) under the [MIT License](LICENSE).
