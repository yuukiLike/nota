import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  BookMarked,
  Boxes,
  Check,
  ChevronRight,
  History as HistoryIcon,
  Play,
  Plus,
  RotateCcw,
  Workflow,
} from 'lucide-react'
import { Brand, Modal, message, request } from '@nota/ui'
import type { State } from '../../../packages/client/index.ts'
import type { Profile, Trace, Workspace } from '../../../packages/agent/catalog.ts'
import Graph, { Tile } from './Graph.tsx'
import Inspector from './Inspector.tsx'
import { account, History, Toolbox, Trial } from './Activity.tsx'
import Vocabulary from './Vocabulary.tsx'
import './studio.css'

const views = [
  { id: 'studio', label: '关系画布', icon: Workflow },
  { id: 'tools', label: '工具库', icon: Boxes },
  { id: 'vocabulary', label: '个人词库', icon: BookMarked },
  { id: 'activity', label: '运行记录', icon: HistoryIcon },
]
export const inStudio = (hash: string) => views.some((v) => hash === '#' + v.id)
type Data = { workspace: Workspace; defaults: Profile[] }

export default function Studio({ state, model, hash }: { state: State; model: string; hash: string }) {
  const [data, set] = useState<Data>()
  const [draft, change] = useState<Workspace>()
  const [busy, setBusy] = useState(false)
  const [selected, focus] = useState('notes')
  const [tool, inspect] = useState<string>()
  const [modal, open] = useState('')
  const [error, fail] = useState('')
  const [trials, log] = useState<Trace[]>([])
  const [notice, notify] = useState('')
  const headers = account(state.owner)
  const view = views.find((v) => hash === '#' + v.id) ?? views[0]
  const agent = draft?.agents.find((a) => a.id === selected) ?? draft?.agents[0]
  const dirty = JSON.stringify(data?.workspace) !== JSON.stringify(draft)
  const choose = (id: string, tool?: string) => {
    focus(id)
    inspect(tool)
    if (location.hash !== '#studio') location.hash = 'studio'
  }
  async function load() {
    setBusy(true)
    fail('')
    try {
      const response = await request<Data>('studio', undefined, { headers })
      set(response)
      change(response.workspace)
      focus(response.workspace.active)
      inspect(undefined)
    } catch (e) {
      fail(message(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => notify(''), 2400)
    return () => clearTimeout(id)
  }, [notice])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  if (!data || !draft || !agent)
    return (
      <div className="loading">
        {error ? (
          <>
            <p>{error}</p>
            <button onClick={load}>重新载入</button>
          </>
        ) : (
          '正在打开工作台…'
        )}
      </div>
    )
  async function save() {
    if (!draft || !data || busy) return
    setBusy(true)
    fail('')
    try {
      const workspace = await request<Workspace>('studio', draft, { method: 'PUT', headers })
      set({ ...data, workspace })
      change(workspace)
      notify('更改已保存')
    } catch (e) {
      fail(message(e))
    } finally {
      setBusy(false)
    }
  }
  const edit = (updated: Profile) =>
    change({ ...draft, agents: draft.agents.map((a) => (a.id === updated.id ? updated : a)) })
  const remove = () => {
    if (!confirm('删除「' + agent.name + '」？保存后生效，已有记录保留。')) return
    change({
      ...draft,
      agents: draft.agents.filter((a) => a.id !== agent.id),
      active: draft.active === agent.id ? 'notes' : draft.active,
    })
    choose('notes')
  }
  const add = (name: string) => {
    const id = crypto.randomUUID()
    change({ ...draft, agents: [...draft.agents, { ...data.defaults[0], id, name }] })
    choose(id)
    open('')
  }
  return (
    <div className="studio">
      <aside className="st-rail">
        <div className="st-brand">
          <Brand />
          <b>Studio</b>
        </div>
        <div className="st-nav">
          {views.map(({ id, label, icon: Icon }) => (
            <a href={'#' + id} key={id} aria-current={view.id === id ? 'page' : undefined}>
              <Icon />
              {label}
            </a>
          ))}
        </div>
        <div className="st-list-title row spread">
          我的 Agent
          <button
            className="icon"
            title="新建 Agent"
            aria-label="新建 Agent"
            onClick={() => open('add')}
            disabled={draft.agents.length >= 13}
          >
            <Plus />
          </button>
        </div>
        <div className="st-agents">
          {draft.agents.map((a) => (
            <button
              key={a.id}
              aria-pressed={a.id === agent.id && view.id === 'studio'}
              onClick={() => choose(a.id)}
            >
              <Tile kind={a.id === 'vocabulary' ? 'vocabulary' : 'agent'} small />
              <span>{a.name}</span>
              {a.id === draft.active && <i title="默认 Agent" />}
            </button>
          ))}
        </div>
        <div className="st-user">
          <a
            href="#notes"
            className="row"
            onClick={(e) => {
              if (dirty && !confirm('放弃未保存的 Agent 配置并返回便签？')) e.preventDefault()
            }}
          >
            <ArrowLeft />
            返回便签
          </a>
          <div className="row">
            <span className="avatar">{state.owner[0]}</span>
            {state.owner}
          </div>
        </div>
      </aside>
      <div className="st-desk">
        <div className="st-bar">
          <div className="row">
            <span>工作台</span>
            <ChevronRight />
            <h1>{view.label}</h1>
          </div>
          <div className="row st-actions">
            {notice && !dirty && (
              <small className="good" role="status">
                {notice}
              </small>
            )}
            {dirty && (
              <>
                <button
                  title="撤销未保存的更改"
                  className="icon"
                  disabled={busy}
                  onClick={() => {
                    change(data.workspace)
                    choose(data.workspace.active)
                    fail('')
                  }}
                >
                  <RotateCcw />
                </button>
                <button className="primary" disabled={busy} onClick={save}>
                  <Check />
                  保存更改
                </button>
              </>
            )}
            {view.id === 'studio' && (
              <button className={dirty ? 'secondary' : 'primary'} onClick={() => open('test')}>
                <Play fill="currentColor" />
                试运行
              </button>
            )}
          </div>
        </div>
        {error && (
          <div className="error row spread" role="alert">
            {error}
            <button
              onClick={() => {
                if (confirm('重新载入会放弃当前未保存的配置，继续吗？')) void load()
              }}
            >
              重新载入
            </button>
          </div>
        )}
        <div className="st-content" inert={busy}>
          {view.id === 'studio' && (
            <>
              <Graph workspace={draft} selected={agent} model={model} tool={tool} select={choose} />
              <Inspector
                agent={agent}
                model={model}
                active={draft.active === agent.id}
                initial={data.defaults.find((a) => a.id === agent.id)}
                tool={tool}
                edit={edit}
                inspect={inspect}
                activate={() => change({ ...draft, active: agent.id })}
                remove={remove}
              />
            </>
          )}
          {view.id === 'tools' && <Toolbox agents={draft.agents} choose={choose} />}
          {view.id === 'vocabulary' && <Vocabulary owner={state.owner} dirty={dirty} />}
          {view.id === 'activity' && <History runs={state.runs} trials={trials} />}
        </div>
      </div>
      {modal === 'add' && (
        <Modal title="新建 Agent" close={() => open('')}>
          <form
            className="stack st-trial"
            onSubmit={(e) => {
              e.preventDefault()
              add(String(new FormData(e.currentTarget).get('name')).trim())
            }}
          >
            <label>
              名称
              <input
                autoFocus
                required
                maxLength={30}
                name="name"
                pattern=".*\S.*"
                placeholder="例如 会议助手"
              />
            </label>
            <p className="sub">从便签模板开始，可单独调整指令与工具。设为默认后用于新便签。</p>
            <button className="primary">添加到画布</button>
          </form>
        </Modal>
      )}
      {modal === 'test' && (
        <Trial
          agent={agent}
          owner={state.owner}
          close={() => open('')}
          record={(trace) => log((t) => [trace, ...t].slice(0, 30))}
        />
      )}
    </div>
  )
}
