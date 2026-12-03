import { useEffect, useRef, useState, type RefObject } from 'react'
import { ArrowUp } from 'lucide-react'

export function BackToTop({ scroller }: { scroller: RefObject<HTMLDivElement | null> }): JSX.Element {
  const control = useRef<HTMLButtonElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const view = scroller.current
    if (!view) return
    const sync = (): void => {
      const show = view.clientHeight > 0 && view.scrollTop > view.clientHeight
      if (!show && control.current === document.activeElement) view.focus({ preventScroll: true })
      setVisible(show)
    }
    sync()
    view.addEventListener('scroll', sync, { passive: true })
    const resize = new ResizeObserver(sync)
    resize.observe(view)
    return () => {
      view.removeEventListener('scroll', sync)
      resize.disconnect()
    }
  }, [scroller])

  const scrollToTop = (): void => {
    const view = scroller.current
    if (!view) return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    view.focus({ preventScroll: true })
    view.scrollTo({ top: 0, behavior: reducedMotion ? 'instant' : 'smooth' })
  }

  return (
    <button
      ref={control}
      type="button"
      title="返回顶部"
      aria-label="返回顶部"
      aria-hidden={!visible}
      inert={!visible}
      data-visible={visible}
      onClick={scrollToTop}
      className="reader-back-to-top absolute bottom-14 right-3 z-40 rounded-full border border-border bg-card p-2.5 text-text shadow-sm hover:bg-chip hover:shadow-md"
    >
      <ArrowUp size={18} aria-hidden="true" />
    </button>
  )
}
