import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { animate, useInView } from 'motion/react'
import type Lenis from 'lenis'

export const scroller: { current: Lenis | null } = { current: null }

export function scrollToTarget(target: HTMLElement | number, immediate = false) {
  if (scroller.current) { scroller.current.scrollTo(target, { immediate, force: true }); return }
  const top = typeof target === 'number' ? target : target.getBoundingClientRect().top + window.scrollY
  window.scrollTo({ top, behavior: immediate ? 'auto' : 'smooth' })
}

export function spot(event: ReactPointerEvent<HTMLElement>) {
  const box = event.currentTarget.getBoundingClientRect()
  event.currentTarget.style.setProperty('--mx', `${event.clientX - box.left}px`)
  event.currentTarget.style.setProperty('--my', `${event.clientY - box.top}px`)
}

export function CountUp({ value, prefix = '', suffix = '' }: { value: number; prefix?: string; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true, margin: '0px 0px -10% 0px' })
  useEffect(() => {
    const node = ref.current
    if (!inView || !node) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { node.textContent = `${prefix}${value}${suffix}`; return }
    const controls = animate(0, value, { duration: 1.6, ease: [0.16, 1, 0.3, 1], onUpdate: latest => { node.textContent = `${prefix}${Math.round(latest)}${suffix}` } })
    return () => controls.stop()
  }, [inView, value, prefix, suffix])
  return <><span className="sr-only">{prefix}{value}{suffix}</span><span ref={ref} aria-hidden="true">{prefix}0{suffix}</span></>
}

export function Reveal({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once: true, margin: '0px 0px -12% 0px' })
  return <div ref={ref} className={'reveal ' + (inView ? 'shown ' : '') + className} style={{ transitionDelay: `${delay}s` }}>{children}</div>
}

export function Ticker({ value, pad = 0 }: { value: number; pad?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const from = useRef(0)
  const format = (number: number) => String(Math.round(number)).padStart(pad, '0')
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const start = from.current
    from.current = value
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { node.textContent = format(value); return }
    const controls = animate(start, value, { duration: 0.9, ease: [0.16, 1, 0.3, 1], onUpdate: latest => { node.textContent = format(latest) } })
    return () => controls.stop()
  }, [value])
  return <span ref={ref}>{format(0)}</span>
}
