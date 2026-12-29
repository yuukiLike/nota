import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Expand, Minus, Plus } from 'lucide-react'

type Point = { x: number; y: number }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

// Keep high-frequency pointer updates off the React tree. A single transform
// moves the SVG and all HTML nodes together, including during pinch zoom.
export function Viewport({
  width,
  height,
  children,
  legend,
}: {
  width: number
  height: number
  children: ReactNode
  legend: ReactNode
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const plane = useRef<HTMLDivElement>(null)
  const percentage = useRef<HTMLButtonElement>(null)
  const controls = useRef<{ zoom: (factor: number) => void; fit: () => void }>(null)
  useLayoutEffect(() => {
    const el = viewport.current!
    const layer = plane.current!
    const fingers = new Map<number, Point>()
    let frame = 0,
      scale = 1,
      paintedScale = 0,
      fitScale = 1,
      x = 0,
      y = 0
    function draw() {
      frame = 0
      layer.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + scale + ')'
      if (paintedScale === scale) return
      paintedScale = scale
      el.classList.toggle('magnified', scale > fitScale + 0.001)
      percentage.current!.textContent = Math.round(scale * 100) + '%'
    }
    function update() {
      if (!frame) frame = requestAnimationFrame(draw)
    }
    const center = () => ({ x: el.clientWidth / 2, y: el.clientHeight / 2 })
    function fit() {
      cancelAnimationFrame(frame)
      const c = center()
      scale = Math.min(1.2, (c.x * 2 - 22) / width, (c.y * 2 - 20) / height)
      scale = Math.max(0.12, scale)
      fitScale = scale
      paintedScale = 0
      x = c.x - (width * scale) / 2
      y = c.y - (height * scale) / 2
      draw()
    }
    function zoom(factor: number, from = center(), to = from) {
      const next = Math.max(0.12, Math.min(2.4, scale * factor))
      x = to.x - ((from.x - x) * next) / scale
      y = to.y - ((from.y - y) * next) / scale
      scale = next
      update()
    }
    controls.current = { zoom: (factor) => zoom(factor || 1 / scale), fit }
    const point = (e: MouseEvent) => {
      const r = el.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    function wheel(e: WheelEvent) {
      if (!e.ctrlKey && !e.metaKey && window.matchMedia('(max-width:780px)').matches) return
      e.preventDefault()
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1)
      zoom(Math.exp(-delta * (e.ctrlKey ? 0.008 : 0.0018)), point(e))
    }
    function down(e: PointerEvent) {
      if (e.button !== 0 || fingers.size >= 2) return
      if (e.pointerType !== 'touch' && (e.target as Element).closest('button,a')) return
      fingers.set(e.pointerId, point(e))
      if (e.pointerType !== 'touch') el.setPointerCapture(e.pointerId)
    }
    function move(e: PointerEvent) {
      const last = fingers.get(e.pointerId)
      if (!last) return
      const current = point(e)
      const other = [...fingers].find(([key]) => key !== e.pointerId)?.[1]
      if (
        !other &&
        e.pointerType === 'touch' &&
        !el.hasPointerCapture(e.pointerId) &&
        distance(last, current) < 5
      )
        return
      if (other)
        zoom(
          distance(other, current) / Math.max(1, distance(other, last)),
          midpoint(other, last),
          midpoint(other, current),
        )
      else {
        x += current.x - last.x
        y += current.y - last.y
        update()
      }
      fingers.set(e.pointerId, current)
      if (e.pointerType === 'touch' && !el.hasPointerCapture(e.pointerId))
        el.setPointerCapture(e.pointerId)
    }
    const end = (e: PointerEvent) => {
      if (e.type !== 'lostpointercapture' || e.target === el) fingers.delete(e.pointerId)
    }
    const keys = (e: KeyboardEvent) => {
      if (e.target !== el) return
      if (e.key === '0') fit()
      else if (e.key === '+' || e.key === '=') zoom(1.16)
      else if (e.key === '-') zoom(1 / 1.16)
      else if (e.key.startsWith('Arrow')) {
        if (e.key === 'ArrowLeft') x += 40
        if (e.key === 'ArrowRight') x -= 40
        if (e.key === 'ArrowUp') y += 40
        if (e.key === 'ArrowDown') y -= 40
        update()
      } else return
      e.preventDefault()
    }
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    fit()
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
    el.addEventListener('lostpointercapture', end)
    el.addEventListener('keydown', keys)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', end)
      el.removeEventListener('pointercancel', end)
      el.removeEventListener('lostpointercapture', end)
      el.removeEventListener('keydown', keys)
    }
  }, [width, height])
  return (
    <>
      <div
        className="st-viewport"
        ref={viewport}
        tabIndex={0}
        role="group"
        aria-label="流程画布，方向键平移，加减号缩放，0 居中"
      >
        <div className="st-map" style={{ width, height }} ref={plane}>
          {children}
        </div>
      </div>
      <div className="st-bottom">
        <div className="st-zoom">
          <button title="缩小" onClick={() => controls.current?.zoom(1 / 1.16)}>
            <Minus />
          </button>
          <button ref={percentage} title="原始尺寸" onClick={() => controls.current?.zoom(0)} />
          <button title="放大" onClick={() => controls.current?.zoom(1.16)}>
            <Plus />
          </button>
          <button title="画布居中" onClick={() => controls.current?.fit()}>
            <Expand />
          </button>
        </div>
        <div className="st-legend">{legend}</div>
      </div>
    </>
  )
}
