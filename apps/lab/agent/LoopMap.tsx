import { Braces, CircleStop, CornerDownLeft, Layers, ScanEye, Cpu, type LucideIcon } from 'lucide-react'
import type { Kind, Step } from './trace.ts'

type Phase = 'context' | 'decide' | 'act' | 'observe' | 'exit'
const phases: Record<Kind, Phase> = {
  start: 'context',
  model: 'decide',
  check: 'act',
  search: 'act',
  append: 'observe',
  verify: 'act',
  answer: 'exit',
  proposal: 'exit',
  error: 'exit',
  limit: 'exit',
}
const vertices: [Phase, string, string, LucideIcon][] = [
  ['context', '上下文', 'Context', Layers],
  ['decide', '模型决策', 'Decision', Cpu],
  ['act', '工具调用', 'Action', Braces],
  ['observe', '观察结果', 'Observation', ScanEye],
  ['exit', '返回结果', 'Output', CornerDownLeft],
]

// Positions are shared with the five HTML buttons on the 600 × 220 drawing.
const wires = {
  prompt: 'M168 55 H222',
  request: 'M300 86 V128',
  observation: 'M228 165 H174',
  feedback: 'M96 134 V92',
  direct: 'M372 55 H490 Q504 55 504 69 V74',
  proposal: 'M372 165 H490 Q504 165 504 151 V146',
  limit: 'M96 110 H426',
}
type Edge = keyof typeof wires

// Some steps describe different lines in one action. A completed search returns
// to the decision via the updated messages, unless the round limit intervenes.
function incoming(step: Step): Edge[] {
  switch (step.kind) {
    case 'model':
      return step.calls > 1 ? ['feedback', 'prompt'] : ['prompt']
    case 'check':
    case 'search':
    case 'verify':
      return ['request']
    case 'append':
      return ['observation', 'feedback']
    case 'answer':
    case 'error':
      return ['direct']
    case 'proposal':
      return ['proposal']
    case 'limit':
      return ['feedback', 'limit']
    default:
      return []
  }
}

type Props = { steps: Step[]; index: number; rounds: number; go: (i: number) => void }

export function LoopMap({ steps, index, rounds, go }: Props) {
  const current = steps[index]
  const terminal = steps[steps.length - 1]
  const capped = terminal.kind === 'limit'
  const failed = capped || terminal.kind === 'error'
  const used = new Set(steps.slice(0, index).flatMap(incoming))
  const active = incoming(current)
  return (
    <section className="map" aria-label="工具调用循环图">
      <div className="map-info">
        <span className="offline" title="使用本地规则和示例原话，不访问账号数据">
          本地模拟
        </span>
        <span className="meter">
          模型调用 <b>{current.calls}</b> / {rounds}
        </span>
      </div>
      <div className="diagram">
        <svg className="wires" viewBox="0 0 600 220" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            {['idle', 'past', 'active', 'error'].map((state) => (
              <marker
                key={state}
                id={'arrow-' + state}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="10"
                markerHeight="10"
                markerUnits="userSpaceOnUse"
                orient="auto"
              >
                <path
                  className={'tip-' + state}
                  d="M1 1 L8 5 L1 9"
                  fill="none"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </marker>
            ))}
          </defs>
          {(Object.keys(wires) as Edge[]).map((edge) => {
            if (edge === 'limit' && !capped) return null
            if (edge === 'direct' && capped) return null
            if (edge === 'proposal' && failed) return null
            const status = active.includes(edge)
              ? failed && (edge === 'limit' || edge === 'direct')
                ? 'error'
                : 'active'
              : used.has(edge)
                ? 'past'
                : 'idle'
            return (
              <path
                key={edge}
                d={capped && edge === 'request' ? 'M300 86 V104 M300 116 V128' : wires[edge]}
                className={'wire tip-' + status}
                data-edge={edge}
                markerEnd={'url(#arrow-' + status + ')'}
              />
            )
          })}
        </svg>
        {!failed && <span className="edge-text result">待办提议</span>}
        {capped ? (
          <span className="edge-text exhausted">达到轮数上限</span>
        ) : (
          <>
            <span className="edge-text direct">{failed ? '校验失败' : '直接回答'}</span>
            <span className="edge-text return">写回消息</span>
            <span className="edge-text call">请求工具</span>
          </>
        )}
        {vertices.map(([id, label, english, Shape]) => {
          const indices = steps.flatMap((s, n) => (phases[s.kind] === id ? [n] : []))
          const dest = indices.find((n) => n > index) ?? indices[0]
          const selected = phases[current.kind] === id
          const error = id === 'exit' && failed
          const Icon = error ? CircleStop : Shape
          const name = error ? '停止执行' : label
          const action =
            dest === undefined ? '本次未经过' : '查看第 ' + (dest + 1) + ' 步 · ' + steps[dest].label
          return (
            <button
              key={id}
              className={'phase ' + id + (error ? ' error' : '')}
              disabled={dest === undefined}
              aria-pressed={selected}
              title={action}
              aria-label={name + '，' + action}
              onClick={() => go(dest)}
            >
              <Icon />
              <span>
                {name}
                <small>{error ? 'Error' : english}</small>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
