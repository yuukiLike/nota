import React, { useEffect, useReducer, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Workflow,
  Smartphone,
  MessagesSquare,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  ListTodo,
  Bell,
  CalendarDays,
  MessageCircleQuestion,
  SquareCheckBig,
  UserRound,
  NotebookPen,
  CornerDownLeft,
  LogOut,
} from 'lucide-react'
import { Brand, Modal, Failure, request, message } from '@nota/ui'
import type { State, Todo } from '@nota/client'
import { Conversations, RunItem, type RunAction } from './Conversations.tsx'
import { reminderHint } from './Reminder.tsx'
import { TodoItem } from './TodoItem.tsx'
import Devices, { type Voice } from './Devices.tsx'
import Composer from './Composer.tsx'
import '@nota/ui/style.css'
import './web.css'
import './sketch/paper.css'
import { inStudio } from '@nota/studio/routes'

const Cover = React.lazy(() => import('./sketch/Cover.tsx'))
const loadStudio = () => import('@nota/studio')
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
  { icon: ListTodo, label: '创建待办', text: '明天要去吉林卖西红柿，需要买机票。' },
  { icon: Bell, label: '设置提醒', text: '提醒我明天晚上10点和合伙人开会。' },
  { icon: CalendarDays, label: '创建日程', text: '下周三下午三点约张总吃饭，提前一天提醒我。' },
]
const question = {
  icon: MessageCircleQuestion,
  label: '直接提问',
  text: '一箱西红柿 12 斤，15 箱一共多少斤？',
}
function App() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const change = () => setHash(location.hash)
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  useEffect(() => {
    const studio = inStudio(hash)
    document.title =
      'Nota · ' +
      (studio ? 'Studio' : hash === '#history' ? '对话记录' : hash === '#todos' ? '我的待办' : '随手记')
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', studio ? '#f3f6fc' : '#faf8f1')
    document
      .querySelector('link[rel="icon"]')
      ?.setAttribute('href', studio ? '/icon.svg' : '/pencil.svg')
  }, [hash])
  const [config, setConfig] = useState<Config>()
  const [data, setData] = useState<State>()
  const [error, setError] = useState('')
  const [syncError, setSyncError] = useState('')
  const [revision, refresh] = useReducer((n: number) => n + 1, 0)
  const currentOwner = useRef<string | undefined>(undefined)
  const stateRead = useRef<AbortController | undefined>(undefined)
  const sessions = useRef<BroadcastChannel | undefined>(undefined)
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
  const [draft, setDraft] = useState('')
  const [loginForm, setLoginForm] = useState(false)
  function resetWorkspace() {
    currentOwner.current = undefined
    setData(undefined)
    setDraft('')
    setDevices(false)
    setProfile(false)
    setVoice(undefined)
    setError('')
    setSyncError('')
  }
  function reloadSession() {
    // Tabs share an HttpOnly cookie. Hide old content even if the next read fails.
    stateRead.current?.abort()
    resetWorkspace()
    setLoginForm(false)
    refresh()
  }
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('nota-session')
    sessions.current = channel
    channel.onmessage = ({ data }) => {
      if (data === 'changed') reloadSession()
    }
    return () => {
      channel.close()
      sessions.current = undefined
    }
  }, [])
  async function login(id: string, password = '') {
    await request('session', { id, password })
    if (data) location.hash = 'notes'
    sessions.current?.postMessage('changed')
    reloadSession()
  }
  async function perform(task: () => Promise<void>) {
    setError('')
    try {
      await task()
    } catch (e) {
      if (currentOwner.current !== data?.owner) return
      if (e instanceof Failure && e.status === 401) {
        resetWorkspace()
        setLoginForm(true)
      }
      setError(message(e))
    }
  }
  useEffect(() => {
    perform(async () => {
      const config = await request<Config>('config')
      setConfig(config)
      if (config.signedIn) refresh()
      else if (config.demo.length) await login(config.demo[0])
      else setLoginForm(true)
    })
  }, [])
  useEffect(() => {
    if (!revision || loginForm) return
    const abort = new AbortController()
    stateRead.current = abort
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      try {
        const next = await request<State>('state', undefined, { signal: abort.signal })
        if (abort.signal.aborted) return
        if (currentOwner.current !== next.owner) resetWorkspace()
        currentOwner.current = next.owner
        setData(next)
        setSyncError('')
        const waiting = next.runs.some((r) => r.state === 'running' || r.state === 'queued')
        timer = setTimeout(refresh, waiting ? 500 : 30000)
      } catch (e) {
        if (abort.signal.aborted) return
        if (e instanceof Failure && e.status === 401) {
          resetWorkspace()
          setLoginForm(true)
        } else {
          timer = setTimeout(refresh, 5000)
        }
        setSyncError(message(e))
      }
    }
    void load()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [revision, loginForm])
  useEffect(() => {
    if (!data) return
    const events = typeof EventSource !== 'undefined' && new EventSource('/api/nota/events')
    if (events) {
      events.onmessage = ({ data }) => {
        // A fresh connection may have missed changes since the last snapshot.
        if (data === 'sync' || data === 'ready') refresh()
      }
      // Revoking a session ends its stream without a final authenticated message.
      events.onerror = () => {
        if (events.readyState === EventSource.CONNECTING) refresh()
      }
    }
    window.addEventListener('focus', refresh)
    return () => {
      if (events) events.close()
      window.removeEventListener('focus', refresh)
    }
  }, [data?.owner])
  const alert = (error || syncError) && (
    <div role="alert" className="error">
      {error || syncError}
    </div>
  )
  if (loginForm)
    return (
      <div className="personal login">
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
      </div>
    )
  if (!data || !config) return <p className="loading">{error || syncError || '正在打开 Nota…'}</p>
  const studio = inStudio(hash)
  const tasks = hash === '#todos'
  const conversations = hash === '#history'
  const writing = !tasks && !conversations && !studio
  const openTodos = data.todos.filter((t) => !t.done).length
  const fill = (v: string) => {
    if (!writing) location.hash = 'notes'
    setDraft(v)
    requestAnimationFrame(() => document.getElementById('draft')?.focus())
  }
  const update = (url: string, body = {}, method = 'POST') =>
    perform(async () => {
      await request(url, body, { method, headers: { 'X-Nota-Account': encodeURIComponent(data.owner) } })
      refresh()
    })
  const voiceOwner = voice?.enabled && voice.enrolled ? data.owner : undefined
  const act: RunAction = (run, action) => {
    const path = 'nota/runs/' + run.id + '/'
    if (action !== 'confirm' && action !== 'calendar')
      return update(path + action, {}, action === 'audio' ? 'DELETE' : 'POST')
    const headers = { 'X-Nota-Account': encodeURIComponent(data.owner) }
    return perform(async () => {
      try {
        const todo = await request<Todo>(path + 'confirm', run.verified ? {} : { verify: true }, { headers })
        if (action === 'calendar' && currentOwner.current === data.owner) {
          if (!todo.calendar || todo.run !== run.id) throw Error('请重新核对日程。')
          await request('mac/todos/' + todo.id, {}, { headers })
        }
      } finally {
        // A cancelled or interrupted Apple export still leaves the Nota item intact.
        refresh()
      }
    })
  }
  return (
    <div className={studio ? 'developer' : 'personal'}>
      {studio && (
        <React.Suspense fallback={<p className="loading">正在打开工作台…</p>}>
          <Studio key={data.owner} hash={hash} state={data} model={config.model} />
        </React.Suspense>
      )}
      <header hidden={studio}>
        <div className="top">
          <Brand />
          <nav aria-label="个人空间">
            <button
              aria-current={writing ? 'page' : undefined}
              onClick={() => (location.hash = 'notes')}
            >
              <FileText />
              便签
            </button>
            <button
              aria-current={conversations ? 'page' : undefined}
              onClick={() => (location.hash = 'history')}
            >
              <MessagesSquare />
              对话记录
            </button>
            <button aria-current={tasks ? 'page' : undefined} onClick={() => (location.hash = 'todos')}>
              <SquareCheckBig />
              待办{openTodos > 0 && <span>{openTodos}</span>}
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
          {!studio && (
            <React.Suspense fallback={null}>
              <Cover title={tasks ? '我的待办' : conversations ? '对话记录' : '随手记'} />
            </React.Suspense>
          )}
        </div>
        {alert}
        {conversations && (
          <Conversations
            key={data.owner}
            data={data}
            voiceOwner={voiceOwner}
            retry={fill}
            act={act}
            update={update}
          />
        )}
        <div hidden={!writing}>
          <Composer
            key={data.owner}
            openDevices={() => setDevices(true)}
            shortcuts={writing && !devices && !profile}
            asr={config.asr}
            localAsr={config.localAsr}
            processing={config.processing}
            owner={data.owner}
            used={data.used}
            devQuota={data.devQuota}
            draft={draft}
            setDraft={(value) => {
              if (currentOwner.current === data.owner) setDraft(value)
            }}
            onSent={refresh}
          />
          {!data.runs.length ? (
            <section className="examples">
              <h2>试试这样说</h2>
              <div className="paper">
                {(config.processing.startsWith('live/') ? [question, ...examples] : examples).map(
                  ({ label, text, icon: Icon }) => (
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
                  ),
                )}
              </div>
            </section>
          ) : (
            <>
              <div className="section-top row spread">
                <h2>最近对话</h2>
                <button className="soft" onClick={() => (location.hash = 'history')}>
                  全部记录 <ChevronRight />
                </button>
              </div>
              <div className="stack">
                {data.runs.slice(0, 5).map((r) => (
                  <RunItem
                    r={r}
                    key={r.id}
                    retry={fill}
                    voiceOwner={voiceOwner}
                    data={data}
                    act={act}
                  />
                ))}
              </div>
            </>
          )}
        </div>
        {tasks && (
          <section className="paper todos">
            {data.todos.some(
              (t) => !t.done && t.apple === 'off' && t.remind_at && Date.parse(t.remind_at) > Date.now(),
            ) && (
              <p className="sub reminder-hint">
                {data.mac
                  ? '可选择存入 Apple 提醒事项，或在 iPhone 的 Nota 中开启本机通知。'
                  : reminderHint}
              </p>
            )}
            {!data.todos.length ? (
              <div className="empty stack">
                <SquareCheckBig />
                <h2>还没有待办</h2>
                <p>在便签中提出请求，确认后就能在这里勾选。</p>
                <button
                  className="secondary"
                  onClick={() => {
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
                .map((t) => <TodoItem key={t.id} todo={t} mac={data.mac} update={update} />)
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
          account={data}
          refresh={refresh}
          demo={!!config.demo.length}
          mobileUrl={config.mobileUrl}
          close={() => {
            setDevices(false)
            refresh()
          }}
          updateVoice={(value) => {
            if (currentOwner.current === data.owner) setVoice(value)
          }}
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
              所有设备共用每日额度，今天已使用 {data.used} / 10
              次，上海时间零点恢复。查看记录和确认待办不消耗额度。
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
            <button
              className="secondary"
              aria-label="工作台"
              onPointerEnter={prepareStudio}
              onFocus={prepareStudio}
              onClick={() => {
                setProfile(false)
                location.hash = 'studio'
              }}
            >
              <Workflow /> Agent 工作台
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
                    await request('session', undefined, {
                      method: 'DELETE',
                      headers: { 'X-Nota-Account': encodeURIComponent(data.owner) },
                    })
                    sessions.current?.postMessage('changed')
                    stateRead.current?.abort()
                    resetWorkspace()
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
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
