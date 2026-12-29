import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  graphite,
  hatch,
  paperGrain,
  pencil,
  random,
  saffron,
  sample,
  sketch,
  stroke,
  surface,
  type Pen,
} from './pencil.ts'

const fur = '#fffdf6'
const charcoal = '#4a4846'

// The tail pivots behind the body. A second layer of slanted strokes gives
// dark areas a different texture from the unshaded white of the paper.
function cat(ctx: Pen, awake: number, sway: number, look: number) {
  const draw = (d: string, fill = '', weight = 2.4, ink = graphite) => sketch(ctx, d, fill, weight, ink)
  ctx.save()
  ctx.translate(468, 147)
  ctx.rotate(sway * 0.09)
  const tail = 'M-8 12 C56 21 76 -41 41 -70 C18 -89 13 -54 32 -46 C45 -33 34 -5 -7 -14Z'
  draw(tail, fur)
  draw(
    'M45 -65 Q30 -49 24 -52 Q7 -74 25 -76 Q36 -77 45 -65 M58 -39 L38 -36 L37 -48 L54 -54Z M56 -20 L33 -18 L39 -28 L58 -29Z M39 3 L19 -10 L27 -14 L48 -6Z',
    charcoal,
    1.5,
  )
  hatch(ctx, tail, -8, -84, 86, 108, '#24232077', 2.1)
  ctx.restore()
  const body = 'M328 165 C323 94 403 61 453 87 Q501 106 487 161 L482 168Z'
  draw(body, fur, 2.8)
  const coat = 'M363 111 Q410 66 454 88 Q493 104 489 145 Q463 155 443 128 Q420 103 363 134Z'
  draw(coat, '#e1ded6', 0)
  hatch(ctx, coat, 360, 72, 135, 90, '#403c3780', 2.3)
  draw(
    'M408 82 L427 80 Q437 92 432 117 Q426 91 408 82ZM443 84 Q456 88 462 93 Q470 108 463 127 Q462 104 443 84ZM476 106 Q486 118 486 124 L478 138Z',
    charcoal,
    1,
  )
  hatch(ctx, body, 340, 146, 149, 30, '#38342f83', 2.9)
  draw(
    'M411 158 Q410 135 438 139 M439 151 L444 149 M448 149 l3 1 M467 159 l9 -3 M453 163 l7 -4 M474 131 l4 2',
    '',
    1.3,
  )

  ctx.save()
  ctx.translate(332, 159 - awake * 6)
  ctx.rotate(-0.075 + sway * 0.023)
  const head =
    'M-74 -61 Q-76 -93 -66 -126 Q-63 -132 -58 -129 Q-40 -121 -25 -106 Q0 -113 24 -106 Q41 -123 58 -131 Q64 -134 66 -124 Q75 -97 72 -61 L76 -54 L72 -54 Q81 -14 34 -4 Q-55 15 -77 -35 L-74 -40 L-79 -40Z'
  draw(head, fur, 2.8)
  const mask =
    'M-75 -64 Q-75 -101 -64 -128 Q-53 -128 -25 -106 Q-4 -114 24 -106 Q45 -125 61 -131 Q75 -110 72 -60 Q58 -46 36 -54 Q15 -54 0 -74 Q-12 -49 -40 -49 Q-58 -46 -75 -64Z'
  draw(mask, '#d4d1c9', 0)
  hatch(ctx, mask, -76, -138, 155, 99, '#39353091', 2)
  draw('M-65 -128 Q-57 -130 -26 -106 Q0 -113 24 -106 Q57 -137 63 -130', '', 2.5)
  draw('M-63 -111 Q-68 -90 -65 -77 L-42 -99Z M42 -99 L59 -116 Q66 -88 62 -79Z', '#f3b1a0', 1.7)
  draw('M-62 -88 l6 -8 m-3 9 l6 -8 M58 -99 l-4 10 M58 -92 l-3 6 M-32 -105 l-6 5 M36 -104 l7 6', '', 1.15)
  draw(
    'M-25 -106 L-15 -107 L-9 -86Z M-7 -109 L6 -109 L0 -81Z M16 -107 L26 -105 L11 -87Z M-73 -70 L-54 -63 L-74 -62Z M71 -68 L50 -63 L71 -61Z',
    charcoal,
    1,
  )
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.scale(side, 1)
    draw('M24 -50 Q34 -44 44 -51', '', 3.1)
    if (awake > 0.08) {
      ctx.save()
      ctx.translate(34 + look * side * 4, -49)
      ctx.scale(1, awake)
      draw('M-6 0 C-6 -15 7 -14 7 0 C6 12 -6 12 -6 0Z', graphite, 1)
      draw('M-2 -5 L-1 -4', '', 3, '#fff')
      ctx.restore()
    }
    draw('M45 -36 q8 -6 13 0 q-4 6 -13 0', '#f5b49b', 4, '#f5b49b')
    draw('M46 -32 l4 -7 m3 6 l4 -6', '', 1.25, '#b46d5c')
    draw('M58 -42 Q76 -46 96 -44 M56 -36 Q80 -34 92 -27 M57 -30 Q72 -25 82 -17', '', 1.8)
    draw('M16 -34 l1 0 M23 -32 l1 0 M19 -28 l1 0', '', 1.6)
    ctx.restore()
  }
  draw('M-5 -41 Q0 -43 5 -41 Q1 -35 0 -35Z', graphite, 2)
  draw('M0 -35 Q-4 -26 -12 -32 M0 -35 Q5 -26 12 -32', '', 2.3)
  hatch(ctx, head, -62, -13, 139, 24, '#453c324d', 3)
  ctx.restore()
  for (const [x, y] of [
    [249, 144],
    [359, 149],
  ]) {
    ctx.save()
    ctx.translate(x, y)
    const paw = 'M1 21 C1 -8 29 -14 42 -1 Q53 9 48 24 Q44 39 35 36 Q28 45 18 39 Q0 43 1 21Z'
    draw(paw, fur, 2.5)
    hatch(ctx, paw, 0, 31, 49, 14, '#433e3962', 2)
    draw('M18 39 Q13 35 15 26 M35 36 Q31 34 32 25 M8 8 l5 1 M9 12 l5 2', '', 1.65)
    ctx.restore()
  }
}

function star(ctx: Pen, x: number, y: number, r: number) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(r, r)
  sketch(ctx, 'M0 -13 Q1 -1 11 0 Q2 2 0 13 Q-1 3 -10 1 Q-1 -2 0 -13Z', saffron, 1.7)
  ctx.restore()
}

function Illustration() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const replay = useRef<() => void>(null)
  useEffect(() => {
    const el = canvas.current!
    const ctx = surface(el, 560, 196, 2)
    if (!ctx) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    line.setAttribute('d', 'M10 147 C42 170 96 121 67 117 C45 115 55 156 119 154')
    const points = sample(line, 1.7)
    const draft = document.getElementById('draft')
    let frame = 0,
      awake = 0,
      target = 0,
      look = 0,
      start = -2000
    function draw(now: number) {
      frame = 0
      const progress = reduce.matches ? 1 : Math.min(1, Math.max(0, (now - start) / 940))
      const sway = Math.sin(progress * Math.PI * 2)
      const end = 1 + Math.round((points.length - 1) * (1 - (1 - progress) ** 2))
      awake = reduce.matches ? target : awake + (target - awake) * 0.23
      ctx!.clearRect(0, 0, 560, 196)
      stroke(ctx!, points, '#474441', 2.1, end)
      star(ctx!, 125, 83, 1)
      star(ctx!, 102, 98, 0.58)
      star(ctx!, 496, 49, 0.86)
      pencil(ctx!, points[end - 1], 0.9, -0.64 + sway * 0.08)
      cat(ctx!, awake, sway, look)
      if (awake < 0.45) {
        sketch(
          ctx!,
          'M415 63 l10 -3 -5 12 12 -3 M432 43 l15 -5 -9 20 17 -6 M452 21 l19 -7 -10 24 21 -6',
          '',
          2.6,
          '#46639d',
        )
      } else {
        sketch(ctx!, 'M420 49 l9 -20 M433 57 l18 -12 M439 67 l12 -2', '', 2.6)
      }
      if (progress < 1 || Math.abs(awake - target) > 0.01) frame = requestAnimationFrame(draw)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw)
    }
    const wake = () => {
      target = 1
      schedule()
    }
    const rest = () => {
      target = document.activeElement === draft ? 1 : 0
      look = 0
      schedule()
    }
    const follow = (e: PointerEvent) => {
      const box = el.getBoundingClientRect()
      look = Math.min(1, Math.max(-1, ((e.clientX - box.x) / box.width) * 4 - 2.4))
      schedule()
    }
    replay.current = () => {
      start = performance.now()
      schedule()
    }
    el.addEventListener('pointerenter', wake)
    el.addEventListener('pointermove', follow)
    el.addEventListener('pointerleave', rest)
    draft?.addEventListener('focus', wake)
    draft?.addEventListener('blur', rest)
    draw(performance.now())
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('pointerenter', wake)
      el.removeEventListener('pointermove', follow)
      el.removeEventListener('pointerleave', rest)
      draft?.removeEventListener('focus', wake)
      draft?.removeEventListener('blur', rest)
    }
  }, [])
  return (
    <button
      type="button"
      className="illustration"
      aria-label="重画铅笔线"
      onClick={() => replay.current?.()}
    >
      <canvas ref={canvas} aria-hidden />
    </button>
  )
}

// Keep the heading as text. Newer engines composite its actual HTML onto the
// crayon stripe. Elsewhere the same text sits over a regular 2D canvas.
type PaintCanvas = HTMLCanvasElement & { requestPaint?: () => void }
type PaintContext = Pen & {
  drawElementImage?: (el: HTMLElement, x: number, y: number, w: number, h: number) => unknown
}
export default function Cover({ title }: { title: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [native, enable] = useState(
    () =>
      'drawElementImage' in CanvasRenderingContext2D.prototype &&
      'requestPaint' in HTMLCanvasElement.prototype,
  )
  useLayoutEffect(() => {
    if (!document.documentElement.style.getPropertyValue('--tooth')) paperGrain()
    const el = ref.current! as PaintCanvas
    const w = title.length * 52 + 42
    const ctx = surface(el, w, 84, 2) as PaintContext | null
    if (!ctx) {
      enable(false)
      return
    }
    const paint = () => {
      ctx.clearRect(0, 0, w, 84)
      const rand = random(23)
      for (let i = 8; i < w - 27; i += 1.45) {
        ctx.strokeStyle = rand() > 0.52 ? '#ffd14abb' : '#ffdb5be8'
        ctx.lineWidth = 2.6
        ctx.beginPath()
        ctx.moveTo(i, 70 + rand() * 5)
        ctx.lineTo(i + 10 + rand() * 3, 52 + rand() * 6)
        ctx.stroke()
      }
      sketch(ctx, 'M1 71 Q45 68 104 72', '', 1.15)
      ctx.save()
      ctx.translate(w - 28, 15)
      sketch(ctx, 'M0 6 l3 -13 M7 10 l12 -12 M11 16 l13 -3', '', 2.9)
      ctx.restore()
      if (native) {
        try {
          ctx.drawElementImage!(el.firstElementChild as HTMLElement, 6, 3, w - 42, 72)
          el.dataset.painted = 'html'
        } catch {
          enable(false)
        }
      }
    }
    if (!native) {
      paint()
      return
    }
    if ('content' in HTMLCanvasElement.prototype) {
      el.setAttribute('content', 'drawable')
      el.firstElementChild!.setAttribute('drawable', '')
    } else el.setAttribute('layoutsubtree', '')
    el.addEventListener('paint', paint)
    el.requestPaint!()
    return () => {
      el.removeEventListener('paint', paint)
    }
  }, [title, native])
  const text = <span>{title}</span>
  return (
    <>
      <div className="heading">
        <div className="date">
          {new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}
        </div>
        <h1 aria-label={title} style={{ width: (title.length * 52 + 42) / 48 + 'em' }}>
          <canvas aria-hidden ref={ref}>
            {native && text}
          </canvas>
          {!native && text}
        </h1>
      </div>
      <Illustration />
    </>
  )
}
