import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Workflow,
  Smartphone,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  Circle,
  Clock3,
  FileText,
  ListTodo,
  MessageCircleQuestion,
  Search,
  AudioLines,
  SquareCheckBig,
  UserRound,
  NotebookPen,
  CornerDownLeft,
  LogOut,
  LoaderCircle,
} from 'lucide-react'
import { Brand, Modal, Failure, request, message, time } from '@nota/ui'
import type { Run, State } from '../../packages/client/index.ts'
import Landscape from './Landscape.tsx'
import Devices, { CompareVoice, type Voice } from './Devices.tsx'
import Composer from './Composer.tsx'
import '@nota/ui/style.css'
import './web.css'
import { inStudio } from './studio/views.ts'

const loadStudio = () => import('./studio/Studio.tsx')
const Studio = React.lazy(loadStudio)
const prepareStudio = () => void loadStudio().catch(() => {})

type Config = {
  localAsr: boolean
  processing: string
  mobileUrl?: string
  signedIn: boolean
  demo: string[]
  model: string
  asr: boolean
}
const examples = [
  { icon: NotebookPen, label: '记个想法', text: '北辰试单先做 30 套，改成 12 套。只记一下。' },
  { icon: MessageCircleQuestion, label: '查询历史', text: '北辰试单最后几套？别建待办。' },
  { icon: ListTodo, label: '创建待办', text: '帮我建一条明天下午三点给小林回电话的待办。' },
]
function status(r: Run) {
  if (r.state === 'failed') return '处理失败'
  if (r.state !== 'ready') return '处理中'
  if (r.proposal === 'pending') return '待确认'
  if (!r.verified) return '待核对'
  if (r.proposal)
    return ({ confirmed: '已创建', cancelled: '已放弃', expired: '已过期' } as Record<string, string>)[
      r.proposal
    ]
  return r.result?.events.length ? '查询' : '便签'
}
function RunItem({
  r,
  act,
  retry,
  voiceOwner,
}: {
  voiceOwner?: string
  r: Run
  act: (route: string) => void
  retry: (v: string) => void
}) {
  const [open, setOpen] = useState(false)
  const pending = r.proposal === 'pending'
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
  return (
    <article className="paper note">
      <button className="note-main" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="tile">
          <Icon className={loading ? 'spin' : ''} />
        </span>
        <span className="note-text">
          <small>{time(r.created)}</small>
          <strong>{summary}</strong>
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
                if (window.confirm('永久删除这条便签的录音？文字、引用和待办会保留。')) act('audio')
              }}
            >
              删除这段录音
            </button>
          )}
        </div>
      )}
      {(open || (r.audio && !r.verified) || r.failure) && (
        <div className="inset">
          <small>原话</small>
          <p>{r.input || '等待转写'}</p>
        </div>
      )}
      {r.result?.sources.map((s) => (
        <blockquote key={s.id}>
          <div className="row">
            <BookOpen />
            引用原话
          </div>
          {s.text}
        </blockquote>
      ))}
      {open && r.result && (
        <div className="inset sub">
          {r.result.events.map((e, i) => (
            <p className="trace" key={i}>
              {e.tool === 'search_notes'
                ? '检索「' + e.query + '」 · 命中 ' + e.ids.length + ' 条'
                : '提议创建 · ' + e.title}
            </p>
          ))}
          <small>
            记录 {r.id.slice(0, 8)} · {r.result.calls} 轮处理
          </small>
        </div>
      )}
      {r.failure && (
        <div className="actions bad row spread">
          {r.failure} · 已退还额度{' '}
          <button className="secondary" onClick={() => retry(r.input)}>
            重新填写
          </button>
        </div>
      )}
      {!r.verified && r.state === 'ready' && (
        <div className="actions row wrap">
          <button className="secondary" onClick={() => act('verify')}>
            原话无误
          </button>
          {voiceOwner && r.audio && <CompareVoice owner={voiceOwner} runId={r.id} />}
          <small>核对后可用作历史依据</small>
        </div>
      )}
      {pending && (
        <div className="actions row wrap">
          <button className="primary" disabled={!r.verified} onClick={() => act('confirm')}>
            <Check />
            确认创建
          </button>
          <button className="secondary" onClick={() => act('cancel')}>
            放弃
          </button>
          <small className="row">
            <Clock3 />
            {time(r.expires!)} 前有效
          </small>
        </div>
      )}
    </article>
  )
}

function App() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const change = () => setHash(location.hash)
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  const [config, setConfig] = useState<Config>()
  const [data, setData] = useState<State>()
  const [error, setError] = useState('')
  const [devices, setDevices] = useState(false)
  const [voice, setVoice] = useState<Voice>()
  useEffect(() => {
    setVoice(undefined)
    if (!data || config?.demo.length) return
    let active = true
    request<Voice>('voice', undefined, { headers: { 'X-Nota-Account': encodeURIComponent(data.owner) } })
      .then((v) => {
        if (active) setVoice(v)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [data?.owner])
  const [profile, setProfile] = useState(false)
  const [page, setPage] = useState('notes')
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [loginForm, setLoginForm] = useState(false)
  const refresh = async () => {
    const next = await request<State>('state')
    if (data && next.owner !== data.owner) {
      setDraft('')
      setDevices(false)
      setProfile(false)
    }
    setData(next)
  }
  async function login(id: string, password = '') {
    await request('session', { id, password })
    setDraft('')
    setFilter('all')
    setQuery('')
    setPage('notes')
    setProfile(false)
    setLoginForm(false)
    await refresh()
  }
  async function perform(task: () => Promise<void>) {
    setError('')
    try {
      await task()
    } catch (e) {
      if (e instanceof Failure && e.status === 401 && data) {
        setData(undefined)
        setDevices(false)
        setLoginForm(true)
        setProfile(false)
      }
      setError(message(e))
    }
  }
  useEffect(() => {
    perform(async () => {
      const config = await request<Config>('config')
      setConfig(config)
      if (config.signedIn) await refresh()
      else if (config.demo.length) await login(config.demo[0])
      else setLoginForm(true)
    })
  }, [])
  useEffect(() => {
    if (!data) return
    const waiting = data.runs.some((r) => r.state === 'running' || r.state === 'queued')
    const timer = setTimeout(() => perform(refresh), waiting ? 500 : 30000)
    const focus = () => perform(refresh)
    window.addEventListener('focus', focus)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', focus)
    }
  }, [data])
  const alert = error && (
    <div role="alert" className="error">
      {error}
    </div>
  )
  if (loginForm)
    return (
      <main className="signin paper stack">
        <Brand />
        <h2>登录我的便签</h2>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            const fields = new FormData(e.currentTarget)
            perform(() => login(String(fields.get('user')), String(fields.get('password'))))
          }}
        >
          <input name="user" autoComplete="username" required placeholder="账号" />
          <input
            name="password"
            autoComplete="current-password"
            required
            type="password"
            placeholder="密码"
          />
          <button className="primary">登录</button>
        </form>
        {alert}
      </main>
    )
  if (!data || !config) return <p className="loading">{error || '正在打开 Nota…'}</p>
  const studio = inStudio(hash)
  const tasks = page === 'todos'
  const openTodos = data.todos.filter((t) => !t.done).length
  const notes = data.runs.filter((r) => {
    if (filter === 'pending' && r.proposal !== 'pending' && (r.verified || r.state !== 'ready'))
      return false
    if (filter === 'audio' && !r.audio) return false
    return (r.input + ' ' + (r.result?.summary || '')).toLowerCase().includes(query.toLowerCase())
  })
  const fill = (v: string) => {
    setDraft(v)
    document.getElementById('draft')?.focus()
  }
  const update = (url: string, body = {}, method = 'POST') =>
    perform(async () => {
      await request(url, body, { method, headers: { 'X-Nota-Account': encodeURIComponent(data.owner) } })
      await refresh()
    })
  return (
    <>
      {studio && (
        <React.Suspense fallback={<p className="loading">正在打开工作台…</p>}>
          <Studio key={data.owner} hash={hash} state={data} model={config.model} />
        </React.Suspense>
      )}
      <header hidden={studio}>
        <div className="top">
          <Brand />
          <nav>
            <button className={!tasks ? 'active' : ''} onClick={() => setPage('notes')}>
              <FileText />
              便签
            </button>
            <button className={tasks ? 'active' : ''} onClick={() => setPage('todos')}>
              <SquareCheckBig />
              待办{openTodos > 0 && <span>{openTodos}</span>}
            </button>
            <button
              aria-label="工作台"
              onPointerEnter={prepareStudio}
              onFocus={prepareStudio}
              onClick={() => (location.hash = 'studio')}
            >
              <Workflow />
              <div className="desktop">工作台</div>
            </button>
          </nav>
          <button className="account" onClick={() => setProfile(true)} aria-label="账户设置">
            <span className="avatar">{data.owner[0]}</span>
            <span className="desktop">{data.owner}</span>
            <ChevronDown className="desktop" />
          </button>
        </div>
      </header>
      <main className="notebook" hidden={studio}>
        <div className="hero">
          <div>
            <div className="date">
              {new Date().toLocaleDateString('zh-CN', {
                month: 'long',
                day: 'numeric',
                weekday: 'long',
              })}
            </div>
            <h1>{tasks ? '我的待办' : '随手记'}</h1>
          </div>
          <Landscape />
        </div>
        {alert}
        <div hidden={tasks}>
          <Composer
            key={data.owner}
            openDevices={() => setDevices(true)}
            asr={config.asr}
            localAsr={config.localAsr}
            processing={config.processing}
            owner={data.owner}
            used={data.used}
            draft={draft}
            setDraft={setDraft}
            onSent={async () => {
              setFilter('all')
              setQuery('')
              await refresh()
            }}
          />
          {!data.runs.length ? (
            <section className="examples">
              <h2>试试这样说</h2>
              <div className="paper">
                {examples.map(({ label, text, icon: Icon }) => (
                  <button key={label} className="example" onClick={() => fill(text)}>
                    <span className="tile">
                      <Icon />
                    </span>
                    <span className="copy">
                      <strong>{label}</strong>
                      <span>{text}</span>
                    </span>
                    <CornerDownLeft className="enter" />
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <>
              <div className="section-top row spread wrap">
                <h2>最近记录</h2>
                <div className="row">
                  <label className="row search">
                    <Search />
                    <input
                      type="search"
                      placeholder="搜索便签"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                  <select
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    aria-label="筛选记录"
                  >
                    <option value="all">全部</option>
                    <option value="pending">待处理</option>
                    <option value="audio">录音</option>
                  </select>
                </div>
              </div>
              <div className="stack">
                {notes.map((r) => (
                  <RunItem
                    r={r}
                    key={r.id}
                    retry={fill}
                    voiceOwner={voice?.enabled && voice.enrolled ? data.owner : undefined}
                    act={(route) =>
                      update(
                        'nota/runs/' + r.id + '/' + route,
                        {},
                        route === 'audio' ? 'DELETE' : 'POST',
                      )
                    }
                  />
                ))}
                {!notes.length && <p className="empty">没有符合条件的记录</p>}
              </div>
            </>
          )}
        </div>
        {tasks && (
          <section className="paper todos">
            {!data.todos.length ? (
              <div className="empty stack">
                <SquareCheckBig />
                <h2>还没有待办</h2>
                <p>在便签中提出请求，确认后就能在这里勾选。</p>
                <button
                  className="secondary"
                  onClick={() => {
                    setPage('notes')
                    fill(examples[2].text)
                  }}
                >
                  试写一条待办
                  <ChevronRight />
                </button>
              </div>
            ) : (
              [...data.todos]
                .sort((a, b) => Number(a.done) - Number(b.done))
                .map((t) => (
                  <button
                    key={t.id}
                    className={'todo ' + (t.done ? 'complete' : '')}
                    role="checkbox"
                    aria-checked={t.done}
                    onClick={() => update('nota/todos/' + t.id, { done: !t.done }, 'PATCH')}
                  >
                    {t.done ? <CheckCircle2 /> : <Circle />}
                    <span>{t.title}</span>
                    <small>{time(t.created)}</small>
                  </button>
                ))
            )}
          </section>
        )}
        <footer className="row">
          <span className="dot" />
          {config.model} {config.demo.length > 0 ? ' · 本地体验' : ''}
        </footer>
      </main>
      {devices && (
        <Devices
          key={data.owner}
          owner={data.owner}
          demo={!!config.demo.length}
          mobileUrl={config.mobileUrl}
          close={() => {
            setDevices(false)
            void perform(refresh)
          }}
          updateVoice={setVoice}
        />
      )}
      {profile && (
        <Modal title="账户设置" close={() => setProfile(false)}>
          <div className="stack">
            <div className="row spread">
              <span className="row">
                <UserRound />
                {data.owner}
              </span>
              <span className="tag ok">Free</span>
            </div>
            <p className="sub">
              今天已使用 {data.used} / 10 次，上海时间零点恢复。查看记录和确认待办不消耗额度。
            </p>
            <p className="sub">
              当前使用{config.model}。
              {config.demo.length
                ? '体验账号仅供本机演示，切换账号可查看数据隔离。'
                : config.model === '离线规则'
                  ? '当前使用本机规则。'
                  : '提交的内容会交给已配置的模型处理。'}
            </p>
            <button
              className="secondary"
              onClick={() => {
                setProfile(false)
                setDevices(true)
              }}
            >
              <Smartphone />
              设备与声纹
            </button>
            {config.demo.length ? (
              config.demo
                .filter((name) => name !== data.owner)
                .map((name) => (
                  <button className="secondary" key={name} onClick={() => perform(() => login(name))}>
                    切换到{name}
                  </button>
                ))
            ) : (
              <button
                className="secondary"
                onClick={() =>
                  perform(async () => {
                    await request('session', undefined, { method: 'DELETE' })
                    setData(undefined)
                    setProfile(false)
                    setLoginForm(true)
                  })
                }
              >
                <LogOut />
                退出登录
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
