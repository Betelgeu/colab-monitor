# Colab Monitor

**English** · [简体中文](README.zh-CN.md)

A quiet Orca sidebar instrument for Google Colab — check compute efficiency, spot peak launch hours, manage running GPUs, and launch in one click.

<table>
  <tr>
    <td align="center"><img src="media/en-main-light.png" alt="Light theme" width="230" /><br /><sub>Light</sub></td>
    <td align="center"><img src="media/en-main-dark.png" alt="Dark theme" width="230" /><br /><sub>Dark</sub></td>
    <td align="center"><img src="media/en-reorder.png" alt="Launch priority sheet" width="230" /><br /><sub>Launch Priority</sub></td>
    <td align="center"><img src="media/en-settings.png" alt="Settings drawer" width="230" /><br /><sub>Settings & Logs</sub></td>
  </tr>
</table>

## What It Does

- **Catch idle burn fast**: Water-level efficiency bars pair CU spent (capsule height) with actual GPU utilization (fill height). Idle windows stay blank, so tall shells with shallow gray fills stand out immediately.
- **See when GPUs actually open up**: 24-hour status bars track your local launch success rate per hour, filterable across `G4`, `A100`, `L4`, and `T4`.
- **Control live runtimes in place**: Live GPU utilization (`nvidia-smi` with kernel-state fallback), VRAM, uptime, and session CU spend, with one-click **Terminal SSH**, **Open Web**, and **Stop**.
- **One-click priority launch**: Tap a GPU chip to launch it directly, or leave it unselected to fall through your custom priority ladder (`G4 → A100 → L4 → T4`). Tap **Order** to drag-reorder or toggle tiers on and off.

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
