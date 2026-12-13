# Nocturne 阅读小组件 · 原型

一次性 UI 原型，用于比较连续玻璃薄面的信息排布。A 是本轮组合提案：采用 B 的圆键日历与 C 的侧置时钟，并把 C 的装饰重画为左下暗、右上渐亮的月食光环；它们不是生产实现。

## 运行

在仓库根目录运行：

```powershell
npx.cmd vite --host 127.0.0.1 --port 4287
```

打开 `http://127.0.0.1:4287/src/renderer/prototype/nocturne-widgets.html`。

## 比较方案

- `A` 月历 × 天际钟：B 的圆键月历 + C 的侧置时间与月食光环。
- `B` 月相日历：时钟收为紧凑横向题注，日期网格成为视觉重点。
- `C` 极光天际：时间侧置，月食光环悬于星夜边缘，日历以细线组织。

底部方案栏支持点击或键盘 `←` / `→`；URL 参数可分享状态：

- `variant=A|B|C`
- `scheme=light|dark`
- `width=wide|narrow`
- `mode=both|clock|calendar`
- `date=normal|collision|empty`
- `collapsed=1`

月食光环是固定装饰图形，不代表实时月相或天文观测数据。

顶部控件可切换阅读页亮暗截图、窗口宽度、单开状态和日期情形。期号日历为固定演示数据；点按有期号的日期只更新原型内的说明，不会访问服务或切换真实文章。

## 边界

- 阅读页背景取自已封版的 Nocturne 归档截图，不是实时 Electron 页面；小组件视觉为独立 HTML/CSS 演示。
- 字体通过 Google Fonts 在线加载；正式实现需核查字体许可并随应用提供离线可用字体。
- 本原型不包含 IPC、偏好保存、真实时钟、真实换期、生产可访问性审计或性能证明。
