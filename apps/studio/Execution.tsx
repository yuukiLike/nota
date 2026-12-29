import { useEffect, useMemo, useState } from 'react'
import { Graph, layout, type Point } from '@dagrejs/dagre'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Flag,
  LockKeyhole,
  Pause,
  Play,
  RotateCcw,
  Route,
} from 'lucide-react'
import { catalog, type Flow, type Profile, type Trace } from '@nota/agent/catalog'
import { Tile } from './Tile.tsx'
import { Viewport } from './Viewport.tsx'

const labels: Record<string, string> = {
  __start__: '开始',
  __end__: '结束',
  model: '判断意图',
  extract: '提取纠错',
}
const nodeTitle = (id: string) => labels[id] ?? catalog.find((t) => t.id === id)?.label ?? id
const edgeLabels: Record<string, string> = {
  'model:__end__': '直接回答',
  'search_notes:model': '带回原话',
  'model:search_notes': '需要依据',
  'model:create_todo': '需要跟进',
  'create_todo:__end__': '等待确认',
  'model:set_reminder': '定时提醒',
  'set_reminder:__end__': '提议或追问',
  'model:create_calendar_event': '安排日程',
  'create_calendar_event:__end__': '提议或追问',
  'extract:__end__': '无纠错或无查询权',
  'extract:search_vocabulary': '查重',
  'search_vocabulary:__end__': '已存在或无提议权',
  'search_vocabulary:propose_word': '发现新词',
  'propose_word:__end__': '等待收录',
}

function describeStep(trial: Trace, path: string[], step: number) {
  const current = path[step]
  const next = path[step + 1]
  if (!current || current === '__end__') return trial.summary
  if (current === '__start__') return trial.input
  if (current === 'extract')
    return next === '__end__' ? trial.summary : '从转写前后的差异中提取名称修改，交给词库查重。'
  if (current === 'model') {
    const searched = path[step - 1] === 'search_notes'
    if (next === 'search_notes') return '需要历史依据，先查找已核对的原话。'
    if (next === 'create_todo')
      return searched ? '根据检索到的原话拟建待办，交给本人确认。' : '输入已包含待办内容，可以直接拟建。'
    if (next === 'set_reminder') return '按上海时间核对原话中的提醒时刻，时间不明确时先追问。'
    if (next === 'create_calendar_event')
      return '核对原话里的起止时间和提前提醒。缺少日期或时刻时先追问。'
    return searched ? '根据检索结果回答，不拟建待办。' : '直接返回摘要，没有调用工具。'
  }
  const events = trial.events.filter((event) => event.tool === current)
  // A vocabulary lookup covers every pair in a single batch. Note searches can repeat.
  if (current === 'search_notes') {
    const index = path.slice(0, step).filter((id) => id === current).length
    return events[index]?.detail
  }
  return events.map((event) => event.detail).join('，') || trial.summary
}

function curve(points: Point[]) {
  const [first, ...rest] = points
  let path = 'M' + first.x + ' ' + first.y
  rest.forEach(({ x, y }, i) => {
    const next = rest[i + 1]
    path += next
      ? ' Q' + x + ' ' + y + ' ' + (x + next.x) / 2 + ' ' + (y + next.y) / 2
      : ' L' + x + ' ' + y
  })
  return path
}

function arrange(flow: Flow, compact: boolean) {
  const graph = new Graph().setGraph({
    rankdir: 'TB',
    ranksep: compact ? 28 : 52,
    nodesep: compact ? 14 : 32,
    edgesep: compact ? 15 : 34,
    marginx: compact ? 6 : 10,
    marginy: compact ? 6 : 12,
  })
  for (const id of flow.nodes) {
    const terminal = id === '__start__' || id === '__end__'
    graph.setNode(
      id,
      compact
        ? { width: 78, height: terminal ? 32 : 66 }
        : { width: terminal ? 132 : 210, height: terminal ? 42 : 78 },
    )
  }
  for (const edge of flow.edges) {
    const label = edgeLabels[edge.source + ':' + edge.target]
    graph.setEdge(
      edge.source,
      edge.target,
      label
        ? { width: label.length * (compact ? 11 : 13) + 10, height: compact ? 17 : 22, labelpos: 'c' }
        : {},
    )
  }
  layout(graph)
  return {
    width: graph.graph().width,
    height: graph.graph().height,
    nodes: flow.nodes.map((id) => ({ id, ...graph.node(id) })),
    edges: flow.edges.map((e) => {
      const { points, x, y } = graph.edge(e.source, e.target)
      return { ...e, d: curve(points), x, y, label: edgeLabels[e.source + ':' + e.target] }
    }),
  }
}

type Props = {
  compact: boolean
  agent: Profile
  flow: Flow
  tool?: string
  trial?: Trace
  select: (id: string, tool?: string) => void
  tryIt: () => void
}

export function Execution({ agent, flow, tool, trial, select, tryIt, compact }: Props) {
  const scene = useMemo(() => arrange(flow, compact), [flow, compact])
  const [step, move] = useState(-1)
  const [playing, play] = useState(false)
  const [allBranches, showBranches] = useState(false)
  const words = agent.id === 'vocabulary'
  const primary = words ? 'extract' : 'model'
  const path = trial?.path?.length ? ['__start__', ...trial.path, '__end__'] : []
  const last = path.length - 1
  const current = path[step]
  function seek(n: number, all = false) {
    showBranches(all)
    play(false)
    move(n)
  }
  useEffect(() => {
    seek(-1)
  }, [trial])
  useEffect(() => {
    if (!playing) return
    if (step >= last) {
      play(false)
      return
    }
    const timer = window.setTimeout(() => move(step + 1), 870)
    return () => window.clearTimeout(timer)
  }, [playing, step, last])
  const visible = allBranches ? [] : step < 0 ? path : path.slice(0, step + 1)
  const detail = trial && describeStep(trial, path, step)
  function locked(id: string) {
    return (
      catalog.some((t) => t.id === id) &&
      (!agent.tools.includes(id) ||
        (id === 'propose_word' && !agent.tools.includes('search_vocabulary')))
    )
  }
  const stateOf = ({ source, target, conditional }: Flow['edges'][number]) => {
    if (locked(source) || locked(target)) return 'off'
    if (!visible.length) return conditional ? 'conditional' : 'available'
    return visible.some((v, i) => i > 0 && visible[i - 1] === source && v === target)
      ? 'visited'
      : 'skipped'
  }
  return (
    <>
      <Viewport
        width={scene.width}
        height={scene.height}
        legend={
          path.length ? (
            <div className="st-modes" role="group" aria-label="路径显示">
              <button aria-pressed={allBranches} onClick={() => seek(-1, true)}>
                全部分支
              </button>
              <button aria-pressed={!allBranches} onClick={() => seek(-1)}>
                本次路径
              </button>
            </div>
          ) : (
            <>
              <span>
                <i />
                顺序执行
              </span>
              <span>
                <i className="dash" />
                条件分支
              </span>
            </>
          )
        }
      >
        <svg width={scene.width} height={scene.height} className="st-links" aria-hidden>
          <defs>
            {['off', 'available', 'conditional', 'visited', 'skipped'].map((t) => (
              <marker
                key={t}
                id={'end-' + t}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto"
                className={'st-wire ' + t}
              >
                <path d="M0 0L10 5L0 10L2 5Z" fill="currentColor" />
              </marker>
            ))}
          </defs>
          {scene.edges.map((e) => (
            <path
              key={e.source + e.target}
              className={'st-wire ' + stateOf(e)}
              stroke="currentColor"
              strokeWidth={stateOf(e) === 'visited' ? 2.8 : 1.9}
              strokeDasharray={e.conditional ? '6 5' : undefined}
              markerEnd={'url(#end-' + stateOf(e) + ')'}
              fill="none"
              d={e.d}
            />
          ))}
        </svg>
        {scene.edges.map(
          (e) =>
            e.label && (
              <span
                key={e.source + e.target}
                className={'st-edge-title st-wire ' + stateOf(e)}
                style={{ left: e.x, top: e.y }}
              >
                {e.label}
              </span>
            ),
        )}
        {scene.nodes.map(({ id, x, y, width, height }) => {
          const terminal = id === '__start__' || id === '__end__'
          const root = id === primary
          const chosen = tool ? tool === id : root
          const accent = visible.length
            ? current === id
              ? 'current'
              : visible.includes(id)
                ? 'visited'
                : 'skipped'
            : chosen
              ? 'chosen'
              : ''
          const style = { left: x - width / 2, top: y - height / 2, width, height }
          if (terminal)
            return (
              <div key={id} className={'st-node terminal ' + accent} style={style}>
                {id === '__start__' ? <Play /> : <Flag />}
                {nodeTitle(id)}
              </div>
            )
          return (
            <button
              key={id}
              className={'st-node process ' + accent + (locked(id) ? ' locked' : '')}
              style={style}
              onClick={() => select(agent.id, root ? undefined : id)}
              aria-pressed={chosen}
              title={nodeTitle(id)}
            >
              <Tile kind={root ? (words ? 'vocabulary' : 'agent') : id} />
              <span className="st-node-caption">
                <b>{root ? agent.name : nodeTitle(id)}</b>
                {root ? (
                  <small>
                    {nodeTitle(id)} · {words ? '本机规则' : '最多 ' + agent.rounds + ' 轮'}
                  </small>
                ) : (
                  <code>{id}</code>
                )}
              </span>
              {locked(id) ? (
                <LockKeyhole className="st-state-icon" aria-label="已停用" />
              ) : (
                visible.includes(id) && <Check className="st-state-icon" />
              )}
            </button>
          )
        })}
      </Viewport>
      <div className="st-replay">
        {trial && path.length ? (
          <>
            <div className="row spread">
              <b>
                {step < 0 ? '本次试运行' : step + 1 + ' / ' + path.length + '　' + nodeTitle(current)}
              </b>
              <div className="row st-replay-buttons">
                <button
                  title="上一步"
                  onClick={() => seek(step < 0 ? last - 1 : step - 1)}
                  disabled={step === 0}
                >
                  <ChevronLeft />
                </button>
                <button
                  aria-label={playing ? '暂停回放' : '回放路径'}
                  onClick={() => {
                    showBranches(false)
                    if (step < 0 || step === last) move(0)
                    play(!playing)
                  }}
                >
                  {playing ? <Pause /> : <Play />}
                  {playing ? '暂停' : '回放'}
                </button>
                <button title="下一步" onClick={() => seek(step + 1)} disabled={step >= last}>
                  <ChevronRight />
                </button>
                {step >= 0 && (
                  <button title="完整路径" onClick={() => seek(-1)}>
                    <RotateCcw />
                  </button>
                )}
              </div>
            </div>
            <div className="st-path">
              {path.map((id, i) => (
                <button
                  key={i}
                  aria-current={step === i ? 'step' : undefined}
                  className={i < step ? 'passed' : undefined}
                  aria-label={`第 ${i + 1} 步 ${nodeTitle(id)}`}
                  onClick={() => seek(i)}
                >
                  {nodeTitle(id)}
                </button>
              ))}
            </div>
            <p className="sub" title={detail}>
              {detail}
            </p>
          </>
        ) : (
          <div className="row spread">
            <span className="row">
              <Route />
              试运行后，可逐步回放实际路径
            </span>
            <button onClick={tryIt}>
              运行示例
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
    </>
  )
}
