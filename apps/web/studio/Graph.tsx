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
import type { Profile, Trace, Workflows, Workspace } from '../../../packages/agent/catalog.ts'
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
          <b>便签与待办</b>
        </span>
        <small>{note.tools.includes('create_todo') ? '待办需本人确认' : '已关闭拟建待办'}</small>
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
            LangChain · 工具调用
          </h3>
          <p>
            用同一份定义告诉模型工具需要哪些参数，并校验实际调用。比如「检索原话」只接收关键词，账号由
            Nota 提供。
          </p>
        </section>
        <section>
          <h3>
            <GitBranch />
            LangGraph · 执行流程
          </h3>
          <p>
            根据上一步的结果选择下一步。查到原话后，助手可以再次判断，直接回答或拟建待办。每次任务独立保存本轮的消息、引用和调用次数。
          </p>
          <p>画布从已编译的图读取节点和连线。试运行时，只记录本次走过的节点顺序用于回放。</p>
        </section>
        <section>
          <h3>
            <ShieldCheck />
            Nota · 业务规则
          </h3>
          <p>
            工具权限、引用核验和词库纠错规则由 Nota 决定。待办和新词仍需本人确认，审核状态保存在
            PostgreSQL。
          </p>
        </section>
        <p className="sub">
          当前两张图通过草稿和已收录词条协作。尚未启用跨助手自动调度、检查点恢复或 LangSmith 云端追踪。
        </p>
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
