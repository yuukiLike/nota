import { useEffect, useState } from 'react'
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileText,
  ListTodo,
  Search,
  AudioLines,
  Star,
  LoaderCircle,
  MessagesSquare,
} from 'lucide-react'
import { time, request, message } from '@nota/ui'
import { citationTitle, formatReminderTime, type Run, type State } from '@nota/client'
import { canSaveApple } from '@nota/client/apple'
import { CompareVoice } from './Devices.tsx'
import { CalendarTime, ReminderTime, reminderHint } from './Reminder.tsx'

export type RunAction = (
  run: Run,
  action: 'audio' | 'verify' | 'cancel' | 'confirm' | 'calendar',
) => Promise<void>

function status(r: Run) {
  if (r.state === 'failed') return '处理失败'
  if (r.state !== 'ready') return '处理中'
  if (r.proposal === 'pending') return '待确认'
  if (!r.verified && !r.proposal) return '待核对'
  if (r.proposal === 'confirmed' && r.result?.proposal?.remindAt) return '已保存'
  if (r.proposal)
    return ({ confirmed: '已创建', cancelled: '已放弃', expired: '已过期' } as Record<string, string>)[
      r.proposal
    ]
  if (r.result?.kind === 'answer') return '回答'
  return r.result?.events.length ? '查询' : '便签'
}
export function RunItem({
  r,
  data,
  act,
  retry,
  voiceOwner,
  star,
}: {
  voiceOwner?: string
  star?: { active: boolean; toggle: () => void }
  r: Run
  data: State
  act: RunAction
  retry: (v: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState<'calendar' | 'confirm' | 'cancel'>()
  async function choose(action: 'calendar' | 'confirm' | 'cancel') {
    if (saving) return
    setSaving(action)
    try {
      await act(r, action)
    } finally {
      setSaving(undefined)
    }
  }
  const pending = r.proposal === 'pending'
  const remindAt = r.result?.proposal?.remindAt
  const calendar = r.result?.proposal?.calendar
  const macCalendar = !!calendar && data.mac
  const todo = calendar && r.proposal === 'confirmed' ? data.todos.find((item) => item.run === r.id) : undefined
  const loading = ['running', 'queued'].includes(r.state)
  const Icon = loading
    ? LoaderCircle
    : r.audio
      ? AudioLines
      : r.proposal
        ? ListTodo
        : r.result?.events.length
          ? Search
          : FileText
  const summary = r.result?.proposal?.title || r.result?.summary || r.input || '正在转写录音…'
  const inlineReply = !star && !!r.result && !r.result.proposal && summary !== r.input
  return (
    <article className="paper note">
      {star && (
        <button
          className="star icon"
          aria-label={star.active ? '取消星标' : '添加星标'}
          aria-pressed={star.active}
          onClick={star.toggle}
        >
          <Star />
        </button>
      )}
      <button className="note-main" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="tile">
          <Icon className={loading ? 'spin' : ''} />
        </span>
        <span className="note-text">
          <small>
            {time(r.created)}
            {r.source && <> · 来自 {r.source.label}</>}
          </small>
          <strong>{(star || inlineReply) && r.input ? r.input : summary}</strong>
          {star && r.result && !open && summary !== r.input && (
            <span className="answer-preview">{summary}</span>
          )}
          {calendar && <CalendarTime event={calendar} />}
          {remindAt && <ReminderTime at={remindAt} />}
        </span>
        <span
          className={
            'tag ' +
            (pending || !r.verified
              ? 'warm'
              : r.failure
                ? 'fail'
                : r.proposal === 'confirmed'
                  ? 'ok'
                  : '')
          }
        >
          {status(r)}
        </span>
        <ChevronDown className={open ? 'flipped' : ''} />
      </button>
      {r.audio && (!r.verified || open) && (
        <div className="inset">
          <audio controls preload="none" src={'/api/nota/runs/' + r.id + '/audio'} />
          {open && (r.verified || r.failure) && (
            <button
              className="soft bad"
              onClick={() => {
                if (window.confirm('永久删除这条便签的录音？文字、引用和待办会保留。')) act(r, 'audio')
              }}
            >
              删除这段录音
            </button>
          )}
        </div>
      )}
      {!star && !inlineReply && (open || (r.audio && !r.verified) || r.failure) && (
        <div className="inset">
          <small>原话</small>
          <p>{r.input || '等待转写'}</p>
        </div>
      )}
      {(inlineReply || open) && r.result && (
        <div className="inset reply">
          <small>{r.agent_name || 'Nota'}</small>
          <p>{r.result.proposal && !pending ? r.result.proposal.title : r.result.summary}</p>
        </div>
      )}
      {(open || !star) &&
        r.result?.sources.map((s) => (
          <blockquote key={s.id}>
            <div className="row">
              <BookOpen />
              {citationTitle(r, s.id)}
            </div>
            {s.text}
          </blockquote>
        ))}
      {r.failure && (
        <div className="actions bad row spread">
          {r.failure} · 已退还额度{' '}
          <button className="secondary" onClick={() => retry(r.input)}>
            重新填写
          </button>
        </div>
      )}
      {!r.verified && r.state === 'ready' && (!r.proposal || (open && !pending)) && (
        <div className="actions row wrap">
          <button className="secondary" onClick={() => act(r, 'verify')}>
            原话无误
          </button>
          {voiceOwner && r.audio && <CompareVoice owner={voiceOwner} runId={r.id} />}
          <small>核对后可用作历史依据</small>
        </div>
      )}
      {remindAt &&
        (pending ||
          (r.proposal === 'confirmed' && (open || !star) && Date.parse(remindAt) > Date.now())) && (
          <p className="inset sub">{reminderHint}</p>
        )}
      {pending && (!r.verified || calendar) && (
        <div className="inset sub row wrap">
          <span>
            {!r.verified && '保存时一并确认录音原话。'}
            {calendar && (macCalendar
              ? '默认日历可能已共享。不会发送邀请。'
              : '日程保存在 Nota，可另存到 Apple 日历。')}
          </span>
          {!r.verified && voiceOwner && r.audio && <CompareVoice owner={voiceOwner} runId={r.id} />}
        </div>
      )}
      {pending && (
        <div className="actions row wrap">
          {macCalendar && (
            <button className="primary" disabled={!!saving} onClick={() => choose('calendar')}>
              <Check />
              {saving === 'calendar' ? '正在添加…' : '添加到 Apple 日历'}
            </button>
          )}
          <button className={macCalendar ? 'secondary' : 'primary'} disabled={!!saving} onClick={() => choose('confirm')}>
            <Check />
            {macCalendar ? '仅存 Nota' : calendar ? '确认日程' : remindAt ? '确认提醒' : '确认创建'}
          </button>
          <button className="soft" disabled={!!saving} onClick={() => choose('cancel')}>
            放弃
          </button>
          <small className="row">
            <Clock3 />
            {remindAt || calendar
              ? formatReminderTime(r.expires!) + '（上海时间）'
              : time(r.expires!)}{' '}
            前有效
          </small>
        </div>
      )}
      {todo && (
        <div className="actions row wrap">
          {saving === 'calendar' ? (
            <small role="status">正在添加到 Apple 日历…</small>
          ) : todo.apple === 'saved' ? (
            <small role="status">已添加到 Apple 日历</small>
          ) : (
            <>
              <small>{todo.apple === 'other' ? '请在原设备上核对日历写入结果' : '已存入 Nota'}</small>
              {macCalendar && canSaveApple(todo) && (
                <button className="secondary" disabled={!!saving} onClick={() => choose('calendar')}>
                  {todo.apple === 'here' ? '核对导出结果' : '添加到 Apple 日历'}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </article>
  )
}

type Page = { items: (Run & { starred: boolean })[]; more: boolean }
type Props = {
  data: State
  voiceOwner?: string
  retry: (input: string) => void
  act: RunAction
  update: (url: string, body: object, method: string) => Promise<void>
}

export function Conversations({ data, voiceOwner, retry, act, update }: Props) {
  const [query, setQuery] = useState('')
  const [filter, select] = useState('all')
  const [deviceId, setDeviceId] = useState('')
  const [cursors, paginate] = useState<string[]>([])
  const [page, setPage] = useState<Page>()
  const [error, fail] = useState('')
  const [attempt, reload] = useState(0)
  const before = cursors.at(-1)
  const filtering = !!query || filter !== 'all' || !!deviceId
  const missingDevice = deviceId && !data.sources.some((s) => (s.id ?? s.kind) === deviceId)

  useEffect(() => {
    const abort = new AbortController()
    const timer = setTimeout(
      async () => {
        try {
          const result = await request<Page>(
            'history/search',
            { query, filter, before, deviceId: deviceId || undefined },
            {
              headers: { 'X-Nota-Account': encodeURIComponent(data.owner) },
              signal: abort.signal,
            },
          )
          if (abort.signal.aborted) return
          fail('')
          if (!result.items.length && before) paginate((prev) => prev.slice(0, -1))
          else setPage(result)
        } catch (e) {
          if (!abort.signal.aborted) fail(message(e))
        }
      },
      query ? 180 : 0,
    )
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [query, filter, deviceId, data, before, attempt])

  function move(next: string[] = []) {
    paginate(next)
    setPage(undefined)
    fail('')
  }
  return (
    <section aria-label="对话记录">
      <div className="history-tools row spread wrap paper">
        <div className="row" role="group" aria-label="筛选对话">
          {Object.entries({ all: '全部', starred: '星标', audio: '录音', pending: '待处理' }).map(
            ([id, label]) => (
              <button
                key={id}
                aria-pressed={id === filter}
                onClick={() => {
                  if (id !== filter) {
                    select(id)
                    move()
                  }
                }}
              >
                {label}
              </button>
            ),
          )}
        </div>
        <select
          aria-label="来源设备"
          value={deviceId}
          onChange={(e) => {
            setDeviceId(e.target.value)
            move()
          }}
        >
          <option value="">全部设备</option>
          {missingDevice && <option value={deviceId}>已失效的设备</option>}
          {data.sources.map((source) => (
            <option key={source.id ?? source.kind} value={source.id ?? source.kind}>
              {source.label}
            </option>
          ))}
        </select>
        <label className="row search">
          <Search />
          <input
            type="search"
            aria-label="搜索对话"
            placeholder="搜索原话或回复"
            maxLength={2000}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              move()
            }}
          />
        </label>
      </div>
      {error && (
        <div role="alert" className="error row spread">
          {error}
          <button onClick={() => reload((n) => n + 1)}>重试</button>
        </div>
      )}
      {!page ? (
        !error && (
          <p className="empty" role="status">
            正在查找对话…
          </p>
        )
      ) : page.items.length ? (
        <div className="stack">
          {page.items.map((r) => (
            <RunItem
              key={r.id}
              r={r}
              retry={retry}
              voiceOwner={voiceOwner}
              data={data}
              act={act}
              star={{
                active: r.starred,
                toggle: () => void update('history/' + r.id, { starred: !r.starred }, 'PATCH'),
              }}
            />
          ))}
          {(page.more || before) && (
            <div className="row spread pages">
              <button
                className="secondary"
                disabled={!before}
                onClick={() => move(cursors.slice(0, -1))}
              >
                上一页
              </button>
              第 {cursors.length + 1} 页
              <button
                className="secondary"
                disabled={!page.more}
                onClick={() => move([...cursors, page.items.at(-1)!.id])}
              >
                下一页
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="paper empty stack">
          <MessagesSquare />
          <h2>{filtering ? '没有符合条件的对话' : '还没有对话记录'}</h2>
          {filtering ? (
            <button
              className="secondary"
              onClick={() => {
                setQuery('')
                select('all')
                setDeviceId('')
                move()
              }}
            >
              查看全部对话
            </button>
          ) : (
            <button className="secondary" onClick={() => (location.hash = 'notes')}>
              写下第一条便签 <ChevronRight />
            </button>
          )}
        </div>
      )}
    </section>
  )
}
