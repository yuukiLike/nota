import { useState } from 'react'
import { ChevronDown, Clock3, Play, Route, Search } from 'lucide-react'
import { Modal, message, request, time } from '@nota/ui'
import { formatReminderTime, type Run } from '@nota/client'
import type { Result } from '@nota/agent/types'
import { catalog, formatCalendar, type Profile, type Trace } from '@nota/agent/catalog'
import { Tile } from './Tile.tsx'
import { ToolInfo } from './Inspector.tsx'

export function account(owner: string) {
  return { 'X-Nota-Account': encodeURIComponent(owner) }
}

export function Toolbox({
  agents,
  choose,
}: {
  agents: Profile[]
  choose: (id: string, tool: string) => void
}) {
  const [query, setQuery] = useState('')
  const [detail, show] = useState('')
  const visible = catalog.filter((t) =>
    (t.label + t.id + t.description).toLowerCase().includes(query.toLowerCase().trim()),
  )
  const entry = catalog.find((t) => t.id === detail)
  return (
    <section className="st-page">
      <div className="row spread wrap">
        <h2>已注册工具</h2>
        <label className="row st-query">
          <Search />
          <input
            type="search"
            placeholder="搜索名称或标识"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      <div className="st-cards">
        {visible.map((item) => (
          <button key={item.id} className="paper" onClick={() => show(item.id)}>
            <span className="row">
              <Tile kind={item.id} />
              <span>
                <b>{item.label}</b>
                <code>{item.id}</code>
              </span>
            </span>
            <span className="sub">{item.description}</span>
            <span className="row spread">
              <span className="tag">{item.access === 'read' ? '只读' : '需确认'}</span>
              <small>{agents.filter((a) => a.tools.includes(item.id)).length} 个 Agent 绑定</small>
            </span>
          </button>
        ))}
      </div>
      {!visible.length && <p className="empty">未找到匹配的工具</p>}
      {entry && (
        <Modal title="工具详情" close={() => show('')}>
          <div className="stack">
            <ToolInfo item={entry} />
            <h3>已绑定的 Agent</h3>
            {agents
              .filter((a) => a.tools.includes(detail))
              .map((a) => (
                <button key={a.id} className="secondary" onClick={() => choose(a.id, detail)}>
                  {a.name}
                </button>
              ))}
            {!agents.some((a) => a.tools.includes(detail)) && (
              <small>可以在画布右侧的工具权限中绑定。</small>
            )}
          </div>
        </Modal>
      )}
    </section>
  )
}

function noteTrace(name: string, input: string, result: Result): Trace {
  return {
    name,
    input,
    summary: result.summary,
    calls: result.calls,
    events: result.events.map((e) => ({
      tool: e.tool,
      detail:
        e.tool === 'search_notes'
          ? '「' + e.query + '」 · 命中 ' + e.ids.length + ' 条'
          : [
              e.title,
              e.tool === 'set_reminder' && formatReminderTime(e.remindAt) + '（上海时间）',
              e.tool === 'create_calendar_event' && formatCalendar(e.calendar),
              e.sourceIds.length ? '引用 ' + e.sourceIds.join('、') : '直接提议',
            ]
              .filter(Boolean)
              .join(' · '),
    })),
  }
}

export function Steps({ trace }: { trace: Trace }) {
  return (
    <div className="st-steps">
      <small>
        {trace.name} · {trace.error ? '运行中止' : trace.calls + ' 轮调用'}
      </small>
      {trace.events.map((e, i) => (
        <div key={i} className="st-step">
          <Tile kind={e.tool} small />
          <div>
            <code>{e.tool}</code>
            <p>{e.detail}</p>
          </div>
        </div>
      ))}
      <p className={trace.error ? 'bad' : 'good'}>{trace.summary}</p>
    </div>
  )
}

export function History({ runs, trials }: { runs: Run[]; trials: Trace[] }) {
  return (
    <section className="st-page">
      <h2>最近运行</h2>
      {[
        ...trials.map((trace) => ({ trace, label: '本页试运行' })),
        ...runs.map((r) => ({
          label: time(r.created),
          trace: r.result
            ? noteTrace(r.agent_name ?? '便签助手', r.input, r.result)
            : {
                input: r.input,
                name: r.agent_name ?? '便签助手',
                calls: 0,
                events: [],
                summary: r.failure ?? '正在处理',
                error: !!r.failure,
              },
        })),
      ].map(({ trace, label }, i) => (
        <details key={i} className="paper st-log">
          <summary>
            <Clock3 />
            <span>{trace.input || '语音便签'}</span>
            <small>{label}</small>
            <ChevronDown />
          </summary>
          <Steps trace={trace} />
        </details>
      ))}
      {!trials.length && !runs.length && (
        <p className="empty">还没有运行记录。可在画布中选择 Agent 试运行。</p>
      )}
    </section>
  )
}

export function Trial({
  agent,
  owner,
  close,
  record,
  showPath,
}: {
  agent: Profile
  owner: string
  close: () => void
  record: (trace: Trace) => void
  showPath: () => void
}) {
  const words = agent.id === 'vocabulary'
  const samples = words
    ? [
        ['提取新词', '今天用 Codex 开发 Nota。', '今天用扣得克斯开发诺塔。'],
        ['只改数量', '最后要 8 束。', '最后要 18 束。'],
      ]
    : [
        [
          '查后拟建',
          '按北辰试单最后定的数量，帮我建一条联系仓库备货的待办。',
          '北辰试单先做 30 套，改成 12 套。',
        ],
        ['只记录', '明天要去取快递，先别建待办，只记一下。', ''],
        ['只查询', '北辰试单最后定了多少套？', '北辰试单先做 30 套，改成 17 套。'],
        ['直接拟建', '明天要去吉林卖西红柿，需要买机票。', ''],
        ['会议提醒', '提醒我明天晚上10点和合伙人开会。', ''],
        ['个人日程', '下周三下午三点约张总吃饭，提前一天提醒我。', ''],
      ]
  const [input, setInput] = useState(samples[0][1])
  const [history, setHistory] = useState(samples[0][2])
  const [trace, show] = useState<Trace>()
  const [busy, setBusy] = useState(false)
  async function trial() {
    show(undefined)
    setBusy(true)
    let next: Trace
    try {
      const result = await request<(Result | Trace) & { path: string[] }>(
        'studio/test',
        { agent, input, history },
        { headers: account(owner) },
      )
      next = 'name' in result ? result : { ...noteTrace(agent.name, input, result), path: result.path }
    } catch (e) {
      next = { name: agent.name, input, summary: message(e), error: true, events: [], calls: 0 }
    } finally {
      setBusy(false)
    }
    record(next)
    show(next)
  }
  return (
    <Modal title={'试运行 · ' + agent.name} close={close}>
      <div className="stack st-trial">
        <p className="sub">试运行使用本机规则和模拟数据，不读写个人记录、不发送通知、不占用额度。</p>
        <div className="st-presets">
          {samples.map(([title, text, source]) => (
            <button
              key={title}
              disabled={busy}
              aria-pressed={text === input && source === history}
              onClick={() => {
                setInput(text)
                setHistory(source)
                show(undefined)
              }}
            >
              {title}
            </button>
          ))}
        </div>
        <label>
          {words ? '修正后' : '测试输入'}
          <textarea
            rows={2}
            maxLength={2000}
            value={input}
            disabled={busy}
            onChange={(e) => {
              setInput(e.target.value)
              show(undefined)
            }}
          />
        </label>
        <label>
          {words ? '原始转写' : '模拟历史'}
          <textarea
            rows={2}
            maxLength={2000}
            value={history}
            disabled={busy}
            onChange={(e) => {
              setHistory(e.target.value)
              show(undefined)
            }}
          />
        </label>
        <button
          className="primary"
          onClick={trial}
          disabled={busy || !input.trim() || (words && !history.trim())}
        >
          <Play />
          {busy ? '正在运行…' : '运行测试'}
        </button>
        {trace && <Steps trace={trace} />}
        {trace?.path?.length ? (
          <button className="secondary" onClick={showPath}>
            <Route />
            在画布查看路径
          </button>
        ) : null}
      </div>
    </Modal>
  )
}
