# Colab Monitor

[English](README.md) · **简体中文**

把 Google Colab 的算力消耗、GPU 利用率、放货规律和一键开卡塞进 Orca 侧边栏，干干净净，一眼看完。

<table>
  <tr>
    <td align="center"><img src="media/zh-main-light.png" alt="浅色主界面" width="230" /><br /><sub>浅色主界面</sub></td>
    <td align="center"><img src="media/zh-main-dark.png" alt="深色主界面" width="230" /><br /><sub>深色主界面</sub></td>
    <td align="center"><img src="media/zh-reorder.png" alt="开卡顺位调整" width="230" /><br /><sub>拖拽调整开卡顺位</sub></td>
    <td align="center"><img src="media/zh-settings.png" alt="设置抽屉" width="230" /><br /><sub>低频设置与记录收纳</sub></td>
  </tr>
</table>

## 它帮你解决什么

- **一眼揪出空烧浪费**：算力效率水位柱把「消耗 CU（外框高度）」和「真实 GPU 利用率（内部水位）」画在同一根柱子里，空闲时段留白不造假，壳高水浅马上能看出来。
- **知道几点容易抢到卡**：按 24 小时统计各型号（`G4 / A100 / L4 / T4`）本机开卡成功率，避开经常无货的时间段。
- **运行中实例随手管**：实时显示 GPU 利用率、显存、已运行时长与本次已耗 CU，直接复制 `终端 SSH`、`打开网页` 或红字 `停止`。
- **一键顺位开卡**：点上方型号芯片可单卡直连，不选则按自定义顺延链（如 `G4 → A100 → L4 → T4`）自动尝试；点「⇅ 顺位」即可拖拽排序或开关指定卡。

## 两步安装

1. 安装并登录本地 `google-colab-cli`：

```bash
pip install google-colab-cli && colab whoami
```

2. 在 Orca 中安装本插件，按提示确认权限后点击底部状态栏 **Colab** 即可使用：

```bash
orca plugin install https://github.com/Betelgeu/colab-monitor.git
```

---

基于 [Denszh/colab-monitor](https://github.com/Denszh/colab-monitor) 重构，采用 MIT 协议开源。
