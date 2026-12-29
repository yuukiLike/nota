// Distances and line weights are in logical (CSS) pixels. Keep the graphite
// grain stable between frames so stationery doesn't shimmer when it moves.
export type Pen = CanvasRenderingContext2D
export type Point = { x: number; y: number }
export const graphite = '#302f2d'
export const saffron = '#ffd24d'

export function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

export function surface(canvas: HTMLCanvasElement, w: number, h: number, minRatio = 1) {
  const ratio = Math.min(3, Math.max(minRatio, window.devicePixelRatio))
  canvas.width = Math.round(w * ratio)
  canvas.height = Math.round(h * ratio)
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.scale(ratio, ratio)
    ctx.lineJoin = ctx.lineCap = 'round'
  }
  return ctx
}

export function paperGrain() {
  const paper = document.createElement('canvas')
  paper.width = paper.height = 160
  const ctx = paper.getContext('2d')
  if (!ctx) return
  const rand = random(305)
  const tile = ctx.createImageData(160, 160)
  for (let i = 0; i < tile.data.length; i += 4) {
    tile.data[i] = 53
    tile.data[i + 1] = 43
    tile.data[i + 2] = 26
    tile.data[i + 3] = rand() ** 4 * 10
  }
  ctx.putImageData(tile, 0, 0)
  document.documentElement.style.setProperty('--tooth', 'url(' + paper.toDataURL() + ')')
}

export function sketch(ctx: Pen, d: string, fill = '', weight = 2, color = graphite) {
  const path = new Path2D(d)
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill(path)
  }
  if (!weight) return
  ctx.strokeStyle = color
  ctx.lineWidth = weight
  ctx.stroke(path)
  ctx.save()
  ctx.lineWidth = weight * 0.51
  ctx.globalAlpha *= 0.42
  ctx.translate(weight * -0.54, weight * 0.42)
  ctx.stroke(path)
  ctx.restore()
}

// Cross the silhouette with slightly unequal individual pencil strokes.
export function hatch(
  ctx: Pen,
  d: string,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  gap = 3,
) {
  ctx.save()
  ctx.clip(new Path2D(d))
  const rand = random(77)
  ctx.lineWidth = 1.15
  ctx.strokeStyle = color
  for (let i = -h; i < w; i += gap) {
    ctx.beginPath()
    ctx.moveTo(x + i, y + h + 1)
    ctx.lineTo(x + i + h * (0.76 + rand() * 0.13), y - 1)
    ctx.stroke()
  }
  ctx.restore()
}

// Equally spaced samples give the pencil a constant speed on curved paths.
export function sample(path: SVGPathElement, spacing = 3): Point[] {
  const length = path.getTotalLength()
  const n = Math.max(1, Math.ceil(length / spacing))
  return Array.from({ length: n + 1 }, (_, i) => path.getPointAtLength((length * i) / n))
}

export function stroke(ctx: Pen, points: Point[], color: string, weight: number, end = points.length) {
  if (end < 2) return
  ctx.save()
  ctx.strokeStyle = color
  const rand = random(149)
  for (let pass = 0; pass < 3; pass++) {
    ctx.beginPath()
    ctx.moveTo(points[0].x, points[0].y)
    for (let i = 1; i < end; i++) {
      const { x, y } = points[i]
      const rough = pass ? 2.5 : 0.95
      ctx.lineTo(x + (rand() - 0.5) * rough, y + (rand() - 0.5) * rough)
    }
    ctx.globalAlpha = pass ? 0.46 : 0.9
    ctx.lineWidth = weight * (pass ? 0.46 : 0.84)
    ctx.stroke()
  }
  ctx.restore()
}

// The origin is the tip, which follows the end of the drawn line.
export function pencil(ctx: Pen, tip: Point, size: number, angle: number) {
  ctx.save()
  ctx.translate(tip.x, tip.y)
  ctx.scale(size, size)
  ctx.rotate(angle)
  const shaft = 'M28 -12 Q98 -13 145 -11 L145 12 L29 12 Q34 8 29 4 Q35 0 29 -4 Q33 -9 28 -12Z'
  sketch(ctx, 'M131 -11 H164 Q176 -10 174 2 Q173 12 163 12 L132 11Z', '#f29378', 2.4)
  sketch(ctx, 'M159 7 Q171 7 174 1 Q174 13 161 12 H157Z', '#cb6e56', 0)
  sketch(ctx, 'M1 0 L29 -12 L44 -7 L45 9 L29 12 Z', '#ffe3af', 2.4)
  sketch(ctx, 'M0 0 L11 -4 Q9 0 11 4Z', graphite, 1.6)
  sketch(ctx, shaft, saffron, 2.6)
  sketch(ctx, 'M31 5 L143 4 L142 11 L31 11Z', '#ecaa27', 0)
  sketch(ctx, 'M32 -7 Q71 -8 141 -7', '', 2.3, '#fff29f')
  sketch(ctx, 'M31 5 Q99 4 145 4', '', 1.2)
  hatch(ctx, shaft, 27, -12, 119, 24, '#a9732238', 2.5)
  sketch(ctx, 'M142 -12 L158 -12 Q161 -2 158 13 L141 12 Q144 0 142 -12Z', '#f8f7ee', 2.2)
  sketch(ctx, 'M142 5 H159 V11 H142Z', '#a8a7a3', 0)
  sketch(ctx, 'M146 -10 Q148 0 146 11 M154 -11 Q156 0 154 12', '', 1.2)
  ctx.font = 'bold 11px monospace'
  ctx.fillStyle = graphite
  ctx.fillText('2B', 114, 3)
  ctx.restore()
}
