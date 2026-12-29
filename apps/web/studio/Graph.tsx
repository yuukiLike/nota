import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AudioLines,
  BookMarked,
  BookOpenText,
  BookPlus,
  FilePenLine,
  Bot,
  Expand,
  ListPlus,
  Minus,
  Plus,
  Search,
  Wrench,
} from 'lucide-react'
import { catalog, type Profile, type Workspace } from '../../../packages/agent/catalog.ts'

const icons: Record<string, typeof Bot> = {
  vocabulary: BookMarked,
  search_vocabulary: BookOpenText,
  propose_word: BookPlus,
  search_notes: Search,
  create_todo: ListPlus,
}
export function Tile({ kind, small }: { kind: string; small?: boolean }) {
  const Icon = icons[kind] ?? Bot
  return (
    <span className={'st-tile ' + kind + (small ? ' mini' : '')}>
      <Icon />
    </span>
  )
}

const origin = (id: string, active: boolean) =>
  id === 'vocabulary' ? '转写纠错' : active ? '语音与文字' : '试运行输入'
const scene = 758
const gap = 265
const center = 145
function Link({
  start,
  end,
  color,
  muted = false,
}: {
  start: number[]
  end: number[]
  color: string
  muted?: boolean
}) {
  const [x, y] = start
  const [tx, ty] = end
  const middle = (x + tx) / 2
  return (
    <g stroke={color} opacity={muted ? 0.38 : 1} strokeWidth="1.8" fill="white">
      <path
        fill="none"
        d={`M${x} ${y} C${middle} ${y} ${middle} ${ty} ${tx} ${ty}`}
        strokeDasharray={muted ? '4 5' : undefined}
      />
      <circle cx={x} cy={y} r="4.2" />
      <circle cx={tx} cy={ty} r="4.2" />
    </g>
  )
}
function Node({
  x,
  y,
  w,
  h,
  children,
  style,
  onClick,
  selected = false,
}: {
  x: number
  y: number
  w: number
  h: number
  children: ReactNode
  style: string
  onClick: () => void
  selected?: boolean
}) {
  return (
    <button
      className={'st-node ' + style + (selected ? ' chosen' : '')}
      aria-pressed={selected}
      onClick={onClick}
      style={{ left: x, top: y - h / 2, width: w, height: h }}
    >
      {children}
    </button>
  )
}

export default function Graph({
  workspace,
  selected,
  tool,
  model,
  select,
}: {
  workspace: Workspace
  selected: Profile
  tool?: string
  model: string
  select: (id: string, tool?: string) => void
}) {
  const canvas = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number } | undefined>(undefined)
  const [size, setSize] = useState({ width: scene, height: 540 })
  const [zoom, setZoom] = useState<number>()
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const compact = size.width < 590
  const width = compact ? 356 : scene
  const height = compact ? 238 : gap * workspace.agents.length + 25
  const fit = Math.max(0.62, Math.min(1.15, (size.width - 24) / width, (size.height - 100) / height))
  const scale = zoom ?? fit
  const reset = () => {
    setZoom(undefined)
    setPan({ x: 0, y: 0 })
  }
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize(entry.contentRect))
    observer.observe(canvas.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(reset, [compact])
  const index = workspace.agents.findIndex((a) => a.id === selected.id)
  useEffect(() => {
    if (!compact && (height * scale > size.height - 75 || width * scale > size.width))
      setPan({ x: 0, y: (height / 2 - center - index * gap) * scale })
  }, [selected.id, size.width, size.height, height])
  return (
    <div
      className="st-canvas"
      ref={canvas}
      onPointerDown={(e) => {
        if ((e.target as Element).closest('button') || e.button !== 0) return
        drag.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (drag.current) setPan({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y })
      }}
      onLostPointerCapture={() => (drag.current = undefined)}
    >
      <div className="st-count">
        {workspace.agents.length} 个 Agent <span>·</span> {catalog.length} 个工具
      </div>
      <div
        className="st-map"
        style={{
          width,
          height,
          left: (size.width - width * scale) / 2 + pan.x,
          top: (size.height - height * scale) / 2 + pan.y,
          transform: 'scale(' + scale + ')',
        }}
      >
        {compact ? (
          <div className="st-branch compact">
            <Node
              x={73}
              y={52}
              w={210}
              h={94}
              style="assistant"
              selected={!tool}
              onClick={() => select(selected.id)}
            >
              <span className="st-node-info">
                <Tile kind={selected.id === 'vocabulary' ? 'vocabulary' : 'agent'} />
                <span>
                  <b>{selected.name}</b>
                  <small>
                    {origin(selected.id, selected.id === workspace.active)} · {selected.tools.length}{' '}
                    个工具
                  </small>
                </span>
              </span>
            </Node>
            {selected.tools.map((id, j) => {
              const x = 178 + (j - (selected.tools.length - 1) / 2) * 176
              const item = catalog.find((t) => t.id === id)!
              return (
                <div key={id}>
                  <Node
                    x={x - 84}
                    y={188}
                    w={168}
                    h={88}
                    style="capability"
                    selected={tool === id}
                    onClick={() => select(selected.id, id)}
                  >
                    <span className="row">
                      <Tile kind={id} small />
                      <b>{item.label}</b>
                    </span>
                    <code>{id}</code>
                  </Node>
                  <svg className="st-links" width={width} height={height} aria-hidden>
                    <path
                      d={`M178 99 C178 130 ${x} 115 ${x} 144`}
                      fill="none"
                      stroke="#258576"
                      strokeWidth={1.8}
                    />
                    <circle cx={x} cy={144} r={4} fill="white" stroke="#258576" />
                  </svg>
                </div>
              )
            })}
          </div>
        ) : (
          workspace.agents.map((agent, i) => {
            const y = center + i * gap
            const current = agent.id === selected.id
            const active = workspace.active === agent.id
            const words = agent.id === 'vocabulary'
            const accent = words ? '#8d78bc' : '#258576'
            const edges = agent.tools.map((id, j) => ({
              item: catalog.find((t) => t.id === id)!,
              y: y + (j - (agent.tools.length - 1) / 2) * 108,
            }))
            return (
              <div key={agent.id} className="st-branch">
                <Node x={22} y={y} w={144} h={60} style="origin" onClick={() => select(agent.id)}>
                  {words ? <FilePenLine /> : <AudioLines />}
                  {origin(agent.id, active)}
                </Node>
                <Node
                  x={247}
                  y={y}
                  w={210}
                  h={125}
                  style="assistant"
                  selected={current && !tool}
                  onClick={() => select(agent.id)}
                >
                  <span className="st-node-info">
                    <Tile kind={words ? 'vocabulary' : 'agent'} />
                    <span>
                      <b>{agent.name}</b>
                      <small>{words ? '个人词库' : active ? '默认 Agent' : '自定义 Agent'}</small>
                    </span>
                  </span>
                  <span className="st-meta">
                    <span>{words ? '本机规则' : model}</span>
                    <Wrench />
                    {agent.tools.length} 个工具
                  </span>
                </Node>
                {edges.map(({ item, y: top }) => (
                  <Node
                    key={item.id}
                    x={526}
                    y={top}
                    w={210}
                    h={78}
                    style="capability"
                    selected={current && tool === item.id}
                    onClick={() => select(agent.id, item.id)}
                  >
                    <Tile kind={item.id} />
                    <span>
                      <b>{item.label}</b>
                      <code>{item.id}</code>
                    </span>
                  </Node>
                ))}
                <svg className="st-links" width={width} height={height} aria-hidden>
                  <Link start={[166, y]} end={[247, y]} color={accent} muted={!active && !words} />
                  {edges.map(({ item, y: top }) => (
                    <Link
                      key={item.id}
                      start={[457, y]}
                      end={[526, top]}
                      color={current || words ? accent : '#8ea5a0'}
                    />
                  ))}
                </svg>
              </div>
            )
          })
        )}
      </div>
      <div className="st-zoom">
        <button
          title="缩小"
          disabled={scale <= 0.35}
          onClick={() => setZoom(Math.max(0.35, scale - 0.1))}
        >
          <Minus />
        </button>
        <button title="原始尺寸" onClick={() => setZoom(1)}>
          {Math.round(scale * 100)}%
        </button>
        <button title="放大" disabled={scale >= 1.6} onClick={() => setZoom(Math.min(1.6, scale + 0.1))}>
          <Plus />
        </button>
        <button title="画布居中" onClick={reset}>
          <Expand />
        </button>
      </div>
    </div>
  )
}
