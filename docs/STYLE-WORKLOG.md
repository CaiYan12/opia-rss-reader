# 橘鸦风格逐轮修复工作日志

本文件是**逐轮施工记录**：每一轮改了什么、验了什么、还欠什么。`AGENTS.md` 只保留「改这个风格前必读本文件」的指针 —— 日常开工不需要这些历史，回溯某次为什么这么改时才读。

**现行约束以 `AGENTS.md` 为准**（变体覆盖选择器约定、绘制陷阱、分层硬约束、验证标准）。本文件记录的是**历史决策与实测数字**。

- [ ] **小组件施工资料归档。** [八套橘鸦风格](../DESIGN.md#八套风格)的小组件全部完成并通过验收后，统一归档 `.scratch/`，并在本日志记录归档位置。归档之前保留本地票据、探针与采集日志。

## nocturne（暗夜精修式）

需求文档：`docs/juyathemesworks/nocturne/nocturne-dark.md`（含 §5 / §7.1 两段实施期校正）。
亮侧破晓（2026-10-31 实现，待视觉认可）：`docs/juyathemesworks/nocturne/nocturne-light.md`。
归档基线：`docs/juyathemesworks/nocturne/nocturne-dark-*.png`（5 张，`scripts/nocturne-visual-walkthrough.mjs --verify` 逐字节校验）。

### 二轮打磨（2026-10-20 ~ 10-21，SPEC #10 / 票据 #11–#23）

12 票 T0–T12，一票一提交，集成分支 `feat/nocturne-round2`，PR #24 → merge `09c2246`（`--no-ff`，分支保留）。

**回退锚点**：施工前 HEAD `47538b1`（整轮 `git reset --hard 47538b1`，或按票 revert）。

**两个不同语义的历史提交（勿混写）**：

- `75dee1f` = **最后一次样式改动**（刊头极光带 —— 修掉「根本没有极光」的根因）
- `134372c` = **封版归档提交**（纯文档：冻结状态、覆盖范围、`start.bat` 新语义）

**施工前基线（实测）**：tsc 0 / vitest 20 文件 397 / Playwright 90 / 审计 exit 0（text 63 + ui 7）/ `--verify` exit 0。

**逐项结果**：

| 票 | 改动 | 实测数字 |
|---|---|---|
| T1 | `color-scheme: dark` 落 `.view-scroll:has(...)` | 订阅页+阅读页 scroller computed = dark；根置 light 后仍 dark |
| T2 | `--jy-lead-text: #adb0b8`；`#N` 转 accent | 导语 **7.0104:1**（旧 muted 4.4915，正文 8.8402）；编号对底 5.5953 |
| T3 | `brightness(.88)` + 发丝描边（`box-shadow 0 0 0 1px` + 极淡 accent 晕） | 图片内容色 (59,74,143)→(52,65,126)；几何零变化 |
| T4 | ≤640px 单列回落图宽 `100%` | 图列 508.00 == 内容列 508.00 |
| T5 | `--jy-ov-bleed: 8px` 驱动三处；暗侧 `.juya-entry` 水平内衬→0 | 三视口 **−2.00/+8.00 → 0.00/0.00** |
| T6 | 导语 `text-wrap: pretty`；`text-autospace: normal` 落 `.juya-issue`；拉丁在前字体栈 | 孤字 2→0 组；h1 Δ0（正对照 +5px）；`line-break: strict` 实测无差异故不加 |
| T7 | 导语竖线 border-box 渐变；栏目线横向渐变；移除导语外发光 | 两端 `rgb(34,34,40)`/`rgb(31,30,32)`（8% 白叠底，非裸底） |
| T8 | 远层品红 alpha **0.36 → 0.5** | 远层 R−G 16→22、Δ 32→41、压制比 1:4.8→1:3.7；字形改写 0 |
| T9 | dust 六层 **38/47/58/129/161/199**；概览焦点环 | 两两比值距整数最小 **0.2241**；焦点环 7.5058:1 |
| T10 | 原生 `<dialog>` lightbox（portal 到 body） | 裸图开 / 链接图不开；归档零像素变化 |
| T11 | `documentElement[data-app-hidden]` + 6 个动画载体逐个 paused | `getAnimations()` 无 running；只覆盖一半时剩余 running 恰为 `jy-noct-aurora-far` |
| T12 | 文档 + 全量验证 | tsc 0 / vitest 445 / Playwright 104 / 审计 0 / `--verify` 0 |

**收口双轴评审抓到的两处真缺陷**（已修）：

1. **亮侧被改**（Standards）：T10 的 `NocturneImage` 无条件包 `SafeLink`，使 `nocturne-light` 凭空多出 `<a>` 与可点行为。修法：`wrapLinks` 由 `variantId` 派生逐层透传；新增「亮侧零 `<a>`」渲染断言。反向验证：去掉门控 → 恰 1 红。
2. **守卫盲区**（Spec）：B4「导语不得有非 `inset` 外阴影」只扫了部分规则，暗侧 `.juya-lead` 有 3 条，第 3 条加外发光不转红。修法：按选择器前缀全量扫描。反向验证：注入到第 3 条 → 新断言红。

**另有测试稳定性修正**：`nocturne-pause` 的冻结断言原以「置标记瞬间」为基线，主线程忙时会把暂停落地延迟量进去（全量并行偶发失败，隔离 6/6 通过）。修法：置标记后等两帧再取基线；阈值未放宽。

**T11 的范围裁决（明确不做的事）**：只做 `document.hidden` 暂停。**不做动画 `filter`→`opacity` 重构** —— 理由：**无实测数据**支撑（headless 无法测真实 GPU 开销，也尚未在真实窗口用 `app.getAppMetrics()` 补数据；若要重开，需先把阈值定好再测）。同理 `scroll-margin-top` 不做（`SafeLink` 拦截，不发生页内跳转）。

**已知验证缺口（如实记录）**：

1. 「其他风格 / `nocturne-light` 归档逐字节不变」**无法用归档证伪** —— 仓库只有 nocturne-dark 的 5 张归档。替代证据是「全部改动为复合作用域 + 共享层零改动静态守卫 + 亮侧渲染产出断言」。要真正证伪需先给其他变体建基线归档。
2. T5 的宽屏只断言 plate **右缘**与概览线右缘（plate 左缘是图文两列分界，不是内容栏左缘）；窄窗（单列）才比左右两缘。
3. T6 / T5 / T3 的截图类验收存于 Playwright 附件与 `out/`（gitignore），未入仓；入仓的只有五张归档 PNG。

**待真机验收（无头覆盖不到）**：内容区滚动条与原生控件观感（T1）、最小化 / 隐藏 / Mini 切换时动画暂停（T11）。

### 首轮（2026-10-12，#1–#9 九票，merge `83a70d9`）

①Scene 新增 `dust`/`nebula` 预设（`dust` 靠平铺 `radial-gradient` 得一两千点量级，不生成 DOM 节点）；②三层 nebula 接线（alpha 0.07/0.04/0.025，中心区避让）；③字体三档（DengXian / Noto Sans SC / JetBrains Mono）；④刊头 neon 标题；⑤阅读窗 700px 覆写 + 24px 遮罩 alpha 0.3；⑥导语 `--jy-lead-bg` 0.08 + 左竖线外阴影发光、栏目线 0.22；⑦概览序号发光；⑧图文回流（右列限 2 张）；⑨收口守卫组 + 叠加态对比度全量实算 + 视觉走查归档。

验证：tsc 0 / vitest 388 / Playwright 90。

**归档图陈旧缺陷（合并时由 `--verify` 发现并修复）**：`3a63626` 改了 nebula n3 锚点却只重跑审计与字体探针、未重跑视觉走查，致 4 张阅读页归档仍是修正前的像素，`--verify` 返回 exit 1。重生后 exit 0。
**教训：改了影响渲染的 CSS 取值后必须重跑归档生成（写入模式）；`--verify` 只比对不写盘，正是暴露该缺陷的闸门，不可当工具噪声跳过。**

**封版（2026-10-12）→ 解冻（2026-10-20）**：用户确认可封版后该风格冻结；2026-10-20 用户指令「继续优化 nocturne 的风格表现」→ SPEC #10，冻结解除，改由票据范围约束。

### 星尘夜空与毛玻璃订阅卡（2026-10-31，封版例外）

触发：用户转述朋友反馈「暗夜精修式暗色下背景星辰不明显、背景纯黑，不符合设计直觉」。grill 两轮定稿（Q1–Q9），用户随后明确「卡片背景可以用毛玻璃模糊」，并认可视觉候选、授权提交。

范围与决策：

- 只动 `nocturne-dark`；亮侧、其余七风格、共享层、应用主题、依赖未动。
- 两页都挂 `<Scene dust nebula stars />`：阅读页在 `.juya-issue` 前，订阅页在头版前、卡片列表下。
- 深靛蓝黑底 `--jy-bg #0e0c18`；`--jy-muted` 提亮到 `#9a9ba6`；顶部中央洗光删除，改由 Scene 雾承担。
- 雾：n1 `145%×125% at 0% 0%` α0.105 / n2 `85%×95% at 100% 0%` α0.05 / n3 `75%×80% at 0% calc(100% - 136px)` α0.03；三层允许重叠、覆盖中心；窄窗单顶带 α0.08。
- 星尘：dust 覆写十层（尺寸 46/55/70/83/104/122/157/175/194/258，点数 1461 @1280×800），135° mask 左上密→右下疏；亮星两层（11s/14s 错相慢闪）；星点均为装饰层，不参与文字 AA。
- 订阅卡：`rgba(20,19,28,0.68)` + `backdrop-filter: blur(18px) saturate(125%)`（不支持模糊的引擎回落半透明）。
- RM / 不可见暂停：星尘、亮星与 `::after` 均显式复位或暂停；`.juya-root` 仍无 animation。

验证（2026-10-31）：

- `npm run typecheck` exit 0；`npm run build:dir` 成功。
- `node scripts/nocturne-visual-walkthrough.mjs`：5 张归档重生成，RM 证据全 PASS。
- `node scripts/nocturne-contrast-audit.mjs`：70 text + 14 UI PASS，exit 0；480 / 700 / 800 导语 E2E 实测 **6.7330 / 6.5257 / 6.6061**。
- `npx vitest run tests/unit/juyaCssGuard.test.ts` exit 0（259 passed）；定向 Playwright（`feed` / `nocturne-pause` / `contrast`）exit 0（45 passed）。
- 全量 `npm run verify` exit 0：typecheck 0；Vitest **25 文件 627 项**；Playwright **266 项**；对比度审计 text 70 + ui 14 PASS；5 张归档逐字节一致、RM 证据全 PASS。

边界：星点是装饰层，不参与文字 AA；订阅卡文字对比按合成层手算 ≥5:1；`backdrop-filter` 是新的合成层，perf probe / 真实窗口复核待做；静态归档帧中卡后星点稀疏，滚动或亮星经过卡后时最明显。

封版与后续：用户于同日认可暗侧「星尘夜空」并封版（2026-10-31）；亮侧破晓同日实现（见下节），设计/实施记录在 `docs/juyathemesworks/nocturne/nocturne-light.md`；暗侧不再改。

### 亮侧破晓（2026-10-31，封版）

范围与决策：

- 只动 `nocturne-light`；暗侧封版、其余七风格、共享层、应用主题、依赖不动。共享 `Scene` / 订阅页头版只加亮侧覆写。
- 场景：左下晨霞（珊瑚/杏/蜜桃/晨金/玫瑰）+ 右上冷底（青瓷/青绿/长春花/薰衣草）九层静态渐变；晨光弧 + 两条流云带 + 两组等高线；横向 mask 让正文列中心最低。
- 正文 veil：`.juya-issue::before` 中心 0.74 雾白、两侧 0.58，顶部薰衣草 0.32 / 底部蜜桃 0.12；z-index -1、pointer-events none。
- 晨雾：`dust::after` 的 `jy-noct-light-mist` 120s alternate，只动 transform，**不写 will-change**（常驻提升层会让 RM/冻结档产生 ±2 级栅格噪声）；RM 与冻结档现逐字节相同。
- 订阅卡：`rgba(255,255,255,0.7)` + `backdrop-filter: blur(14px)`（无 saturate）；不支持模糊时回落 `rgba(255,255,255,0.9)`。
- 表面：H1 墨色 + 84×2px 晨光/青绿细线；导语 4% 底 + `--jy-lead-text #5b5c65` + `#c24d36 → #2f7f78` 渐变竖线（晨光端为过 UI 3:1 压深）；概览焦点环 `2px solid #4f5ed8`。
- AA 校准：muted `#5f6069`（候选 `#66676f` 在 480 最暗可达面只有 4.47）；概览序号/头版 kicker 用 `--jy-link #4051c9`（accent #4f5ed8 同面 4.34，只留焦点环/未读点等非文本 UI）；头版 host 用 `--jy-text`；头版 H1 不继承暗侧靛蓝辉光。
- 字体不动：Inter/SF Pro 未安装，README TODO 留字体 CDN。

验证（2026-10-31）：

- `npm run verify` **exit 0**：typecheck 0；Vitest **25 文件 641 项**；Playwright **273 项**。
- 亮侧 `scripts/nocturne-light-walkthrough.mjs --verify`（端口 4200）：5 张亮侧归档逐字节一致；真实像素审计全 PASS（正文 8.94–9.04 / muted 5.02–5.07、hover 4% 面 5.30–5.34 / 导语 4.85–5.20 / 卡片 muted 5.60–6.03 / 焦点环 4.30–4.35）；RM 证据全 PASS 且 RM 图与冻结档同 SHA256。
- 暗侧：`nocturne-contrast-audit.mjs` 70 text + 14 UI PASS；5 张暗侧归档逐字节一致。
- 双轴评审后修正：`verify:ci` 不接归档比对；端口避让 4200；注释 token 对齐；H1 细线补 pointer-events；亮侧头版 H1 去暗侧辉光；卡片去 saturate；补 muted hover 像素行。

亮侧归档：`docs/juyathemesworks/nocturne/nocturne-light-*.png`（5 张：阅读刊头 / 首条图文 / 订阅页 / 560 / RM）。

边界：用户同日确认封版并授权提交（2026-10-31），push 另等指令；`backdrop-filter` 真机性能未复核；字体 CDN 未做；亮侧审计只在本机 verify 链路（CI 按仓库约定不比对归档）。

## folio（纸感精读式）

四轮全部完成（2026-10-11）。验证 tsc 0 / vitest 291 / Playwright 85 / SDD 全流程评审 + 最终验收 PASS。

1. 横格下沉段落按行高对齐、条目去卡片透明、概览两列失效修复
2. 段首缩进 2em + 图文内容流排布（首图开卷 / 窄幅左右错位）
3. 变体覆盖死选择器修复 + muted 对比度 AA
4. 基层链接标签 / hover 修复 + h2 文武线 + 朱菱分隔符 + 订阅页纸面满屏

评审建议「印章压日期行」（`37e8feb`：日期行 padding-right 88px 右让印章、印章零改动）已实现，独立提交可回退。

### 阅读小组件（2026-12-05）

用户确认后合入本地 `main`，收口提交 `b1cc31d`。设计与范围见 [Folio 小组件规格](SPEC-2026-12-05-folio-reading-widgets.md)。本轮围绕本地时钟、期号日历和浮窗开合，沿用阅读页已有的设置与缓存换期逻辑。

- **折角小笺。** `1fff502` 将外壳和内部排版改成暖纸信笺，时钟用衬线读数与朱色双线，收起时沿用纸签轮廓。`bac01fd` 收敛纸面纹理与朱色层级，将悬停反馈留给可操作控件。`b1cc31d` 用细线折叠符号替换通用收起图标。
- **日期辨识。** `affb58b` 让翻月按钮与日历网格右缘齐平，以朱色字与短划标记可切换日期、以朱印标记当前期号、以小菱标标记今天。无期号日期使用浅墨，今天与当前期号重合时两种标记各自可读。
- **动效回归。** 纸面细节与开合动效叠加时，原有悬停过渡曾失效，`c8be3f8` 恢复该过渡。最终 [阅读控件 E2E](../tests/e2e/reading-controls.spec.ts) 覆盖按钮与纸签移入、移出时的反馈，以及键盘和减少动效下的开合。后续加动效时一并复看悬停进入与离开。
- **合并验收。** `b1cc31d` 上的 `npm run verify` 退出码为 `0`。651 项单测、298 项端到端测试和暗夜精修式亮暗归档通过。本机原始日志与退出码保存在 `out/folio-merge-b1cc31d/main-verify.log` 和同目录 `main-verify-exit.txt`。

## y2k（千禧网页式）

七项完成（2026-10-11，审计建议①–⑦）：中文字体栈落地；段首缩进 2em；EntrySplit 嵌套 h3 字号 17px（后由共享层统一）；亮侧铬字渐变末档深化 + 上白下暗双影（**`text-shadow` 在 `background-clip:text` 下会盖住渐变填充，禁用**）；星光砖 56→160px 双层错相；暗地平网格抬入视口 + 线 alpha 0.28→0.35；四处装饰伪内容改空 alt + `@supports not (background-clip: text)` 实色回退。

验证 tsc 0 / vitest 298 / Playwright 86。**待真机核对**：SimSun 高分屏渲染、160px 砖密度。

### 阅读小组件与背景复核（2026-12-05 至 12-06）

用户确认后合入本地 `main`，收口提交 `6d493a5`。设计与范围见 [Y2K 小组件规格](SPEC-2026-12-05-y2k-reading-widgets.md)。施工分为外壳与时钟、方键日历、宽窄窗组合、实物对照与验收四步。

- **桌面终端。** `46c8d35` 与 `804821f` 落地共用像素斜边硬壳、凹入式七段液晶屏和方键日历。可切换日期以凸键表示，当前期号持续凹入，今天用独立角标。实物对照用 Casio F‑91W、A168 和 HP 12C 核对屏框、背光与键帽，本机记录在 `out/y2k-reading-widgets/physical-comparison.md`。
- **宽窄窗与换月。** `9000210` 按实际面板宽度与正文右侧留白判断常驻展开。评审时发现月历变为六周后出现滚动条，导致横向位移。`03d1de9` 为带日历的面板预留对称滚动条槽。[阅读控件 E2E](../tests/e2e/reading-controls.spec.ts) 覆盖宽窄窗、六周月份、换期后的焦点以及风格切换。
- **背景复核。** 用户看过预览后要求修复亮暗两侧成排重复的星星，并补足暗侧渐变。`6d493a5` 用两套错开排布的四芒星替换十月记录中的 160px 星砖，将暗侧向下渐变放进随阅读视口停留的场景层。[阅读页 E2E](../tests/e2e/reader.spec.ts) 覆盖缩放下的长文滚动。隐藏 Electron 复看了宽窗、窄窗与暗侧滚动，本机前后对照、滚动截图及采样保存在 `out/y2k-reading-widgets/desktop-preview-03d1de9/`。
- **合并验收。** `6d493a5` 上以默认端口执行 `npm run verify`，退出码为 `0`。651 项单测、309 项端到端测试和暗夜精修式亮暗归档通过。本机日志为上列目录中的 `merged-6d493a5-verify-default-port.log`。首次改用其他端口时，固定使用 `4173` 的 Editorial 用例超时，恢复默认端口后该用例定向复测与全量回归均通过。

## pop（波普艺术式）

七项完成（2026-10-11，批准 ①a②b③④⑤⑥⑦；**未批不做：①b 字体栈、②a 纯 CSS 自由化四项**）：暗色减黄；暗 chip 覆盖（16.3:1）；爆炸星移出 h1 文字盒；h1 `text-shadow` 印刷感；两条 hover 包进 `prefers-reduced-motion: no-preference`；日期贴纸 `nowrap` + ≤520px 降级；期号 MM.DD 超大斜置大字（核实时发现 **`JuyaIssue` 无独立期号字段**，从头日期取）。

刊头多色矩形拼贴（第三批）：`.juya-masthead` 改 grid 拼贴（蓝沟槽 + 品红标题面板 + 荧光黄期号面板 + 黑底 Ben-Day 色带）；期号黑字对黄底 14.95:1；≤520px 期号面板整体隐藏。

验证 tsc 0 / vitest 314 / Playwright 86；窄窗 12px 列沟槽已修（`gap: 12px 0`），最终提交 `0e1c04a`。

### 阅读小组件（2026-12-06，SPEC-2026-12-06-pop-reading-widgets，票 01–04）

集成分支 `feat/pop-reading-widgets`，票 04 分支 `feat/pop-04-acceptance` @ `43bece9` → `505de3f`。
只动小组件作用域（`juya.css` 的 `.issue-widget-pop` 段）、`IssueClock` / `IssueWidget` / `IssueCalendar`
与 `reading-controls.spec.ts`；共享几何常量、其余七风格、通用阅读、IPC 契约均未动。

**票 04 唯一的产品代码改动（`505de3f`）。** 波普艺术式展开态的时钟根节点此前不带
`role="group"` / `aria-label="本地时钟"`，读屏只能逐段读时分、秒、时制与时区（规格用户故事 27）。
修法是给 `IssueClock` 加可选 `pop?: boolean`，只在 `pop && !y2k && !compact` 的展开分支下发该
语义，由 `IssueWidget` 已有的 `pop` 判定传入。**不自行从 store 反推变体**：`parseJuyaIssue`
失败时 `variantId` 为 undefined、小组件按通用外观渲染，而 store 仍会解析出 pop，那会给通用外观
凭空加语义。千禧网页式的独立分支本就带同名分组，纸感精读式与通用阅读保持原可访问树，收起态
（`compact` 提前返回）不受影响。

**可访问树改动前后对照（Playwright `ariaSnapshot`，六份）。**

| 侧 | 展开态 | 收起态 |
|---|---|---|
| pop | 新增 `group "本地时钟"` 包住 `time` 与 `paragraph` | 逐字不变 |
| folio | 逐字不变 | 逐字不变 |
| 通用阅读 | 逐字不变 | 逐字不变 |

```
pop 展开  - time: 01 04 :05 PM              pop 展开  - group "本地时钟":
          - paragraph: Asia/Shanghai · UTC+8         - time: 01 04 :05 PM
                                                     - paragraph: Asia/Shanghai · UTC+8
```

**验收证据（本机 `out/pop-reading-widgets/ticket04/`，gitignored）。**

- **整页与局部。** 隐藏 Electron（真实 main/preload/IPC、独立 userData/sessionData/crashDumps、
  窗口 `isVisible=false`/`isFocused=false` 回读断言），10 个样本：亮/暗 × 双开/单开时钟/单开日历/
  收起，加窄窗 720×560 与暗侧 120% 缩放。双开面板 224×341.07 CSS px 占视口 6.19%，正文列宽
  760 CSS px 占 47.5%，面板与正文列不重叠（余量 424 CSS px）。实际字形由 CDP
  `CSS.getPlatformFontsForNode` 读得 Impact（不是正文的 Segoe UI）。
- **实物并排。** 八份印刷实物逐项复看，量化口径在 `physical/`、`dots/`。
  套版错位 6/12 CSS px = 1.59/3.18 mm，落在 DESIGN.md 写的「一至三毫米」区间，读作故意错版。
  齿孔 15 个、间距 14.29 CSS px、缺口宽 7.43 / 深 4.0；内容最后一行到带顶净空 **29.07 CSS px**、
  焦点环外缘到带顶 **124.17 CSS px**，都不侵入。
- **短录屏。** 亮/暗/减少动效各一段（7.40 / 7.80 / 7.50 s），帧间隔取自采集时刻真实时间差。
  悬停 `matrix(1,0,0,1,1,1)` + 硬影 1px；按压 `matrix(1,0,0,1,2,2)` + 硬影 0；释放后
  `aria-pressed` 落到 12 月 4 日且标题变为 `AI 早报 2026-12-04`；键盘焦点 `:focus-visible` 命中、
  外扩 6.86 CSS px。减少动效下过渡为 0s，但按压终态位移仍在。
- **回归边界。** 17 条定向复核逐条实跑，17/17 exit 0（窄窗 / 内容缩放 / 六周月份 / 四种日期状态 /
  风格切换 / 共享路径）。
- **全量验证。** `npm run verify` **exit 0**：tsc 0；Vitest **25 文件 664 项**；Playwright **321 项**；
  nocturne 对比度 text 70 + ui 14 全 PASS；10 张归档逐字节一致。

**本轮发现的缺陷（未修，均在 `juya.css`，不在票 04 白名单）。**

1. **票根头网点从标题文字里穿出。** `.issue-widget-controls` 同时铺网点背景与「阅读小组件」标题，
   实测网点周期 **8.99 CSS px < 字符框高 13.71 CSS px**（比值 0.656），亮侧 20 个网点中心落在字符
   框内、12 个被笔画三面以上夹住；暗侧 5 / 3。DESIGN.md 那条规则的自述依据（「网点周期大于小号
   中文字身」）在产品里不成立。静态守卫 ③ 只校验「铺网点的选择器是 `.issue-widget-controls`」，
   把它当无文字面放行，覆盖不到这条。
2. **暗侧票根头网点对比 1.06:1**（亮侧 2.89:1），低于非文本 3:1，网点在票根头上等于失活；
   标题本身达标（暗 13.27 / 亮 18.04）。
3. **收口带齿孔开口方向与注释相反。** 注释写「挖在收口带的下缘（向外开口）」，实际
   `radial-gradient(circle 4px at 50% 0, …)` 让缺口落在带的**上缘**、向上切进面板下方 4 CSS px。
   SPEC 的两条硬约束（只在底边收口带上、不侵入内容与焦点环）都成立，视觉也可接受，属注释缺陷。
4. **实物图缺一张。** 票据要求八份并排，`out/pop-reading-widgets/refs/` 实际 8 个文件里没有
   `poster-1967-untouchable.jpg`；且该目录无来源 / 许可记录。

**边界。** 隐藏窗口的 DOM 焦点不等于 OS 前台焦点；本轮未显示或聚焦窗口。截图与录屏是证据，
不写成断言。暗侧票根头网点失活是已知取舍的副作用，未改。

#### 网点与文字分层（2026-12-06，票 05）

票分支 `feat/pop-05-dots-layering`，父 `8db48c7`；产品改动 `1be619e`。
只动 `juya.css` 的 `.issue-widget-pop` 段、`juyaCssGuard.test.ts`、`reading-controls.spec.ts`，
以及本轮的两份文档（`DESIGN.md` 一句、本记录）。

**缺陷（票 04 实测，本轮修）**

1. **网点穿字。** `.issue-widget-controls` 同时是网点载体与「阅读小组件」标题的容器，
   `background-size: 9px 9px`，网点周期 **8.99 CSS px < 字符框高 13.71 CSS px**（比值 0.656）。
   亮侧 20 个网点中心落进字符框、12 个被笔画三面以上夹住；暗侧 5 / 3。
2. **暗侧网点失活。** `--jypop-w-dot` 两侧同为 `rgba(255,255,255,0.32)`，而暗侧带底是荧光黄
   `#ffe957`（暗侧 `--jypop-w-ink` 就是荧光黄），白点压黄底 **1.06:1**，等于隐形。
3. **两处注释错。** 票根头注释写「纯装饰，无文字」而它承载标题；齿孔注释写「挖在下缘、
   向外开口」而 `circle 4px at 50% 0` 让缺口落在上缘。

**修复方向：分层（A），不选局部垫底（B）。** B 也能挡住穿字，但「网点与文字同元素」这个
形态静态守卫看不见——守卫只读文本，读不到层叠结果；A 让「铺点的选择器」与「承载文字的选择器」
成为两个实体，守卫才能断言。同时 A 保住「黑带印白点」的识别：网点仍铺满整条票根头，只是被
文字的同色实底挖空（印刷 knockout 语汇，未引入新色相）。

**做法**

- 网点迁到 `.issue-widget-controls::before`：`content: ''`、`inset: 0`、`pointer-events: none`、
  `z-index: 0`，`radial-gradient(...) 1.4px / 9px 9px` 原样保留。
- 标题与收起键：`position: relative; z-index: 1`，`background(-color): var(--jypop-w-ink)`
  （与带底同源），`box-shadow: 0 0 0 3px / 2px var(--jypop-w-ink)` 补衬边——0 模糊外扩只扩
  涂色面积，不改布局、不改字位。
- 网点色双门槛：暗侧 `rgba(20,20,20,0.55)` → 合成 `rgb(126,116,50)` 对荧光黄 **3.85:1**；
  亮侧 `rgba(255,255,255,0.36)` → 合成 `rgb(105,105,105)` 对近黑 **3.36:1**。
  亮侧同时从 0.32 提到 0.36：原值只有 2.89:1，也在非文本 3:1 之下（票 04 已记录）。
  暗侧止于 0.55 是有意的上限——0.65 会到 5.27:1，逼近标题黑字（14.95:1）那一层，
  点阵会与字形抢层级。
- 注释更正：票根头改述为「网点在 ::before 装饰层、文字用同色实底挖空」；齿孔改为
  「上缘、圆心在瓦片 y=0、向上切进面板下方 4px、下缘是直面」，并注明票 04 曾误写下缘。

**守卫（`③ 网点只落在无文字装饰层`）**

旧判据只看「铺点的选择器是不是 `.issue-widget-controls`」，把有文字的票根头当无文字面放行，
正好漏掉这个缺陷。新判据校验不变量本身：

- 铺点的选择器必须是 `::before` / `::after`，`content: ''`，`pointer-events: none`，`z-index: 0`；
- 票根头本体不得再铺 `background-image`（这正是缺陷 1 的形态）；
- 标题与收起键必须带 `var(--jypop-w-ink)` 实底、`position: relative`、`z-index > 0`。

**红→绿（实跑）**

注入回原缺陷（把 `background-image` + `background-size` 加回 `.issue-widget-controls`）：

```
× ③ 网点只落在无文字装饰层：铺点的选择器不得与可见文字同层 19ms
AssertionError: 铺网点的选择器必须是不含文字的伪元素装饰层，实际：.issue-widget-pop .issue-widget-controls
 ❯ tests/unit/juyaCssGuard.test.ts:7080:9
 Tests  1 failed | 285 skipped (286)      ← exit 1
```

恢复后 `Tests 1 passed | 285 skipped (286)` ← exit 0；整文件 `286 passed`。
日志：`out/pop-reading-widgets/ticket05/05-guard-red.log` / `05-guard-green.log`。

**视觉复核（隐藏 Electron，1.75 DPR，口径：`::before` 开/关 A/B 差分）**

为什么改口径：亮侧白字的抗锯齿会路过网点合成灰 `rgb(105,105,105)`，暗侧黑字会路过
`rgb(126,116,50)`，票 04 的按色分类器因此会把字形边缘误判成网点。本轮改抓「同一页面、仅关掉
`::before` 网点层的对照」，**网点像素 := on 与 off 逐像素不同**，连通成团取质心。

| 侧 | 网点中心总数 | 字符框内 | 收起键内 | 无文字面 | 字符框内差异像素 |
|---|---|---|---|---|---|
| 亮 | 51 | **0** | **0** | 51 | **0** |
| 暗 | 51 | **0** | **0** | 51 | **0** |

边界变体（120% 缩放 / 窄窗 720×560 / 减少动效，各亮暗两侧，四例）同口径复跑：
**中心数 51、字符框内 0、按钮内 0、无文字面 51、框内差异像素 0**，四例全同。

**knockout 的直接证据（品红探针）。** 只把 `::before` 的网点临时改成不透明 `#ff00ff`
（注入到页面，不改产品 CSS）再抓同一区域：五个字符框内 normal↔magenta **逐字节差异 0 px**，
而带内出现 722 个品红像素、**全部在字符框外**。说明文字区确实被实底完全盖住，网点只在无字面绘制。

**文字可读性是否被 knockout 拖累 —— 没有。**

| 侧 | 字形墨像素在文字区内被网点改写 | 标题对垫底对比 | 最近网点中心距字框 | 衬边 3px 的余量 |
|---|---|---|---|---|
| 亮 | 0 / 686（0.0%） | `#fffdf0` 对 `#141414` = **18.04:1** | 3.07 CSS px | +0.07 |
| 暗 | 0 / 565（0.0%） | `#1f1f28` 对 `#ffe957` = **13.27:1** | 3.05 CSS px | +0.05 |

标题 12× 特写在「有网点 / 无网点」两张图上 **MD5 相同**（两侧），即字形一个像素都没被改。
衬边代价是 51 个点里有 **10 个被切掉一角**（完整点均 33.6/35.0 物理 px，切过点均 15.5/17.4），
占 19.6%。这是 knockout 的正常形态（网点在字边被切），在 8× 图上看读作「字把点挖开」，
不读作碎渣；余量只有 0.05–0.07 px 说明衬边刚好压住点在字框外的第一圈，再窄就会露出点边。

**验证（本机）**

- `npm run build:dir` **exit 0**
- `npx vitest run tests/unit/juyaCssGuard.test.ts` **exit 0**（286 passed）
- `npx playwright test tests/e2e/reading-controls.spec.ts --workers=1 -g "波普"` **exit 0**（12 passed）
- `npx playwright test tests/e2e/reading-controls.spec.ts --workers=1` **exit 0**（33 passed）
- `npm run typecheck` **exit 0**

两条 e2e 断言同步改了语义（1032 / 1483 行）：从「票根头本体 `backgroundImage` 含
`radial-gradient`」改为「`::before` 含、本体为 `none`」，仍是「票根头有网点」。

**设计标准更正。** `DESIGN.md`「实物对照」段那句「实测该尺度下网点周期大于小号中文字身」
是用阅读页底纹的数据外推的，在小组件尺度不成立（实测 9 px vs 13.71 px）。本轮改为
「阅读页底纹的网点周期大于小号中文字身，但小组件票根头若铺点则周期小于字符框，故小组件把
网点限制在无文字面」。只改这一句，其余未动。

**边界。** 隐藏窗口的 DOM 焦点不等于 OS 前台焦点；本轮未显示或聚焦窗口。截图、差分与对比度
是证据，不写成断言。证据根 `out/pop-reading-widgets/ticket05/`（gitignored）。

#### 局部打磨（2026-12-07，unslop 四条）

外部评审判定「轻度，适合局部打磨」，四项都在 `juya.css` 的 `.issue-widget-pop` 段与
`IssueClock.tsx` 内，不新增元素层级、不动共享外观。

**① 暗侧品红面上的小字。**

- **缺陷。** 月份带的「月」「年」（11px）与当前期号（14px 常规字重）用白字。白对亮侧
  `#e0245e` 实算 **4.58:1**（刚好过线），对暗侧 `#ff2e74` 只有 **3.56:1**，两处都不适用
  大字 3:1 门槛。原注释还把这个 3.56 当作「与刊头白字/品红面板同一口径」放着。
- **做法。** 新增 `--jypop-w-on-magenta`，两侧各带一份：亮侧白（4.58）、暗侧近黑
  `#141414`（**5.17**）。七条相关规则（横带、月份、印码三件、翻月键、禁用态、反相格）
  从写死 `#ffffff` 改为取 token。
- **亮侧不动是有依据的。** 近黑对亮侧 `#e0245e` 只有 **4.02:1**，跟着改反而跌破 4.5。
- 今天仍靠角旗辨认，未改。

**② 秒数与时制并成一列辅助区。**

- **缺陷。** 秒数（16px）紧跟分钟、`PM`（12px）单独悬在右上，三者同一基线，超粗时分没有断点。
- **做法。** 时分右侧做一列小印码：`grid-template-rows: auto auto`、`justify-items: end`，
  上排时制 11px / 下排秒数 15px，都小于主读数 40px。
- **可访问性。** 整列 `aria-hidden`（DOM 顺序 = 视觉顺序 = 时制在上、秒数在下，若不静默
  读屏会按 DOM 读到「PM 07」），朗读串交给同级 `sr-only`，带真实冒号，故可访问文本仍是拆段
  之前的 `01 04 :05 PM`。与千禧网页式 `.issue-clock-lcd-side` 同法。
- 旧的无条件单行秒数段改为 `{seconds && !pop && …}`，非 pop 风格（folio / 通用阅读）
  的渲染与可访问文本逐字不变。

**③ 翻月键的独立键面。**

- **缺陷。** 键位与七列网格对齐，但静止时只有箭头浮在品红横带上，可用态与禁用态的区别
  全押在不透明度上。
- **做法。** 新增 `--jypop-w-key-face`，取「带色朝字色反方向挪一档」：亮侧 `#ad1745`、
  暗侧 `#ff85ab`。于是带上的墨色在键面上继续成立——白对亮侧键面 **7.03:1**、近黑对暗侧
  键面 **8.07:1**；键面与横带差 **1.53 / 1.56:1**，够看出是一块独立的键，又不抢过箭头。
- 按压/悬停反馈沿用既有那套（`translate` + 影），未改。

**④ 末行日期到齿孔的净空。**

- **缺陷。** 票 04 实测「最后一行日期底 → 收口带顶」= **29.07 CSS px**，读作日历与齿孔之间
  空了一大块，票根收口的感觉被稀释。
- **做法。** 日历区下内衬 `22px → 12px`，净空收到 **21px**（1600 视口）/ **19.6px**（720 窄窗）。
- **硬下限是焦点环 + 齿孔，不是随手取的数。** 日期键焦点环外扩 2 + 7 = 9px，齿孔向上切
  进面板 4px，共 13px。实测扣掉后余 **8 / 6.6px**。

**探针踩到的三个坑（记下来，避免下次重犯）**

1. 第一版探针把「所有 button 里最靠下的外缘」当焦点环，而 2026-08 末行只有不可聚焦的
   「31」span，量到的 48px 是假的。改为「全月最靠下的**可聚焦键**」。
2. 程序化 `.focus()` 默认不点亮 `:focus-visible`，读到 `outline-width: 0`，于是焦点净空
   等于内容净空。必须 `focus({ focusVisible: true })`（或真实键盘 Tab）。
3. 静态守卫第一版从 `popIdx` 起找回落分支，命中了更早的「时分拆段」三元，误报。
   改为从辅助区位置起找。

**红→绿（六次实跑，日志 `out/pop-reading-widgets/unslop/`）**

| 注入的缺陷形态 | 断言报出的原话 |
|---|---|
| 暗侧 `--jypop-w-on-magenta` 退回白 | `pop-dark 品红面字色对横带未达普通文字 4.5: expected 3.562347683784184` |
| 翻月键 `background-color` 退回 `transparent` | `翻月键应有键面底色: expected … to contain 'background-color: var(--jypop-w-key-face)'` |
| 辅助区去掉 `aria-hidden` | `辅助区整列必须 aria-hidden: expected … to contain 'aria-hidden="true"'` |
| 日历下内衬退回 `22px` | `下内衬应已收紧: expected 22 to be less than 22` |
| 日历下内衬收到 `0` | `净空 6 扣掉焦点环 9 与齿孔 4 后不得为负: expected -7 to be greater than 0` |

第 5 条尤其说明这个守卫不是形式主义：它算的是 **6 − 9 − 4 = −7**，正是「齿孔切进焦点环」
那类事故。

**改前/改后（`out/pop-reading-widgets/unslop/`，DPR 2）**

- `clearance-worst.json` —— 四个样本 × 亮暗：六周月份两种（末行可点 / 满行）、720 窄窗。
  净空 21 / 19.6，焦环到带顶 12，扣齿孔后 8。

**验证（本机）**

- `npm run typecheck` **exit 0**
- `npm run build:dir` **exit 0**
- `npx vitest run` **exit 0**（25 文件 **671 项**，原 667 + 新增 4 组守卫）
- `npx playwright test --workers=1` **exit 0**（**321 项**）

**边界。** 本轮四条都是隐藏窗口 + headless 渲染的实测，未显示或聚焦窗口；OS 前台焦点
行为未复核。对比度为 WCAG sRGB 实算值，非工具读数。`--jypop-w-key-face` 的两档取值是
按「与横带差 1.2–2.2:1」这条自定区间挑的，无印刷工艺来源，属风格惯例。


## newsprint90s（90 年代报刊式）

2026-10-21 ~ 22 完成（体检 → grilling → SPEC #25 → 票据 #26–#31 → 收口 #32）。集成分支 `feat/newsprint90s-round3`；本轮未 push。

**范围与提交**

- 只动 `juya.css` 的 `jynews` 段与 `templates/newsprint90s.tsx`；共享层零改动。`git diff --name-only main...HEAD` 共 10 个文件：4 文档（GLOSSARY / SPEC / AGENTS / 本文件）+ 2 源码 + 4 测试。
- #27 `fd48846`/`2ce71b8`（旧纸面 + AA + 守卫）→ merge `2ce71b8`；#26 `35c0ec8`/`e7302d0`（三栏刊头 / 自定义 IssueView）→ merge `14d1392`；#28 `2338520`（条目记号）→ merge `eda4c34`；#30 `4dcc588`（订阅页头版）→ merge `f65f41f`；#31 `964ef37`（三态 / 空态）→ merge `898a6df`；#29 `372f0c7`（框线导读）→ merge `a736fb8`；#32 收口 `9da83b4`（docs）+ 7 个 code-review 修复提交 → merge `7ca66c4`。

**关键决策（实测）**

- 纸色：亮 `#ece2c6` / 暗 `#1e1913`；muted 亮 `#5f5747` / 暗 `#a2997b`，一个 token 同时覆盖日期线、来源、导语。纹理为 3px 横纹 + 两道错位纤维 + 轻暗角，全部背景层，零 DOM / 动画 / filter。
- AA 口径：以「全部纹理层叠后的最不利行」实算。亮 muted/纸 5.09、/卡片 5.79、/导语 4.55；暗 5.65 / 5.66 / 4.98；滚动条 thumb 6.62 / 3.92（≥3）。
- 字体：刊头 KaiTi；标题 / 栏目条 SimHei；正文 SimSun 优先（Noto Serif SC 回退）。
- 刊头：左日期 / 中期号 / 右星期，真实 `pubDate`；版心 800（内容 752）；38px / 6px，≤899 堆叠 30px / 4px（与双栏 `min-width:900` 互斥，#32 收口）；上 1px、下 4px double。
- 条目：2em 缩进 + 6px 段距；黑底栏目条；方角黑底徽章；导语上下细线；相关链接上沿细线 + 小标 + 墨色下划线；直角图版。
- 订阅页：card/grid 去卡片化 + 160×4:3 图版 + 18px SimHei 标题；compact 72×40 直角缩略图 + 14px；magazine 首条 3:2 + 26px；空态上下 1px 公告框（`strong` 15px + `span` 12px muted）；来源无框小字、未读点 4px 方形；hover 用中性 `--jy-feed-hover` 纸面微层（亮 0.045 墨 / 暗 0.045 暖白），不上浮。
- 链接：概览与相关链接常驻下划线；概览 / 相关链接 / 条目标题 hover 转 accent。条目标题链接刻意不加常驻下划线（标题静默、hover 才下划线，报刊惯例），见代码注释。
- 字体：新增 `--jy-font-masthead` 与既有 `--jy-font-heading` / `--jy-font-body` 全部走 token，不再在规则里写死字面栈。
- 导读：真实 DOM「导读」小标 + 上下框线，单列；共享 OverviewItems 原样复用。

**验证（2026-10-22）**

- `npm run verify` exit 0：tsc 0 / vitest 21 文件 481 / Playwright 119 / nocturne 审计与 5 张归档逐字节一致。
- 守卫新增 newsprint 组（token 字体栈、方角、缩进、AA、纹理只在背景层、纸色集合、订阅页尺寸）；reader/feed E2E 新增结构、计算样式、三视口与三态。
- 双轴 code review 发现 4 条硬项 + 3 条规格缺口；收口修复：字体栈全部改 token、刊头断点收成 ≤899、概览/相关链接常驻下划线 + 三处 hover accent、空态拆成 `strong`+`span`、hover 改中性纸面层、缩进断言改比例、删除读 tsx 的正则守卫。修复后 verify 仍 exit 0。
- 改前/改后完整矩阵：`screenshots/newsprint-audit/before-full|after-full`（亮/暗 × 阅读/订阅 × 1280/900/560，gitignored；非归档基线）。

**已知取舍 / 未验证**

- 宽窗双栏 + 短文本 + 多图仍有栏底参差（1280 最坏 190.6px，24.7%）；整组避断、图文 grid、有图单栏三种替代实测更差，保留并记录。
- 条目标题链接不加常驻下划线（概览/相关链接有），是「标题静默、hover 才下划线」的报刊惯例，属故意例外。
- 自定义 IssueView 复刻了工厂的 section/entry 映射；订阅页 grid/compact/featured 的去卡片、来源、未读点、hover 声明有重复；静态守卫仍读取 CSS 文本——均为本轮「共享层零改动」下的有意取舍，不在此轮重构。
- `base.tsx` 的 `mastheadExtra` 已无调用（共享层遗留），不在本轮范围。
- `GLOSSARY.md` 全量术语表是用户单独指令，不属于 #25–#32 票据范围。
- 本地夹具图片为坏链，双栏下会留下 26px 空图的两条边框；线上橘鸦图源正常时不可达。
- 真机窗口目视验收：用户 2026-10-22 确认效果满意；未建新归档基线（SPEC Q8=A）。

## synthwave（蒸汽梦核式）

**2026-12-11 阅读小组件最终收口。** 用户已对亮暗侧当前版本完成实机视觉验收。单开态下的折射层与远近两层光晕随面板收窄并保持右缘对齐，修正已随 `53b3560` 快进合入本地 `main`。首次 `npm run verify` 在默认 14 个 E2E worker 下以 4 项失败结束，其中两项页面加载超时，两项几何或透明度采样断言未通过。两个相关暗侧用例单 worker 复测为 2/2 通过，完整 `npx playwright test --workers=2` 为 368/368 通过。类型检查、719 项单测、renderer 构建及 `npm run verify:nocturne` 均通过。历史规格与票据已移入[归档目录](archive/synthwave-reading-widgets-2026-12-11/README.md)，最终视觉以用户验收的当前界面为准。本次仅合入本地 `main`，未推送、开 PR、打标签或发行。

**2026-12-10 亮侧阅读小组件封版。** 用户在 Electron 前台复看后确认。验收基线为 `codex/synthwave-reading-widgets` 的 `510c850`。日历采用 A+B 原型的连体磨砂翻月栏与独立磨砂日期键。可选日期按住时下沉 1px，当天同时是当前期号时以深莓色渐变和右上浅粉折角区分两个状态。该基线的构建、类型检查、719 项单测、368 项端到端测试与 Nocturne 归档校验均通过。

需求文档：[SPEC #34](https://github.com/CaiYan12/opia-rss-reader/issues/34)（本地副本已清理）。本轮风格实现、网格改造、边界回归与本机 A/B 已完成，实施验收基线 `77f245d`。2026-10-22 按用户要求封稿，以 PR 合并 main、同步远端并关闭本轮分支；集成记录以 GitHub PR 为准。未建 synthwave 截图归档基线（已决定不扩大维护范围），不进行发行包验收或新版本发行。

**范围与提交**

- 2026-10-22 一轮做完：SPEC #34 → 票据 #35–#41 → 双轴 code review 收口（`(#34 review)` 提交）。集成分支 `feat/synthwave` @ `43afb54`，review 分支 `fix/synthwave-review`，本轮未 push。
- #35 `baae5d3` 风格 id `dreamcore → synthwave`（`migrateLegacyJuyaStyleId` 读映射 / 写落新值，界面名不变）；#36 `f67d37a` 场景成立（夜空渐变 + 扫描线 + 10 道条纹落日 + 抬回视口的透视网格）；#37 `9bad7b7` 刊头字体栈 + 1px 描边 + 两条可访问性回退；#38 `5d1db94` 相关链接箭头改 lucide 图标 + 订阅页元信息图标；#39 `6cac403` 暗侧 0.62 卡面 / 18px 毛玻璃 / 概览底板 / 配图霓虹描边；#40 `6f43ef2` 订阅页场景插槽；#41 `5799e75` + `721a5bb` 亮侧洋红橙日间版（token / 日间天空 / 暂停清单 / 浅色地面）。
- 只动 synthwave 作用域与模板；共享层仅三处可选增补（`Scene` 场景插槽、链接箭头图标开关、元信息图标开关），不传时其余七个风格 DOM 与观感不变。

**关键决策（实算）**

- 暗侧 token（#34 review 起与 SPEC 逐项对齐）：标题 `#ffe6ff`、正文 `#f0dcff`、次要 `#c9b7e0`、链接 `#ff8ad0`、accent `#ff2d95`、accent 上文字 `#1a0010`；边框 `rgba(255,45,149,.32)`、导语底 `rgba(255,45,149,.12)`，两者都与 accent 同色相（#35 改名后残留的梦核紫 `#8f63ff / #c3a9ff / rgba(158,132,255,·) / rgba(124,92,255,·)` 已全部迁走）。
- 最不利合成底仍是「0.62 卡面压落日峰 `#ff9a3c`」= `#6d3f2e`：标题 7.50 / 正文 6.83 / 次要 4.72（过 AA 4.5）、accent 上文字对 accent 5.76。
- 落日三色 `#ffe14d → #ff9a3c → #ff2d95` 落在共享径向渐变的 0% / 34% / 62% 三站。中段是 #34 review 补的：SPEC 写三色，实现此前只有首尾两站，橙带整段缺失。
- 悬停：取消基础层的 −2px 上浮，只加深外发光（`0.12 → 0.28`）**并提亮边框**（`--jy-border-hover`，暗侧 alpha `.32 → .55`、亮侧 `.30 → .55`）。此前只改了 box-shadow，漏掉 SPEC「边框亮度」的一半。
- 刊头 1px 描边分变体（#34 review）：暗侧 `rgba(255,230,255,.45)`（＝暗侧 `--jy-heading` `#ffe6ff` 同 RGB），亮侧 `rgba(74,7,54,.28)`（＝亮侧 `--jy-heading` `#4a0736` 同 RGB）。原来单写的近白紫是给暗侧调的，压在白卡上几乎看不见。描边是装饰性轮廓（字身由不透明渐变填充），不套对比度门槛。
- 滚动条 thumb 与 accent 同步：暗侧 `#ff2d95`（对 `#0b0918` 5.68）、亮侧 `#e0006e`（对 `#ffe6cc` 3.97 / 对 `#ffd6e8` 3.65），均 ≥ 非文本件 3。

**与 SPEC 字面不同的三处（实施期确定，已回填 SPEC「Further Notes」）**

1. **亮侧地面 `#ffcadb`**：共享透视网格平面自带的 `#170a2a` 是给暗侧地面的。亮侧沿用会出现「亮粉天空 → 近黑地面」的硬断层，而且卡片压在网格区时 0.62 白卡合成出 `#a7a2ae` 中灰底，次要文字只有 2.78:1、链接 2.81:1（AA 不过）。亮侧只覆盖 `background-color`，几何（height / bottom / transform / perspective）仍归共享规则与 #40 的订阅页补偿。改浅后合成底 `#ffebf1`：正文 14.40 / 次要 6.07 / 链接 6.15。
2. **亮侧扫描线 alpha `0.06`**（SPEC「场景」段的 0.10 是暗侧基线）：白天不需要那么强的 CRT 压暗，0.10 会把字压灰。暗侧维持 0.10。
3. **焦点色未随调色板迁移改动**：暗侧 `#b89aff`、亮侧 `#7c4dff`。SPEC 未规定焦点色，改它属于设计决策（焦点环是功能件，不是装饰色），用户已裁决本轮保留，不再列为待裁决项。CSS 变体块内有明确注释锁这一点，守卫也断言这两个值。

**验证（2026-10-22）**

- `npm run typecheck` → exit 0。
- `npx vitest run` → 21 文件 508 过 / 11 skip（519）。
- `npm run build:dir && npx playwright test --workers=1` → 128 passed。
- `npm run verify` → exit 0（含 nocturne 对比度审计 + 5 张归档逐字节一致 + reduced-motion 证据全 PASS）。
- 首轮 `npm run verify` 曾撞到 `storeService.test.ts > prune > cutoff 为严格小于比较` 一次红灯（墙钟毫秒前移导致 `now` 落在 cutoff 之前），单跑该文件 36 过、重跑整链绿：属既有时间边界抖动，与本次 CSS/测试改动无关，测试文件也不在本次白名单内，未修。
- 守卫：新增「synthwave 暗侧调色板守卫」8 条（token 对齐 SPEC、焦点色未动、梦核紫字面值清零、三处外发光品红 + 悬停加深、悬停边框提亮分变体、落日三色三站、thumb 与 accent 同步 + 5.68、on-accent/标题/正文/次要实算）；字体组 ③ 改为「基础规则不再写单色描边」并新增 ⑦「描边分亮暗且各与 --jy-heading 同源」。E2E：阅读页新增暗侧 token / 落日三色 / 暗侧描边（亮侧描边并入 #41 用例），订阅页新增悬停边框提亮 + 发光加深 + 不上浮（亮暗两套值）。

**已知取舍 / 未验证**

- 链接 `#ff8ad0` 在最不利合成底 `#6d3f2e` 上只有 4.08（< 4.5）—— 这是 SPEC 指定值，且相关链接区块落在落日峰之下的卡面区（其余底 ≥ 6.70），故未改 token，也未给链接加最不利底的门槛。用户已裁决本轮保留，不列为待修项；不据此宣称任意底下均满足 AA。
- 焦点色仍是梦核紫，与品红调色板同屏时色相不统一（用户已裁决本轮保留）；另注：注册表 `juyaStyles.ts` 里 `synthwave-dark` 的 `focusColor` 是 `#b388ff`，与 CSS `--jy-focus #b89aff` 有既有漂移，两处都不在本轮范围。
- 2026-10-22 GPU 核查：已修复当前开发运行时三个 DLL 的 Low 完整性标签造成的软件合成回退，实际项目入口恢复 RTX 4070 / D3D11。当时仅有网格合成层临时原型，正式 CSS 尚未改；随后 #44 / #45 / #47 分别完成实现、边界回归与真实构建 A/B。该早期状态不再是当前待办；物理显示 FPS 与发行包验收仍不在本轮范围。环境复现矩阵、回调指标与证据边界见 [GPU 核查记录](GPU-AUDIT-2026-10-22.md)。
- 2026-10-22 网格合成层（#44，`2fa0c15`）：周期纹理迁到 `.juya-scene-grid.juya-scene-grid-persp::after`，关键帧只动 `transform`，`will-change` 随之下移；父层补 `background-image: none`，否则 y2k 地平网格的 1px/44px 纹理漏进透视平面叠成双网格；地平线 `::before` 提到 `z-index: 1` 压住纹理层。方向与相位用行亮度剖面实测校准（改动前后逐峰一致，无反向），三帧像素比较 `>8` 差异像素为 0。rAF 复测属 #45。
- 2026-10-22 边界回归与同批次对照（#45）：E2E 新增四组合（阅读页 / 订阅页 × 亮 / 暗）四条不变量 —— 网格底边在滚动口可视区内、纹理层两次采样 `translateY` 必须变化、纹理层上下缺口 ≤0（不露底）、左右 0 内缩且平面居中（不错位）；另覆盖 `uiZoom` 1.2（亮 / 暗，两个相位都验）、480/520 窄窗、`prefers-reduced-motion` 下 `::after` 为 `none` 且静止、`[data-app-hidden]` 下 `paused → running`、多标签 keep-alive 切回仍在动且每个根只有一个网格平面。性能用 `perf:probe --mode light` 同批次 3+3 跑两轮（默认 / `--pause-grid` 注入关断），中位关 / 开比值 1.86 与 1.04（同向、幅度不同），第二批两组均随时间变快，说明组间差异小于批内漂移（72.0–141.5Hz），故不据此主张收益、也没观察到负面证据。样本是合成文章、单机、不可跨批次比较；环境与 12 段原始数字见 [GPU 核查记录](GPU-AUDIT-2026-10-22.md)「合成层改造后的同批次对照」。
- 2026-10-22 旧 / 新真实构建 A/B（#47）：探针新增应用目录选择与父元素 / ::after 载体识别，两版分别构建、共用同一 Electron。正式 light 与 trace 各按旧→新→新→旧重复两轮；34 张合成图全部就绪后才采样。light 中位 21.8→80.3Hz，四对新减旧均为正，差值中位 +58.2Hz，大于组内最大跨度 18.6Hz；trace 呈现计数率中位 21.0→135.7Hz，DroppedFrame 单段计数中位 722→148。支持本机该合成阅读样本上有收益，不能推广为显示 FPS 或跨机器保证；与 GPU 初始化修复的收益分开。逐段数据、构建指纹、预热修正和边界见 [GPU 核查记录](GPU-AUDIT-2026-10-22.md)「旧 / 新真实构建 A/B」。这是 #45 措辞初版写错的地方：1.86 / 1.04 是同向的关 / 开比值，并非方向相反。
- 2026-10-22 文档与票据收口：统一两份 SPEC、GPU 核查记录、README 与本节的最终状态；撤销初版绝对 100Hz 目标与预设模糊降级顺序，将用户已接受的焦点色、链接 4.08:1 和悬停边框取舍明确为保留。最新代码验证仍引用 `77f245d` 的 572 单测 / 139 E2E / 对比度 70+14 / 5 张归档一致、exit 0，本次仅改文档；全量结果引用此前实测，另跑相关样式守卫 221 项通过，不冒称重跑全量。远端 #34 / #43 / #47 按用户授权回填完成证据并收口，关闭不代表代码已 push 或发行。
- 远端收口已回读确认（2026-10-22 21:11，UTC+8）：[#47](https://github.com/CaiYan12/opia-rss-reader/issues/47)、[#43](https://github.com/CaiYan12/opia-rss-reader/issues/43)、[#34](https://github.com/CaiYan12/opia-rss-reader/issues/34) 均为 CLOSED，完成证据与正文已同步，`ready-for-agent` 标签已移除。两张父票关闭前均已核对其原生子票全部关闭。
- 2026-10-22 封稿交付：用户授权提交、PR 合并 main、同步远端并关闭 synthwave 分支。本轮已接受的视觉取舍与测量边界保持不变，后续需求另行立项。移除临时工作区前，将其 out 证据完整复制至本检出的 `out/synthwave-seal-2026-10-22/`，其中 1026 个 out 文件逐文件 SHA256 校验一致；性能批次与验证日志的引用已改到该归档，原始 profile 仍只存本机、不提交。

### Editorial 集成验收（#50–#55，2026-10-23）

- #50–#54 的实施与分票报告见同目录 `out/editorial-implementation-2026-10-22/50-report.md` 至 `54-report.md`。#55 验收报告为 `out/editorial-implementation-2026-10-22/55-report.md`。本地 #50–#55 实施与验收已全部合入 `codex/editorial`，冻结候选为 `300cc02d9aa8e0f995f40004fcd315872b6e8ed3`；独立双轴评审已完成且无阻断，结果见 #55 报告附录。父票在该验收阶段保持 OPEN；用户随后确认封版，见下节。此前的验收不代表当时已封稿或发布。
- 改造前旧 renderer 源树 `113337cce6b0b0f4bb0644be0ea1f401e671145c` 与当前 renderer `0e111892b638b39d5558d1ee0fba81d57c8b4afd` 共享同一确定性样本进行 112 组测量（亮暗 × 阅读/订阅 × 7 宽度 × 2 缩放 × 前后）。这是初版写错的地方：当前 renderer 的 `src` 树哈希曾多写一个 `0`；已按 `git rev-parse 300cc02d9aa8e0f995f40004fcd315872b6e8ed3:src` 核对修正。当前 renderer 最大横向溢出 0px、图片比例最大误差 0.0000611；1280/100% 首条与后续正文宽均 567.265625px。641/120% 概览实测仍为两列（阈值为 640px），开篇图文堆叠、长 URL 5 行且滚动区无溢出。实际字形由 CDP 读得标题 Noto Serif SC、正文 Noto Sans SC。
- before/after 主矩阵截图、正文滚动位置、边界图与 hover/focus/reduced-motion 图保存在本机忽略目录；交互分类后当前 renderer 12 个状态无验收失败。旧 renderer feed hover 上移 2px 是改造前观察，不归为新增缺陷。原始几何采集的 20 项 `opening-layout` 误报源于把图片方向标签当成 CSS 列布局；按矩形复算后几何与比例 findings 均为空。
- 本机真实 Electron 使用已保存的 2026-10-22 RSS 文件经 loopback HTTP 驱动真实 provider/main/preload/IPC，并将 userData/sessionData/crashDumps 指向独立 profile；默认用户 profile 的前后只读 stat 无变化。前台限制生效前的第一次可见尝试保存 8 张真实 RSS 截图，但在报告清理时以 harness helper 未定义退出；焦点图当时处在过渡态。随后 hidden native runtime 保持窗口不可见，按实际系统缩放记录默认 bounds 1102×722 / viewport 1099×721、最小 bounds 723×482 / viewport 720×481（DPR 1.75），不硬凑 1100×720 或 720×480 精确外框。独立 hidden follow-up 稳定采样到 `:focus-visible` 环 `rgb(138, 47, 43)`，并由 bootstrap 捕获真实 `[main] initial refresh, added=10`。该 DOM 测量不证明 OS 前台焦点。
- 当前候选只运行一次 `npm run verify`：23 个 Vitest 文件／574 项、Playwright E2E 158 项、nocturne contrast text 70/70 与 UI 14/14 均通过；先执行 nocturne 归档写入再验证，五张归档 PNG 的字节数和 SHA256 均未变化。此记录不宣称所有风格逐字节一致，也不包含性能、发行包或 OS 前台焦点验收。
- wabi 最小负对照仅走现有确定性 helper 的 headless 订阅／阅读截图；两页均为 `wabi-light`，背景 token `#efede6`，实际标题字体 Noto Serif SC、正文 Noto Sans SC，横向溢出为 0。截图与 bundle 指纹保存在 `55/wabi-negative-control.json`；这不是 wabi 全面重新验收，wabi 独立全面体检尚未启动。

### Editorial 用户确认封版（2026-10-23）

- 用户明确表示当前风格已较为满意、可以封版。已接受的亮暗阅读／订阅版式作为本轮定稿；后续需求另行立项。
- 最后微调只在既有下沉首字规则新增 `font-weight: 700`，保留栏目首条导语范围，周围文字仍为 400。六个 headless 样本覆盖亮暗 × 中文／英文／引号开头，无横向溢出；没有启动可见应用或前台宏。
- 加粗后已重新实跑 `npm run verify` exit 0：23 个单测文件／574 项、158 项 E2E；既有 nocturne 归档先写入再验证，五张全部逐字节一致。原始日志、样本与截图在本机 `out/editorial-dropcap-bold-2026-10-23/`；封版文档更新不重复运行相同验证。
- 本地封版提交包含该字重与记录，不执行 push、PR、合并 main、tag 或发行；不删除历史分支和证据。

## wabi（侘寂日杂式）

需求：[SPEC #63](https://github.com/CaiYan12/opia-rss-reader/issues/63)（38 条用户故事）；实施票据 #64（阅读页工艺封面与完整视觉形象）、#65（订阅页）、#66（统一验收），均 CLOSED。候选指纹、52 状态矩阵、字体／对比度／隐藏 native 记录与逐条故事映射见[验收报告](WABI-ART-ACCEPTANCE-2026-10-24.md)；本机证据根 `out/wabi-art-implementation-2026-10-24/`（gitignored）。

**范围**：产品修改集中在 wabi 专用 CSS（`juya.css` wabi 段）与 wabi 模板（`wabi.tsx`、`wabi-feed-craft.tsx`、`wabi-reading-craft.tsx`）；共享解析器、通用主题、依赖、IPC 契约与 Mini 未动。订阅页新增订阅页头版（源名称大字 + host + 拓印装饰，头版本身无日期，日期留在卡片）。

**验证（2026-10-24）**：最终 `npm run verify` exit 0——574 Vitest / 190 E2E / Nocturne 对比度 70 文字 + 14 UI / 5 张归档逐字节一致；52 状态几何合成口径全部通过（28 reader 终版重跑 + 24 feed 稳定样本复用）。边界：滚动条 thumb 2 项像素未直接证明（实际滚动槽计算对比亮 3.825、暗 4.749，达标）；隐藏窗口运行不证明 OS 前台焦点。

**封版（2026-10-24）**：用户确认「当前wabi可判定封版」，视觉认可成立；已接受的亮暗阅读／订阅版式作为本轮定稿，后续需求另行立项。（本节先记于 pilot 分支 `1228a9d`，2026-10-25 收尾时随本轮 PR 一并合入 main。）

## 订阅页头版推广（八风格，2026-10-24，SPEC #67）

wabi 引入的订阅页头版（GLOSSARY 已收录该术语，与阅读页「刊头」区分）推广到其余七风格；editorial 以打样（`627c846`）为基线，批量票覆盖 folio/y2k/pop/newsprint90s/synthwave/nocturne。完整 30 条故事映射、逐风格对比度与边界见[验收报告](FEED-MASTHEAD-ACCEPTANCE-2026-10-24.md)；本机证据根 `out/feed-masthead-implementation-2026-10-24/`（ledger、evidence 代表帧、verify 日志）。

**共享预置（#68，SDD 主代理编排 + 子代理实施，2 并发流水）**：host 派生收敛到共享原子层（wabi/editorial 头版组件改引用，本地副本删除，渲染零变化）；订阅页模板工厂新增 `feedScene` 回调透传（newsprint90s 接线前提）；playwright 端口可经 `PLAYWRIGHT_PORT` 覆盖（并行 worktree 隔离，默认 4173 不变）。

**逐风格一档**（形态与对比度详见验收报告）：

- folio（#69 `42c2fda`）：居中信笺刊头，文武线上缘 + 朱菱花押 + 书目信息行；纯 token 零变体覆盖；feed.spec 场景锁形断言更新为「folio 挂头版且其余风格不受影响」。
- y2k（#70 `8b98cc8`）：像素浮雕 plaque + 铬字渐变（`drop-shadow` 非 text-shadow，`@supports` 实色回退），暗侧霓虹描边；订阅页无新增场景层。
- pop（#71 `183aaa5`）：蓝沟槽底板 + 品红标题面板 + 奶油 host 面板 + Ben-Day 反转色带；深紫阴影等既有取舍未动。
- newsprint90s（#72 `4d53421`）：报头与三栏刊头同源（楷体 `--jy-font-masthead`、上 1px 下 4px double），经工厂回调接线，空态同位挂头版；AA 按「纹理全叠最不利行」实算。
- synthwave（#73 `b0d8b56`）：nameplate 与落日/透视网格**共存**（grilling 裁决）；fragment 中 Scene 在 nameplate 之前（反序会位移 sticky 场景流位、破坏 #40/#45 锁定）；小字走 `--jy-text`（muted 对最不利合成底不过小字门槛）。
- nocturne（#74 `5c9f7b5`）：亮侧冻结解除**仅限头版**（diff 三处均在头版块，4 张阅读页归档逐字节一致佐证零漂移）；无装饰层故分层硬约束由结构满足；暗侧订阅页归档按设计重生成（写入模式，`--verify` exit 0）。

**验证**：每票定向 E2E 全绿（46–48 过/次，含亮暗×宽窄 120% 几何、空态、长源名换行、版心对齐、装饰 aria 语义）；每票合并后集成态抽检（typecheck + build + 头版/feed 定向套件）全绿。最终全量门与双轴评审见验收报告。

### 八风格头版 V2 丰富化 + 概览两列统一（2026-10-25 用户认可，SPEC #67 收口）

- 用户对 V1 头版反馈「过于简陋干练、不足以体现风格」（点名 y2k 缺窗口标题/关闭钮，参考其阅读页头图）；经两轮 grilling 定 V2 清单（分层施力：y2k/nocturne/editorial/newsprint90s 大补、folio/synthwave 适度、pop 两小件、wabi 不动；参照系=各风格阅读页刊头词汇；信息结构与动效静帧纪律不变）。工票 #76–#83（SDD 串行流水线，并发上限实测 1）。
- 逐风格签名件：y2k 系统窗口标题栏（真实源名 `.EXE — 运行中` + `_ □ ×` 三钮，`214b065`）；nocturne 极光带静帧（RM 钉定 0.81/0.76、z-index -1、零新增色相，`dc00fdf`）；editorial L 形裁切角标 + host 题注化（`0ece7fc`）；newsprint90s 三栏报头（中栏 `fit-content(66%)` 原型实证裁定，`293482e`）；folio 印章水印 + 朱丝栏（`38997e6`）；synthwave 卡内扫描线 + 霓虹辉光细线（`5a6762f`）；pop 印刷硬影 + 爆炸星（`b3ab889`）；wabi 零改动（本批评审基准）。全部零 animation/transition、共享层零改动。
- 双轴评审 Spec/Standards 双 PASS 零 P0/P1；最终门 verify exit 0（612 单测 / 263 E2E / 归档一致——RM 档新增有界像素等价回退容光栅噪声，实测 9px/Δ9）。验收报告：[FEED-MASTHEAD-V2-ACCEPTANCE-2026-10-24.md](FEED-MASTHEAD-V2-ACCEPTANCE-2026-10-24.md)；证据根 `out/feed-masthead-v2-implementation-2026-10-24/`。
- 追加固：用户真机观察「wabi/folio 概览一行两个、其他一行一个」→ 基类 `.juya-overview` 统一 grid 两列 + ≤640 单列回落（`773d06b`，verify exit 0）；nocturne 封版例外唯一授权改动 = 暗侧发丝线挂行界条目 `nth-child(2n+3)`（单列回落恢复原语义，线值零变化）；newsprint「保持单列」守卫翻转为两列不变量。
- 用户于 2026-10-25 真机复看后明确「全认可」（覆盖 V1 推广、V2 丰富化与概览两列统一），SPEC #67 关闭。本地收口不含 push / PR / 合并 main / tag / 发行；后续需求另行立项。
- 补记（2026-10-25）：上句「本地收口不含 push / PR / 合并 main」为收口时点状态；随后经用户指令 push 并开 PR，#84 已合并入 main（`2ddc670`，main `7d25a7f` 与 `origin/main` 同步）。未 tag、未发行仍成立，后续需求另行立项不变。
