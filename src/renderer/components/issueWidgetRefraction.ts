/** 蒸汽梦核式（票 02）玻璃边缘位移场 —— 四层架构里的 optics 层。
 *
 *  **架构（实测依据见 .scratch/synthwave-reading-widgets/evidence/02c/）**
 *
 *  ```
 *  3 content  标签、读数、图标、焦点环 —— 不进任何 filter / backdrop-filter
 *  2 shine    Fresnel 边高光与扫描线（.issue-widget-glass-surface）
 *  1 tint     染色层 —— 独立兄弟层，不用 mix-blend-mode
 *  0 optics   blur + saturate + `url(#…)` 位移 —— 单独一层，唯一承担 backdrop-filter
 *  - scene    后方真实阅读背景
 *  ```
 *
 *  optics 必须是**面板的兄弟**而不是子节点：`.issue-widget-panel` 自带 `isolation: isolate`，
 *  是独立的后景根，它的后代采样不到阅读背景（02c `step1c` 实测三种写法全为 0.00 CSS px，
 *  同一贴图放在兄弟位置读到满值）。
 *
 *  **位移贴图编码。** R = 水平位移量、G = 垂直位移量，`128 = 静止`，> 128 向右/下推。
 *  面心（环带之外）恒为 128，因此读数、日期与图标所在的中央区域完全不动。
 *
 *  **别用周期底纹做校准。** 11 CSS px 的正弦底纹在 |位移| > 5.5 px 时会发生相位混叠，
 *  读数会在 +1.21 / −2.07 之间乱跳（02c `step1i` 就踩了这个坑）。校准见 `step2a`：用单条
 *  细线读到实际位移 ≈ **0.333 × scale**（`feDisplacementMap` 的标称值是 `scale/2`，
 *  实测只有它的 1/3，故 `scale` 要按 1/0.333 放大）。
 */

/** `feDisplacementMap` 的 scale（CSS px）。实际位移 ≈ 0.167 × scale（= 0.333 × scale/2）。 */
export const REFRACTION_SCALE = 12

/** 环带宽度（CSS px）：只在距内缘这么近处产生偏移，面心保持稳定。
 *
 *  **2026-12-09 收窄 22 → 8（用户验收反馈）。** 22px 环带在面板 308px 高时占去上下
 *  各 22px + 32px 渐变过渡，染色层在那一带必须半透明（否则位移被压死），结果面板
 *  上下各约 54px 退化读作「背景采样」而不是玻璃——用户看到的是「只占中部小块、
 *  周围有大块没渲染」。收窄到 8px 后不透明区从 65% 提到约 87%，玻璃质感覆盖面积
 *  明显变大；折射仍保留在最外 8px（02c 实测 0–22px 全段都有位移，8px 段依然是
 *  满强度平台段的一部分）。 */
export const REFRACTION_BAND = 8

/** 环带外侧保持满强度的比例。0.5 = 最外 11 CSS px 满强度，再平滑收到 0。
 *
 *  为什么要平台而不是从边缘线性衰减：线性衰减让位移峰值只出现在最外 1–2 px，
 *  恰好落在 1px 边框与圆角最陡处，测出来「看着有、整体没有」。 */
export const REFRACTION_PLATEAU = 0.5

/** 每个挂载实例必须有唯一且与 CSS `url(#…)` 匹配的滤镜 id。
 *  `useId()` 产出 `:r0:` 这类含冒号的串，冒号在 `url(#…)` 里需要转义，故先剔除。 */
export function refractionFilterId(uniqueSuffix: string): string {
  return `jysw-w-edge-refract-${uniqueSuffix.replace(/[^a-zA-Z0-9_-]/g, '')}`
}

/** 通道编码：把 [-1, 1] 的偏移量写进 0..255（128 = 中性）。 */
const encode = (v: number): number => Math.round(128 + Math.max(-1, Math.min(1, v)) * 127)

/** 圆角矩形内到边的有符号距离（正数在内侧），角部按圆弧补正。 */
function edgeDistance(px: number, py: number, w: number, h: number, radius: number): number {
  const dl = px, dr = w - px, dt = py, db = h - py
  let edge = Math.min(dl, dr, dt, db)
  const arc = (ex: number, ey: number): number => radius - Math.hypot(px - ex, py - ey)
  if (px < radius && py < radius) edge = Math.min(edge, arc(radius, radius))
  if (px > w - radius && py < radius) edge = Math.min(edge, arc(w - radius, radius))
  if (px < radius && py > h - radius) edge = Math.min(edge, arc(radius, h - radius))
  if (px > w - radius && py > h - radius) edge = Math.min(edge, arc(w - radius, h - radius))
  return edge
}

/** 环带权重：平台段满强度，之后 smoothstep 收到 0（不会在面心留下线性尾巴）。 */
function bandWeight(edge: number, band: number, plateau: number): number {
  const t = Math.max(0, Math.min(1, 1 - edge / band)) // 0 = 环带内缘, 1 = 最外缘
  if (plateau <= 0) return t * t
  const u = 1 - t // 0 = 最外缘, 1 = 环带内缘
  if (u <= plateau) return 1
  const k = (u - plateau) / (1 - plateau)
  return 1 - k * k * (3 - 2 * k)
}

/**
 * 生成位移贴图 data URL。尺寸取面板的布局像素（`offsetWidth` / `offsetHeight`）——
 * 滤镜坐标空间就是元素的局部坐标，固定尺寸贴图会让环带在宽窄形态间各向异性变形。
 *
 * 返回空串表示环境不支持 canvas / 尺寸不可用（调用方此时不挂 optics 层，退化为纯染色玻璃）。
 */
export function buildSynthwaveRefractionMap(
  width: number,
  height: number,
  radius = 16,
  band = REFRACTION_BAND,
  plateau = REFRACTION_PLATEAU
): string {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  if (w < 12 || h < 12) return ''
  if (typeof document === 'undefined') return ''
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const image = ctx.createImageData(w, h)
  const data = image.data
  const half = Math.min(w, h) / 2
  const r = Math.max(0, Math.min(radius, half))
  const cleanBand = Math.max(1, Math.min(band, half))

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5
      const py = y + 0.5
      const edge = edgeDistance(px, py, w, h, r)
      const weight = bandWeight(Math.max(0, edge), cleanBand, plateau)
      // 只沿「最近的那条边」的法向推，避免角部双向叠加。朝面心推：读作玻璃把场景吸向厚处。
      const nearest = Math.min(px, w - px, py, h - py)
      let nx = 0
      let ny = 0
      if (nearest === px) nx = 1
      else if (nearest === w - px) nx = -1
      else if (nearest === py) ny = 1
      else ny = -1
      const i = (y * w + x) * 4
      data[i] = encode(nx * weight)
      data[i + 1] = encode(ny * weight)
      data[i + 2] = 0
      data[i + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  return canvas.toDataURL('image/png')
}
