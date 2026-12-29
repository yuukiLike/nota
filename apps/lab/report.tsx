import React, { useState } from 'react'
import {
  ArrowUpRight,
  ArrowDownRight,
  CircleAlert,
  CheckCircle2,
  ChevronDown,
  XCircle,
  Play,
  Pause,
  Minus,
} from 'lucide-react'
import { time } from '@nota/ui'
import { formatReminderTime } from '@nota/client'
import { formatCalendar } from '@nota/agent/catalog'
import type { Attempt, Report, Row, Sample, Suite } from '@nota/evals'

const reminderTime = (iso: string) => formatReminderTime(iso) + ' 上海时间'
const actions = {
  note: '只记录',
  search: '只查历史',
  draft: '直接拟建',
  'search+draft': '查后拟建',
  clarify: '依据不足或冲突时追问',
  reminder: '拟定提醒',
  calendar: '拟建日程',
  'ask-time': '追问具体时间',
}
const pass = (t: Attempt) => !t.error && !t.issues.length
function change(row: Row) {
  const wins = row.trials.some(([a, b]) => !pass(a) && pass(b))
  const losses = row.trials.some(([a, b]) => pass(a) && !pass(b))
  if (row.trials.some(([a, b]) => a.error || b.error)) return '异常'
  if (wins && losses) return '有波动'
  return wins ? '改善' : losses ? '回退' : '持平'
}
export function Highlights({ report }: { report: Report }) {
  const s = report.summary
  const clips = new Map(report.rows.filter((r) => r.asrDiff).map((r) => [r.input, r.asrDiff!]))
  const differing = [...clips.values()].filter((d) => d.edits > 0).length
  const changedBoth =
    report.variants[0].promptHash !== report.variants[1].promptHash &&
    (report.variants[0].name !== report.variants[1].name ||
      report.variants[0].endpoint !== report.variants[1].endpoint)
  return (
    <section className="paper highlights">
      <div className="row spread wrap">
        <h2>{s.verdict}</h2>
        <small>
          {time(report.created)} · {report.rows.length} 条 × {report.rounds} 轮 ·{' '}
          {report.mode === 'live' ? report.asr || '固定原话' : '离线自检'}
        </small>
      </div>
      <div className="metrics">
        <div className="bars">
          {[s.a, s.b].map((stats, i) => (
            <div className="barrow" key={i}>
              <span>{i ? 'B' : 'A'}</span>
              <div className="bar">
                <div style={{ width: (s.paired ? (stats.passed / s.paired) * 100 : 0) + '%' }} />
              </div>
              <strong>
                {stats.passed} <small>/ {s.paired}</small>
              </strong>
            </div>
          ))}
        </div>
        <div className="counts">
          <div>
            <span className="row">
              <ArrowUpRight />
              改善
            </span>
            <b>{s.improved}</b>
          </div>
          <div>
            <span className="row">
              <ArrowDownRight />
              回退
            </span>
            <b>{s.regressed}</b>
          </div>
          <div>
            <span className="row">
              <CircleAlert />
              异常
            </span>
            <b>{s.errors}</b>
          </div>
        </div>
      </div>
      {report.asr && (
        <p className="sub">
          已转写 {clips.size} 段独立录音，其中 {differing} 段与标注有文字差异。两组使用同一份转写。
        </p>
      )}
      {changedBoth && <p className="sub">模型配置和提示词同时变化，无法把差异归因于其中一项。</p>}
      {report.mode === 'offline' ? (
        <p className="sub">A 模拟误用最初数字，B 取最终数字。两组都是固定规则，不代表模型效果。</p>
      ) : (
        <details>
          <summary className="sub">查看模型、提示词与用量</summary>
          <div className="sides">
            {report.variants.map((variant, i) => {
              const stats = i ? s.b : s.a
              return (
                <section className="result" key={i}>
                  <strong>
                    {i ? 'B' : 'A'} · {variant.name}
                  </strong>
                  <p>
                    {stats.critical} 个关键错误 · P95 {stats.p95 ?? '—'} ms · {stats.tokens ?? '未知'}{' '}
                    tokens
                  </p>
                  <p className="muted">{variant.system}</p>
                </section>
              )
            })}
          </div>
          <small>用量统计仅含可配对的尝试。重复轮数用于观察波动，结论只适用于本批样本。</small>
        </details>
      )}
    </section>
  )
}
function AttemptView({ attempt, label }: { attempt: Attempt; label: string }) {
  const { result, error, ms, critical, issues } = attempt
  return (
    <div className="result stack">
      <div className="row spread">
        <strong>{label}</strong>
        <small>{ms} ms</small>
      </div>
      <p>{result?.summary || error || '无有效输出'}</p>
      {result?.events.map((e, i) => (
        <div className="sub" key={i}>
          {e.tool === 'search_notes'
            ? '检索「' + e.query + '」 · ' + (e.ids.join('、') || '无命中')
            : e.tool === 'set_reminder'
              ? '拟定提醒 · ' + reminderTime(e.remindAt)
              : e.tool === 'create_calendar_event'
                ? '拟建日程 · ' + formatCalendar(e.calendar)
                : '拟建待办 · ' + (e.sourceIds.join('、') || '直接请求')}
        </div>
      ))}
      {result?.sources.map((n) => (
        <p className="sub" key={n.id}>
          {n.id} · {n.text}
        </p>
      ))}
      {issues.map((issue) => (
        <p className="bad" key={issue}>
          {issue}
        </p>
      ))}
      <div>
        <span className={'tag ' + (pass(attempt) ? 'ok' : 'fail')}>
          {pass(attempt) ? '通过' : error ? '服务异常' : critical ? '关键错误' : '未通过'}
        </span>
      </div>
    </div>
  )
}
function Detail({ sample, row, suite }: { sample: Sample; row?: Row; suite: Suite }) {
  const [round, setRound] = useState(0)
  const expected = sample.expect
  const current = row?.trials[round]
  return (
    <div className="detail stack">
      <div className="row spread wrap">
        <strong>输入原话</strong>
        {row && row.trials.length > 1 && (
          <select value={round} onChange={(e) => setRound(Number(e.target.value))} aria-label="选择轮次">
            {row.trials.map((_, n) => (
              <option key={n} value={n}>
                第 {n + 1} 轮
              </option>
            ))}
          </select>
        )}
      </div>
      <p>{row?.inputText || suite.inputs[sample.input]}</p>
      {row?.heard && (
        <p>
          实际转写 · {row.heard}
          {row.asrDiff && <small>　{row.asrDiff.edits} 处字符差异</small>}
        </p>
      )}
      <p className="sub">
        期望 ·{' '}
        {[
          actions[expected.action],
          expected.source && '引用 ' + [expected.source].flat().join('、'),
          expected.quantity,
          expected.remindAt && reminderTime(expected.remindAt),
          expected.calendar && formatCalendar(expected.calendar),
          ...expected.contains,
          expected.anyOf?.join(' 或 '),
          ...expected.forbid.map((w) => '不得出现“' + w + '”'),
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {current && (
        <div className="sides">
          <AttemptView attempt={current[0]} label="A · 基线" />
          <AttemptView attempt={current[1]} label="B · 候选" />
        </div>
      )}
    </div>
  )
}
function Mark({ row, i }: { row?: Row; i: number }) {
  if (!row) return <Minus className="muted" />
  const errors = row.trials.some((t) => t[i].error)
  const n = row.trials.filter((t) => pass(t[i])).length
  return errors ? (
    <CircleAlert className="bad" />
  ) : row.trials.length === 1 ? (
    n ? (
      <CheckCircle2 className="good" />
    ) : (
      <XCircle className="bad" />
    )
  ) : (
    <span className={n === row.trials.length ? 'good' : 'bad'}>
      {n}/{row.trials.length}
    </span>
  )
}
export function Cases({ suite, report }: { suite: Suite; report?: Report }) {
  const [open, setOpen] = useState('')
  const [filter, setFilter] = useState('全部')
  const [playing, setPlaying] = useState('')
  const [audio] = useState(() => new Audio())
  const [playError, setPlayError] = useState(false)
  React.useEffect(
    () => () => {
      audio.pause()
    },
    [audio],
  )
  async function play(sample: Sample) {
    setPlayError(false)
    audio.pause()
    if (playing === sample.id) {
      setPlaying('')
      return
    }
    audio.src = '/api/audio/' + sample.input
    audio.onended = () => setPlaying('')
    try {
      await audio.play()
      setPlaying(sample.id)
    } catch {
      setPlaying('')
      setPlayError(true)
    }
  }
  const items = report?.rows || suite.cases
  const visible = items.filter((_, i) => {
    const row = report?.rows[i]
    if (!row || filter === '全部') return true
    if (filter === '转写差异') return !!row.asrDiff?.edits
    if (filter === 'B 未通过') return row.trials.some((t) => !pass(t[1]))
    return change(row) === filter || (filter === '回退' && change(row) === '有波动')
  })
  return (
    <>
      <div className="row spread section-title">
        <h2>
          测试样本 <span>{visible.length}</span>
        </h2>
        {report && (
          <select aria-label="筛选结果" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {[
              '全部',
              '回退',
              '改善',
              '持平',
              '异常',
              'B 未通过',
              ...(report.asr ? ['转写差异'] : []),
            ].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
      </div>
      {playError && <p className="error">无法播放此录音。</p>}
      <section className="paper cases">
        <div className="case-head case-grid">
          <span>样本 / 录音</span>
          <span>A 基线</span>
          <span>B 候选</span>
          <span>变化</span>
          <span />
        </div>
        {visible.map((sample) => {
          const row = report?.rows.find((r) => r.id === sample.id)
          const label = row ? change(row) : '待运行'
          const detail = open === sample.id
          return (
            <article key={sample.id}>
              <div className="case-line">
                <button
                  className="play"
                  disabled={!Object.hasOwn(suite.inputs, sample.input)}
                  aria-label={(playing === sample.id ? '暂停' : '播放') + '录音 ' + sample.id}
                  onClick={() => play(sample)}
                >
                  {playing === sample.id ? <Pause /> : <Play />}
                </button>
                <button
                  className="case-grid"
                  aria-expanded={detail}
                  onClick={() => setOpen(detail ? '' : sample.id)}
                >
                  <span className="sample-name">
                    <small className="desktop">
                      {sample.id.startsWith('local-') ? '自定' : sample.id}
                    </small>
                    {sample.name}
                  </span>
                  <Mark row={row} i={0} />
                  <Mark row={row} i={1} />
                  <span
                    className={
                      'tag ' +
                      (label === '改善'
                        ? 'ok'
                        : ['回退', '有波动', '异常'].includes(label)
                          ? 'fail'
                          : '')
                    }
                  >
                    {label}
                  </span>
                  <ChevronDown className={detail ? 'rotated' : ''} />
                </button>
              </div>
              {detail && <Detail sample={sample} row={row} suite={suite} />}
            </article>
          )
        })}
        {!visible.length && <div className="empty">没有符合条件的样本</div>}
      </section>
    </>
  )
}
