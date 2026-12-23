# Wabi 阅读纸签素材

本地票 07 使用最终 C。原型 Wabi.html 的 SHA-256 为 `6c0ead951e8aa5fc59e9d77ce2a0bad55c58236897667086ac1384913adbf08b`。从其内嵌数据逐字节提取以下三幅无字 PNG 与字体。亮暗各自按双开、时钟、日历和对应胶囊的实际外框裁切。文件位于 `src/renderer/juya/slip/`，许可随包放在 `resources/licenses/`。

| 文件 | 像素或字重 | 字节 | 用途 | SHA-256 |
| --- | --- | ---: | --- | --- |
| kozo.png | 588×492 | 225081 | 亮侧和纸 | `a292096ff4ffce986b7672a05ec964b5112e8adcafc944f64b566d1877cd5284` |
| sumi.png | 588×492 | 224897 | 暗侧炭纸 | `79b524b026056e4d618e43f615f569f53af4556a31de437746da122134ef4cd2` |
| porous.png | 384×216 | 24198 | 残拓亮度蒙版 | `8171a3aadfc272ab589ee1a2a7ac325a9a35d2f51cd0d6b4103f37ea3b446eef` |
| SourceSerif4-latin.woff2 | 200–900 | 122360 | 辅助数字、拉丁文字 | `f2ea9c12d2fe9bd3a9589b02ad2c0909da88f30938c91adc838c4f4098f9f9e0` |
| source-serif-4-OFL.txt | 文本 | 4399 | 字体许可 | `0fd8b796c1c6220a559a5682cfd00d1c8488b428369f7cb70deb671888cef85f` |

纸张与印迹来自项目原创 C 原型，仅按本项目授权使用。原型 paper.mjs 使用种子 8301、8302、1937 分别绘制三张 3× 灰度版，纸纹按 196×164 CSS 像素平铺，残拓按 128×72 或胶囊 60×36 取样。此次没有新生成图像，无生成提示词或生成日期。缺图时保留纯纸底、纸背、纤维和独立的内容层，缺少亮度蒙版会隐去装饰残拓。

原型 art.jsx 的内联矢量由 WabiPaper.tsx 绘制。纸耳画框 23×137、胶囊 23×32，矿物光 234×360、胶囊 88×32，残拓 152×24。种子固定，纸耳独立于纸面裁切。既有 IssueClock 的数字、WabiMonth 的月份版画与 IssueCalendar 的陶印、陶点和苔叶仍由对应组件绘制。矢量版本以原型整体指纹和各提交的 Git blob 为准。

字体沿用原型 preview.mjs 所记的 Fontsource `@fontsource-variable/source-serif-4@5.2.8` 中 `files/source-serif-4-latin-opsz-normal.woff2`。版权归 Source Serif 4 Project Authors，遵循 SIL OFL 1.1。中文优先使用系统宋体，系统字体不随包分发。Source Serif 4 仅在纸签内引用，缺失时由本机衬线字体接替。
