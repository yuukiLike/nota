import { useLayoutEffect, useRef, useState } from 'react'
import {
  Boxes,
  ChevronRight,
  CircleHelp,
  GitBranch,
  Layers,
  MousePointerClick,
  Route,
  ShieldCheck,
  Workflow,
  Wrench,
} from 'lucide-react'
import { Modal } from '@nota/ui'
import type { Profile, Trace, Workflows, Workspace } from '@nota/agent/catalog'
import { Viewport } from './Viewport.tsx'
import { Execution } from './Execution.tsx'
import { Tile } from './Tile.tsx'

type Props = {
  workspace: Workspace
  selected: Profile
  model: string
  tool?: string
  select: (id: string) => void
  configure: (id: string, tool?: string) => void
  workflows: Workflows
  detail: boolean
  setDetail: (show: boolean) => void
  trial?: Trace
  tryIt: () => void
}

function Overview({
  workspace,
  selected,
  model,
  select,
  configure,
  setDetail,
  compact,
}: Props & { compact: boolean }) {
  const note = workspace.agents.find((a) => a.id === workspace.active)!
  const actions = [
    note.tools.includes('create_todo') && '待办',
    note.tools.includes('set_reminder') && '提醒',
    note.tools.includes('create_calendar_event') && '日程',
  ]
    .filter(Boolean)
    .join('、')
  const word = workspace.agents.find((a) => a.id === 'vocabulary')!
  const lookup = word.tools.includes('search_vocabulary')
  const propose = lookup && word.tools.includes('propose_word')
  const width = compact ? 354 : 780
  const height = compact ? 382 : 496
  const channels = [
    { d: 'M175 106 H282', x: 228, y: 84, text: '提交', tone: 'note' },
    { d: 'M498 106 H604', x: 551, y: 84, text: '整理', tone: 'note' },
    {
      d: 'M136 157 V285 Q136 311 162 311 H282',
      x: 213,
      y: 289,
      text: propose ? '从纠错提取' : '提取已暂停',
      tone: 'words',
      off: !propose,
    },
    { d: 'M498 311 H604', x: 551, y: 289, text: '确认收录', tone: 'words', off: !propose },
    {
      d: 'M686 362 V425 Q686 450 661 450 H83 Q58 450 58 425 V159',
      x: 386,
      y: 450,
      text: lookup ? '词库校对 · 点选建议写回草稿' : '词库校对已暂停',
      tone: 'back',
      off: !lookup,
    },
  ]
  if (compact) {
    const positions = [
      { d: 'M132 73 V83 Q132 95 120 95 H95 Q83 95 83 107 V126', x: 61, y: 90 },
      { d: 'M83 226 V273', x: 83, y: 249 },
      { d: 'M200 73 V83 Q200 95 212 95 H237 Q249 95 249 107 V126', x: 277, y: 83 },
      { d: 'M249 226 V273', x: 249, y: 249 },
      {
        d: 'M249 342 V358 Q249 368 261 368 H329 Q343 368 343 354 V54 Q343 40 329 40 H246',
        x: 165,
        y: 367,
      },
    ]
    channels.forEach((c, i) => Object.assign(c, positions[i]))
  }
  return (
    <Viewport
      width={width}
      height={height}
      legend={
        <>
          <span>
            <i />
            便签主线
          </span>
          <span>
            <i className="dash" />
            可选步骤
          </span>
        </>
      }
    >
      <svg width={width} height={height} className="st-links" aria-hidden>
        <defs>
          {['note', 'words', 'back'].map((t) => (
            <marker
              key={t}
              className={'st-line ' + t}
              id={'arrow-' + t}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0 0L10 5L0 10L2 5Z" fill="currentColor" />
            </marker>
          ))}
        </defs>
        {channels.map(({ d, tone, off }, i) => (
          <path
            key={i}
            className={'st-line ' + tone + (off ? ' off' : '')}
            d={d}
            markerEnd={'url(#arrow-' + tone + ')'}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeDasharray={tone === 'note' ? '' : '6 5'}
          />
        ))}
      </svg>
      {channels.map(({ text, x, y, tone }, i) => (
        <span key={i} className={'st-edge-title st-line ' + tone} style={{ left: x, top: y }}>
          {tone === 'back' && <MousePointerClick />}
          {text}
        </span>
      ))}
      <div className="st-node data" style={compact ? { left: 90, top: 6 } : { left: 15, top: 55 }}>
        <span className="row">
          <Tile kind="draft" />
          <b>转写草稿</b>
        </span>
        <small>语音或文字输入</small>
      </div>
      <div className="st-node data" style={compact ? { left: 7, top: 275 } : { left: 606, top: 55 }}>
        <span className="row">
          <Tile kind="output" />
          <b>便签结果</b>
        </span>
        <small>{actions ? actions + '待确认' : '已关闭全部提议'}</small>
      </div>
      <a
        className="st-node data"
        href="#vocabulary"
        style={compact ? { left: 173, top: 275 } : { left: 606, top: 260 }}
      >
        <span className="row">
          <Tile kind="dict" />
          <b>个人词库</b>
        </span>
        <small>校对只用已收录词</small>
      </a>
      {[note, word].map((agent, i) => {
        const chosen = selected.id === agent.id
        return (
          <div
            key={agent.id}
            className={'st-node assistant' + (chosen ? ' chosen' : '')}
            style={
              compact
                ? { left: 7 + 166 * i, top: 128, width: 152, height: 98 }
                : { left: 284, top: 39 + 205 * i, width: 214, height: 134 }
            }
          >
            <button className="st-node-info" aria-pressed={chosen} onClick={() => select(agent.id)}>
              <Tile kind={i ? 'vocabulary' : 'agent'} />
              <span>
                <b>{agent.name || '未命名'}</b>
                <small>{i ? '本机规则' : model}</small>
              </span>
            </button>
            <div className="st-meta">
              <button onClick={() => configure(agent.id)} title="查看工具权限">
                <Wrench />
                {agent.tools.length} 个工具
              </button>
              <button
                onClick={() => {
                  select(agent.id)
                  setDetail(true)
                }}
                aria-label={'查看' + agent.name + '的执行流程'}
              >
                看流程
                <ChevronRight />
              </button>
            </div>
          </div>
        )
      })}
    </Viewport>
  )
}

function Frameworks({ close, see }: { close: () => void; see: () => void }) {
  return (
    <Modal title="框架在这里做了什么？" close={close}>
      <div className="st-explain">
        <section>
          <h3>
            <Boxes />
            Vercel AI SDK · 工具调用
          </h3>
          <p>
            SDK 将已授权的工具和参数交给模型。模型选择工具后，Nota
            校验参数。例如「检索原话」只接收关键词，账号由服务端确定。
          </p>
        </section>
        <section>
          <h3>
            <GitBranch />
            执行路径 · 条件分支
          </h3>
          <p>
            查到原话后，助手会根据查询结果决定直接回答、继续查询，还是提议待办、提醒或日程。每次任务最多调用模型三轮。
          </p>
          <p>「全部分支」显示可选路径。「本次路径」按试运行时的实际执行顺序回放。</p>
        </section>
        <section>
          <h3>
            <ShieldCheck />
            Nota · 业务规则
          </h3>
          <p>
            待办、提醒、日程和新词都需要本人确认。提醒和日程按上海时间保存。写入个人日历前，还需要在设备上授权。
          </p>
        </section>
        <button className="primary" onClick={see}>
          <Route />
          查看当前执行流程
        </button>
      </div>
    </Modal>
  )
}

export default function Graph(props: Props) {
  const { detail, setDetail, selected, workflows, workspace, select } = props
  const [help, show] = useState(false)
  const canvas = useRef<HTMLElement>(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    const el = canvas.current!
    const update = () => setCompact(el.clientWidth < 608)
    const observer = new ResizeObserver(update)
    observer.observe(el)
    update()
    return () => observer.disconnect()
  }, [])
  const words = selected.id === 'vocabulary'
  return (
    <section className={'st-canvas' + (compact ? ' compact' : '')} ref={canvas}>
      <div className="st-map-header">
        <div className="st-modes" role="group" aria-label="画布视图">
          <button
            aria-pressed={!detail}
            onClick={() => {
              if (!words && selected.id !== workspace.active) select(workspace.active)
              setDetail(false)
            }}
          >
            <Layers />
            协作总览
          </button>
          <button aria-pressed={detail} onClick={() => setDetail(true)}>
            <Workflow />
            执行流程
          </button>
        </div>
        <button className="st-about" onClick={() => show(true)}>
          <CircleHelp />
          框架能力
        </button>
      </div>
      {detail ? (
        <Execution
          compact={compact}
          key={selected.id}
          flow={words ? workflows.vocabulary : workflows.notes}
          agent={selected}
          tool={props.tool}
          select={props.configure}
          trial={props.trial}
          tryIt={props.tryIt}
        />
      ) : (
        <Overview {...props} compact={compact} />
      )}
      {help && (
        <Frameworks
          close={() => show(false)}
          see={() => {
            show(false)
            setDetail(true)
          }}
        />
      )}
    </section>
  )
}
