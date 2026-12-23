// 只驱动绘制，月份、焦点和偏好都不等待动画完成。恢复动效时不重播旧帧。
function playWabiMotion(start: () => Animation[], interrupt?: () => void): (() => void) | undefined {
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  if (media.matches) return
  const animations = start()
  const cancel = (): void => animations.forEach(animation => animation.cancel())
  media.addEventListener('change', cancel, { once: true })
  return () => {
    if (!media.matches && animations[0]?.playState === 'running') interrupt?.()
    media.removeEventListener('change', cancel)
    cancel()
  }
}

export function turnWabiMonth(
  calendar: HTMLElement, direction: number, start: Keyframe | null, remember: (frame: Keyframe) => void
): (() => void) | undefined {
  const grid = calendar.querySelector('.issue-calendar-grid')
  if (!grid) return
  return playWabiMotion(() => {
    const slide = grid.animate([
      start ?? { opacity: .48, transform: 'translateX(' + direction * 6 + 'px)' },
      { opacity: 1, transform: 'none' }
    ], { duration: 210, easing: 'cubic-bezier(.2, .72, .3, 1)' })
    const parts = calendar.querySelectorAll('.month-cut .silhouette, .month-cut .motif')
    return [slide, ...Array.from(parts, part =>
      part.animate([{ fillOpacity: .1 }, { fillOpacity: 1 }], {
        duration: part.matches('.motif') ? 212 : 180, easing: 'ease-out'
      })
    )]
  }, () => {
    // 先读取上一帧，再取消旧动画，避免反向时日期跳到另一侧。
    const { opacity, transform } = getComputedStyle(grid)
    remember({ opacity, transform })
  })
}

export function printWabiTime(figures: HTMLElement, before: string, value: string): (() => void) | undefined {
  return playWabiMotion(() => Array.from(figures.children)
    .filter((_, index) => before[index] !== value[index])
    .map(digit => digit.animate([
      { opacity: .52, transform: 'translateY(-1px)' },
      { opacity: 1, transform: 'none' }
    ], { duration: 140, easing: 'ease-out' })))
}
