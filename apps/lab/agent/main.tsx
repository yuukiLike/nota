import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  CircleCheck,
  CircleStop,
  Crosshair,
  Database,
  FileCheck2,
  FileSearch,
  Layers,
  ListChecks,
  MessagesSquare,
  Pause,
  PencilLine,
  Play,
  RotateCcw,
  ShieldCheck,
  SquareTerminal,
  UserRound,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { noteTools } from '../../../packages/agent/catalog.ts'
import { examples, record, type Step, type Kind, type Exercise } from './trace.ts'
import { Modal, Reader, Source } from './Source.tsx'
import './style.css'

const icons: Record<Kind, LucideIcon> = {
  start: MessagesSquare,
  model: Bot,
  check: ShieldCheck,
  search: Database,
  append: RotateCcw,
  verify: FileSearch,
  proposal: ListChecks,
  answer: CircleCheck,
  error: CircleStop,
}

function Path({ steps, index, go }: { steps: Step[]; index: number; go: (n: number) => void }) {
  const current = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const node = current.current!
    const wrapper = node.parentElement!
    const reveal = () => {
      wrapper.scrollLeft = node.offsetLeft - (wrapper.clientWidth - node.offsetWidth) / 2
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(wrapper)
    return () => observer.disconnect()
  }, [steps, index])
  return (
    <nav className="flow" aria-label="执行路径">
      <div className="track">
        {steps.map(({ kind, label }, i) => {
          const Icon = icons[kind]
          return (
            <button
              key={i}
              className={'node ' + kind + (i < index ? ' done' : '')}
              ref={i === index ? current : undefined}
              aria-current={i === index ? 'step' : undefined}
              aria-label={'第 ' + (i + 1) + ' 步 ' + label}
              onClick={() => go(i)}
            >
              <span className="tile">
                <Icon />
                {i < index && (
                  <span className="tick">
                    <Check />
                  </span>
                )}
              </span>
              {label}
              {i < steps.length - 1 && <span className="link" />}
            </button>
          )
        })}
      </div>
    </nav>
  )
}

function Form({
  setup,
  close,
  run,
}: {
  setup: Exercise
  close: () => void
  run: (s: Exercise) => void
}) {
  const [draft, set] = useState(setup)
  const patch = (change: Partial<Exercise>) => set({ ...draft, ...change })
  return (
    <Modal label="编辑输入" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          run(draft)
        }}
      >
        <label>
          用户消息
          <textarea
            rows={2}
            maxLength={400}
            value={draft.input}
            required
            onChange={(e) => patch({ input: e.target.value })}
          />
        </label>
        <label>
          历史原话 <span>每行一条，可以留空</span>
          <textarea
            rows={3}
            value={draft.history}
            maxLength={1800}
            onChange={(e) => patch({ history: e.target.value })}
          />
        </label>
        <fieldset>
          <legend>允许的工具</legend>
          {noteTools.map(({ id, label }) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={draft.tools.includes(id)}
                onChange={(e) =>
                  patch({
                    tools: e.target.checked ? [...draft.tools, id] : draft.tools.filter((t) => t !== id),
                  })
                }
              />
              {label}
            </label>
          ))}
        </fieldset>
        <label className="limits">
          模型调用上限
          <select value={draft.rounds} onChange={(e) => patch({ rounds: Number(e.target.value) })}>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n} 轮
              </option>
            ))}
          </select>
        </label>
        <p className="tip">
          本地规则用“查”“最后几套”“待办”等关键词模拟模型。输入只在当前页面使用，不联网、不保存。
        </p>
        <footer>
          <button type="button" className="outline-btn" onClick={close}>
            取消
          </button>
          <button className="primary" disabled={!draft.input.trim()}>
            <Play />
            运行示例
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function Help({ close, read }: { close: () => void; read: () => void }) {
  return (
    <Modal label="从第一轮开始" close={close}>
      <div className="guide">
        <p>
          你正在运行 Nota 迁移前的 <code>runAgent()</code>
          。它重复做三件事，问模型、执行工具、把结果交回模型，直到得到答案或待办提议。
        </p>
        <h3>01　看一次循环</h3>
        <p>
          点「下一步」跟着高亮读代码。到「写回消息」时，打开「消息列表」，看看哪两条新消息让模型知道了数量。点代码行号可以查看中文讲解。
        </p>
        <h3>02　改一条证据</h3>
        <p>
          选「先查原话，再拟建待办」，点「编辑输入」，把原话的 12 套改成 17
          套。问题保持不变，预测一下最后的待办标题。
        </p>
        <h3>03　让程序主动停下</h3>
        <p>
          把模型调用上限改成 1 轮再试一次。检索成功了，为什么没有待办？对照第 68、101 和 114 行寻找答案。
        </p>
        <p className="tip">
          原文件来自 fd41bc7 的 packages/agent/index.ts。119 行包含类型和导出，核心函数在第 54–115
          行。演示使用本地规则和示例历史，不调用云端模型或账户数据库。
        </p>
        <footer>
          <button className="outline-btn" onClick={read}>
            <BookOpen />
            从第 1 行读起
          </button>
          <button className="primary" onClick={close}>
            开始学习
            <ArrowRight />
          </button>
        </footer>
      </div>
    </Modal>
  )
}

const roles: Record<string, LucideIcon> = {
  system: SquareTerminal,
  user: UserRound,
  assistant: Bot,
  tool: Wrench,
  待确认: FileCheck2,
}

function Data({ step }: { step: Step }) {
  const [view, set] = useState(0)
  const payload = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const container = payload.current!
    container.scrollTop = view === 1 && step.messages.length > 2 ? container.scrollHeight : 0
  }, [step, view])
  const rows =
    view === 0
      ? step.rows
      : step.messages.map((m) => [
          m.role,
          m.tool_calls
            ? m.tool_calls.map((c) => c.function.name + '(' + c.function.arguments + ')').join('\n')
            : (m.content ?? ''),
        ])
  return (
    <div className="data">
      <div className="views" role="group" aria-label="数据视图">
        {['本步数据', '消息列表', 'JSON'].map((name, i) => (
          <button key={name} onClick={() => set(i)} aria-pressed={i === view}>
            {name}
            {i === 1 && <span>{step.messages.length}</span>}
          </button>
        ))}
      </div>
      <div ref={payload} className="payload" tabIndex={0}>
        {view === 2 ? (
          <pre>{JSON.stringify(step.data, null, 2)}</pre>
        ) : (
          rows.map(([label, content], i) => {
            const Icon = roles[label]
            return (
              <div key={i} className="fact">
                <div className={'field ' + label}>
                  {Icon && <Icon />}
                  {label}
                </div>
                <p>{content}</p>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

const two = (n: number) => String(n).padStart(2, '0')
type Overlay = 'help' | 'edit' | number | null

function linkedLine() {
  const line = Number(/^#L(\d+)$/.exec(location.hash)?.[1])
  return line >= 1 && line <= 119 ? line : null
}

function App({ initial }: { initial: Step[] }) {
  const [steps, show] = useState(initial)
  const [index, jump] = useState(0)
  const [playing, play] = useState(false)
  const [scene, setScene] = useState(0)
  const [setup, setSetup] = useState(examples[0].setup)
  const [overlay, open] = useState<Overlay>(linkedLine)
  const [follow, reveal] = useState(0)
  const code = useRef<HTMLDivElement>(null)
  const step = steps[index]
  const last = index === steps.length - 1

  function go(i: number) {
    play(false)
    jump(i)
    reveal((n) => n + 1)
  }
  function popup(which: Overlay) {
    play(false)
    open(which)
  }
  useEffect(() => {
    const visit = () => popup(linkedLine())
    window.addEventListener('hashchange', visit)
    return () => window.removeEventListener('hashchange', visit)
  }, [])
  async function run(exercise: Exercise, id = -1) {
    play(false)
    const next = await record(exercise)
    setScene(id)
    setSetup(exercise)
    show(next)
    go(0)
    open(null)
  }
  function autoplay() {
    if (last) jump(0)
    play(!playing)
  }
  useEffect(() => {
    if (!playing) return
    if (last) return play(false)
    const timer = setTimeout(() => jump(index + 1), 4500)
    return () => clearTimeout(timer)
  }, [playing, index, last])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        overlay !== null ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        (e.target as Element).closest('select,input,textarea')
      )
        return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        go(e.key === 'ArrowLeft' ? Math.max(index - 1, 0) : Math.min(index + 1, steps.length - 1))
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <>
      <header>
        <div className="wrap brandbar">
          <img alt="" src={new URL('./mark.svg', import.meta.url).href} width="32" height="32" />
          <b>Nota</b>
          <span className="slash">/</span>
          <span className="course">Agent 入门</span>
          <div className="spacer" />
          <span className="offline" title="用本地规则模拟模型，不联网，不写入数据库">
            本地模拟
          </span>
          <span className="vline" />
          <button className="tool" onClick={() => popup('help')}>
            <BookOpen />
            学习指南
          </button>
        </div>
      </header>
      <main className="wrap">
        <div className="intro">
          <h1>119 行代码，读懂 Agent</h1>
          <div className="scenes">
            <label className="pick">
              <Layers />
              <select
                aria-label="运行场景"
                value={scene}
                onFocus={() => play(false)}
                onChange={(e) => {
                  const id = Number(e.target.value)
                  run(examples[id].setup, id)
                }}
              >
                {scene < 0 && (
                  <option disabled value="-1">
                    自定义输入
                  </option>
                )}
                {examples.map(({ name }, i) => (
                  <option value={i} key={name}>
                    {name}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </label>
            <button className="outline-btn" onClick={() => popup('edit')}>
              <PencilLine />
              编辑输入
            </button>
          </div>
        </div>
        <Path steps={steps} index={index} go={go} />
        <div className="workspace">
          <section className="detail" aria-label="步骤解读">
            <div className="transport">
              <span className="count">
                步骤 <b>{two(index + 1)}</b>
                <span>/</span>
                {two(steps.length)}
              </span>
              <div className="spacer" />
              <button className="icon" onClick={() => go(0)} title="回到第一步" aria-label="回到第一步">
                <RotateCcw />
              </button>
              <button className="auto" aria-pressed={playing} onClick={autoplay}>
                {playing ? <Pause /> : <Play />}
                {playing ? '暂停播放' : '自动播放'}
              </button>
            </div>
            <div className="explain" aria-live="polite">
              <h2>{step.title}</h2>
              <p>
                {step.text.split('`').map((text, i) => (i % 2 ? <code key={i}>{text}</code> : text))}
              </p>
            </div>
            <Data key={JSON.stringify(setup)} step={step} />
            <div className="controls">
              <button className="outline-btn" onClick={() => go(index - 1)} disabled={!index}>
                <ArrowLeft />
                上一步
              </button>
              <button className="primary" onClick={() => go(last ? 0 : index + 1)}>
                {last ? (
                  <>
                    从头回看
                    <RotateCcw />
                  </>
                ) : (
                  <>
                    下一步
                    <ArrowRight />
                  </>
                )}
              </button>
            </div>
          </section>
          <div ref={code} className="editor">
            <Source range={step.lines} follow={follow} read={popup} />
          </div>
        </div>
        <div className="status">
          <span>
            模型调用{' '}
            <b>
              {step.calls} / {setup.rounds}
            </b>
          </span>
          <span className="keyboard">
            用 <kbd>←</kbd> <kbd>→</kbd> 切换步骤
          </span>
          <div className="spacer" />
          <button
            onClick={() => {
              go(index)
              code.current?.scrollIntoView({ block: 'nearest' })
            }}
          >
            <Crosshair />
            定位第 {step.lines[0] === step.lines[1] ? step.lines[0] : step.lines.join('–')} 行
          </button>
        </div>
      </main>
      {overlay === 'edit' && <Form setup={setup} close={() => open(null)} run={run} />}
      {overlay === 'help' && <Help close={() => open(null)} read={() => popup(1)} />}
      {typeof overlay === 'number' && (
        <Reader
          key={overlay}
          initial={overlay}
          close={() => {
            history.replaceState(null, '', location.pathname + location.search)
            open(null)
          }}
        />
      )}
    </>
  )
}

record(examples[0].setup).then((initial) => {
  createRoot(document.getElementById('root')!).render(<App initial={initial} />)
})
