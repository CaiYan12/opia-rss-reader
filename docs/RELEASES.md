# 发行记录

本文件是 **发布考古**：每次发版的 tag、commit、产物字节数与当时的校验口径。这些信息在发版时有用，日常开工不需要 —— 故从 `AGENTS.md` 移出，只在发版/回溯时读。

现行发版流程见 `README.md`（`build.bat` / `build.ps1`）与 [Windows 运行与构建参考](agents/windows-runtime.md)；历史环境结论须先在当前检出核查。

## v0.2.2（2026-12-04）

移植橘鸦期号日历及换期滚动位置恢复、阅读小组件设置和本地时钟。缩放控件支持普通滚轮，回顶按钮新增退场淡出并遵循系统减少动效设置。 [GitHub Release](https://github.com/CaiYan12/opia-rss-reader/releases/tag/v0.2.2)

- 标签 `v0.2.2` 指向 `fc6d0a428c82269a2cdd83bee83db99e7c5c6cec`，应用版本为 `0.2.2`，两种可执行文件的 PE 固定版本均为 `0.2.2.0`，Authenticode 状态均为 `NotSigned`。 [提交](https://github.com/CaiYan12/opia-rss-reader/commit/fc6d0a428c82269a2cdd83bee83db99e7c5c6cec)
- `OpiaRSSReader-v0.2.2-portable.exe` 为 104,098,175 字节，SHA256 为 `22d349589071fdd5beab17f9922388bee4f57c853a0a1ab86d6e19fc79ed17c5`。
- `OpiaRSSReader-v0.2.2-win32-x64.zip` 为 155,897,894 字节，SHA256 为 `43b9a14b5569b286e35bdd0d887e9e5440f453231df3a8bde3f698d68bea8742`。ZIP 保留 en-US 与 zh-CN。
- 隔离源码目录执行 `npm ci`、`npm run verify`，均退出 0。651 项单测、293 项 E2E、nocturne 对比度审计和亮暗各 5 张归档比对通过。 [标签 Windows CI](https://github.com/CaiYan12/opia-rss-reader/actions/runs/47280232543)
- 发行构建使用独立依赖和从本机复制到发行目录的 Electron `43.4.1`。真实 Electron 隐藏窗口验收了换期及滚动位置恢复、缩放、回顶和重启后的设置。解压版和便携版的实际启动均验证了打包版本、渲染页面及设置 IPC，两者的 `app.asar` SHA256 一致，解压版内 72 个应用构建文件与验收输出逐字节相同。
- GitHub 发行附件的大小、状态及 SHA256 均与本地一致；发布后两个无凭据下载地址均返回 HTTP 200。

## v0.2.1r2（2026-11-28）

修复八种橘鸦定制阅读风格中的期号页脚。AI 提示和「查看网页全文 · 查看 Markdown」在栏目之后显示，两个链接沿用 RSS 地址和应用的外链打开设置。应用版本号为 `0.2.1`，Windows 可执行文件的 PE 固定版本为 `0.2.1.0`。 [GitHub Release](https://github.com/CaiYan12/opia-rss-reader/releases/tag/v0.2.1r2)

- 轻量标签 `v0.2.1r2` 指向 `6aeba300fb4d5cf318711c159b2e5be1e0a7bbb8`。 [提交](https://github.com/CaiYan12/opia-rss-reader/commit/6aeba300fb4d5cf318711c159b2e5be1e0a7bbb8)
- `OpiaRSSReader-v0.2.1-portable.exe` 为 95,296,538 字节，SHA256 为 `8aca2ed5bd6b6604c84d2847491c299b6ab98cc3e6ce942ced7c3a80b7fb738f`。
- `OpiaRSSReader-v0.2.1-win32-x64.zip` 为 146,897,901 字节，SHA256 为 `8e5b6597d8794fa58c0f2810ce7f22a8c6d1107fbab8b691d37cd0bd20b9dd30`。
- 本地 `npm run verify` 退出 0，650 项单测、285 项 E2E、nocturne 对比度审计和亮暗各 5 张归档比对通过。独立资料目录下的真实 Electron 验证两期共 8 次页脚点击。 [修复提交 CI](https://github.com/CaiYan12/opia-rss-reader/actions/runs/46133605926)
- 使用独立目录的锁定依赖和 Electron `43.4.1` 打包，ZIP 保留 en-US 与 zh-CN。两个包均启动至后台调试端点，包含相同的 `app.asar`。GitHub 附件大小与 SHA256 均与本地一致。可执行文件的 Authenticode 状态均为 `NotSigned`。

## v0.2.1r1（2026-10-31）

v0.2.1 的重发构建（r1），收 v0.2.1 之后的 nocturne 双端补完：暗侧星尘夜空 + 毛玻璃订阅卡、亮侧破晓首次实现（均封版）。应用版本号仍为 0.2.1，产物沿用 v0.2.1 命名（重发先例 `v0.1.0r1`）。

- **tag** `v0.2.1r1`（轻量）→ commit `93b4f45`
- 附件：
  - `OpiaRSSReader-v0.2.1-portable.exe` — 110,686,931 bytes（SHA256 `e797663654cca121…`）
  - `OpiaRSSReader-v0.2.1-win32-x64.zip` — 162,799,067 bytes（SHA256 `cbcddd041cf00eb8…`）
  - 解包目录 `OpiaRSSReader-v0.2.1-win32-x64\`
- 内嵌 `ProductVersion 0.2.1.0`，与基础版本一致。
- 校验口径：tsc 0 错误 / vitest 25 文件 641 项 / Playwright 273 项 / nocturne 对比度审计暗侧 text 70 + ui 14 PASS / 暗、亮各 5 张归档逐字节一致 / 亮侧 RM 与冻结档同 SHA256；CI verify run `41211671163`（@ `93b4f45`）success。
- 构建：`build.ps1` 后按 `build.bat` 步骤精简 locales（仅 en-US / zh-CN）并重新组装 zip；无 EBUSY。
- 备注：本轮本机工作区曾被 DSH 打上 Low 完整性标签，构建产物继承后无法运行（portable 报临时文件错误、unpacked 静默退出码 3）；按用户授权将仓库根、`build/`、`release/` 重设为 Medium 后修复，详见 [Windows 运行参考](agents/windows-runtime.md) 2026-10-31 补记。标签属本地元数据，不影响附件字节。
- release 自检：release 目录 portable 以 `--inspect-brk` 无窗口启动，5s 内拉起主进程。

## v0.2.1（2026-10-25）

八风格订阅页头版（V1+V2）+ 逐风格精修（nocturne / folio / y2k / pop / editorial / wabi）+ 概览目录全风格两列统一与标题页内跳转 + 验证证据链入库（归档生成脚本 / 对比度实算审计 / CI 单闸门）。

- **tag** `v0.2.1` → commit `9c53187`（annotated）
- 附件：
  - `OpiaRSSReader-v0.2.1-portable.exe` — 99,791,244 bytes
  - `OpiaRSSReader-v0.2.1-win32-x64.zip` — 159,421,177 bytes
  - 解包目录 `OpiaRSSReader-v0.2.1-win32-x64\`
- 内嵌 `ProductVersion 0.2.1.0`，与 tag 一致。
- 校验口径：tsc 0 错误 / vitest 626 / Playwright 266 / nocturne 对比度 text 70 + ui 14 PASS / 归档 5 张逐字节一致；CI verify run `40173345364`（@ 9c53187）success，Node 20 弃用注解 0 条（actions 已 v5）。
- 构建在 ZCode 代理内执行 `build.ps1`（2026-10-11 已验证通道），无 EBUSY。
- **「清场静默漏删」二发**：v0.2.0 轮残留的 `OpiaRSSReader-v0.2.0-win32-x64\resources\app.asar` 被 `WorkBuddy.exe` 持句柄一个月，build.ps1 的 release 清理对它静默失败（v0.2.0 条目同坑异因：那次是 VSCode 锁）。持有者用 Sysinternals handle64（live.sysinternals.com 临时下载）定位；经用户退出 WorkBuddy 后删除，`release/` 复核恰好三形态。构建后核对三形态的纪律再次证明必要。

## v0.2.0（2026-09-24）

八风格重设计 + 全风格定制排版 + 场景化背景 + 发行产物命名统一为 `v` 前缀。

- **tag** `v0.2.0` → commit `d3bd788`
- 附件：
  - `OpiaRSSReader-v0.2.0-portable.exe` — 95,171,122 bytes
  - `OpiaRSSReader-v0.2.0-win32-x64.zip` — 142,681,122 bytes
  - 解包目录 `OpiaRSSReader-v0.2.0-win32-x64\`
- 内嵌 `ProductVersion 0.2.0.0`，与 tag 一致。
- 校验口径：tsc 0 错误 / vitest 287 / Playwright 82。
- **构建前须关闭 VSCode**：`build.ps1` 清 `release/` 用 `-ErrorAction SilentlyContinue`，被锁文件会**静默漏删**——本次残留了旧 `OpiaRSSReader-0.1.1-win32-x64\resources\app.asar`。构建后必须核对 `release/` 恰好只有本次三形态。
- 构建由用户在 IDE 外执行 `build.bat`（IDE 内 asar `EBUSY` 风险见 AGENTS.md）。

## v0.1.0（2026-08-20）

标签化窗口重构：无边框自绘标题栏 + TabStrip + 会话持久化 + Mini 修复 + 源切换下拉 + 默认订阅星形切换。

- **tag** `v0.1.0` → commit `5d0e90e`（用户手动同步发布）
- 产物在 `release/`：portable.exe 90.74MB / win32-x64.zip 151.97MB / win32-x64 解包目录
- 当时的验证：tsc 零错误 / vitest 16/16 / Playwright 35/35；`npm run build` 在 Codex IDE 外构建成功。

## 历史批次归档

下表按发版归档各批次（曾属「未发版批次」，已随对应版本发布）：

| 批次 | 完成日期 | 说明 |
|---|---|---|
| 橘鸦定制阅读系统（五风格 × 亮暗） | 2026-08-28 | 后被八风格重设计取代 |
| 测试基建补齐 + 插件 API 文档/示例 | 2026-08-31 | vitest 268 / Playwright 75 |
| Mini 模式补齐 | 2026-08-31 | vitest 279 / Playwright 78 |
| 橘鸦风格序列重设计（八风格 × 亮暗 = 16） | 2026-09-24 | 随 v0.2.0 发布 |
| 全风格定制排版 + 场景化背景 | 2026-09-24 | 随 v0.2.0 发布 |
| 橘鸦逐风格样式修复（folio / y2k / pop / nocturne） | 2026-10-11 ~ 10-21 | 随 v0.2.1 发布；详见 `docs/STYLE-WORKLOG.md` |
| nocturne 二轮打磨（T0–T12 / #11–#23，PR #24 / merge `09c2246`） | 2026-10-21 | 随 v0.2.1 发布；16 个提交 |
| synthwave 场景性能 A/B 与 GPU 审计（`docs/GPU-AUDIT-2026-10-22.md`） | 2026-10-22 | 随 v0.2.1 发布 |
| editorial 首字下沉加粗 / wabi 阅读页视觉形象（#59–#66） | 2026-10-23 ~ 10-24 | 随 v0.2.1 发布 |
| 订阅页头版 V1 + V2 + 概览两列统一（PR #84，#67 及子票 #68–#83） | 2026-10-24 ~ 10-25 | 随 v0.2.1 发布 |
| 概览标题页内跳转 + 原文外链图标（PR #85） | 2026-10-25 | 随 v0.2.1 发布 |
| 验证/CI 基建与工程治理（verify 单闸门、归档脚本入库、fixture 入库、正本强跟踪、actions v5） | 2026-10-21 ~ 10-25 | 随 v0.2.1 发布 |
| nocturne 暗侧星尘夜空 + 亮侧破晓（封版）+ 本机打包标签修复 | 2026-10-31 | 随 v0.2.1r1 发布；详见 `docs/STYLE-WORKLOG.md` 与 Windows 运行参考 |
| 橘鸦定制阅读期号页脚恢复 | 2026-11-28 | 随 v0.2.1r2 发布 |
| 橘鸦期号日历、阅读小组件和本地时钟，缩放与回顶改进 | 2026-12-03 | 随 v0.2.2 发布 |

当前无未发版批次。
