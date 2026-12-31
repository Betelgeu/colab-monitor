# Colab Monitor

[English](README.md) · **简体中文**

把 Google Colab 的算力消耗、GPU 利用率、放货规律和一键顺位开卡放进 Orca 侧边栏，干干净净，一眼看完。

### 三态实时反馈（未连接 · 开卡中 · 已连接）

<table>
  <tr>
    <td align="center"><img src="media/zh-state-idle.png" alt="未连接待命态" width="240" /><br /><sub>未连接 · 待命</sub></td>
    <td align="center"><img src="media/zh-state-launching.png" alt="开卡中顺位步进" width="240" /><br /><sub>开卡中 · 琥珀呼吸与顺位步进</sub></td>
    <td align="center"><img src="media/zh-main-light.png" alt="已连接运行态" width="240" /><br /><sub>已连接 · 实时利用与计费提醒</sub></td>
  </tr>
</table>

### 深色主题、顺位调整与设置

<table>
  <tr>
    <td align="center"><img src="media/zh-main-dark.png" alt="深色主界面" width="240" /><br /><sub>深色主界面</sub></td>
    <td align="center"><img src="media/zh-reorder.png" alt="顺位调整浮层" width="240" /><br /><sub>拖拽调整开卡顺位</sub></td>
    <td align="center"><img src="media/zh-settings.png" alt="设置抽屉" width="240" /><br /><sub>低频设置与记录收纳</sub></td>
  </tr>
</table>

## 核心亮点

- **三态一眼区分，防忘关不白烧**：顶栏与实例卡随状态自动切换——未连接安静待命，开卡中琥珀呼吸并实时展示跳过/尝试中的 GPU 与计时（随时可点「取消」中止），已连接则以翡翠绿微光与 `运行中 · 11.7/h` 提醒正在计费。
- **水位柱状图揪出空烧**：外框高度代表消耗 CU，内部水位代表真实 GPU 利用率（`≥50%` 绿、`<50%` 灰），空闲时段留白不造假，壳高水浅一眼就能看见。
- **24 小时开卡成功率**：按时段统计 `H100 / G4 / A100 / L4 / T4`（及已开启的 TPU）本机放货规律，避开经常无货的窗口期。
- **按账号权限动态展示 + 一键顺位开卡**：自动读取本地 `colab.log` 解锁的加速卡（`H100 / G4 / A100 / L4 / T4` 及 `TPU v6e / v5e`）。主界面保持极简只放常用卡（默认 `H100 → G4 → A100 → L4 → T4`），随时在「⇅ 顺位」浮层勾选 TPU 或拖拽调序；在线实例支持一键复制 `终端 SSH`、`打开网页` 或珊瑚红 `停止`。

## 两步安装

1. 安装并登录本地 `google-colab-cli`：

```bash
pip install google-colab-cli && colab whoami
```

2. 在 Orca 中安装插件，按提示确认权限后点击底部状态栏 **Colab** 即可使用：

```bash
orca plugin install https://github.com/Betelgeu/colab-monitor.git
```

---

基于 [Denszh/colab-monitor](https://github.com/Denszh/colab-monitor) 重构，采用 MIT 协议开源。
