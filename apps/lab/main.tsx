import React, { useState, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { Brand, Modal, message, request } from '@nota/ui'
import {
  FilePlus2,
  History,
  SlidersHorizontal,
  Play,
  Download,
  LoaderCircle,
  AudioLines,
  ChevronRight,
} from 'lucide-react'
import type { Settings, Suite, Report } from '@nota/evals'
import { Library } from './Library.tsx'
import { Highlights, Cases } from './report.tsx'
import '@nota/ui/style.css'
import './lab.css'

type Info = {
  suite: Suite
  defaults: Settings
  models: [string | null, string | null]
  asr: string | null
  history: string[]
}
type Progress = { done: number; total: number; active: boolean; error?: string; report?: string }
function SettingsPanel({
  info,
  current,
  apply,
}: {
  info: Info
  current: Settings
  apply: (s: Settings) => void
}) {
  const [s, set] = useState(current)
  const live = s.mode === 'live'
  const available = info.models.every(Boolean)
  const all = info.suite.cases.length === s.ids.length
  return (
    <form
      className="stack options"
      onSubmit={(e) => {
        e.preventDefault()
        apply(s)
      }}
    >
      <div className="row spread">
        <strong>评测方式</strong>
        <select
          value={s.mode}
          onChange={(e) => set({ ...s, mode: e.target.value as Settings['mode'], input: 'reference' })}
        >
          <option value="offline">离线自检</option>
          <option value="live" disabled={!available}>
            真实模型 A / B
          </option>
        </select>
      </div>
      <p className="sub">
        {live
          ? '两组读取相同输入。可以只修改一侧提示词，或用同一提示词比较模型。'
          : '离线自检只用固定规则与标注原话。' +
            (!available ? '配置服务后设置 NOTA_LAB_LIVE=1 即可开启真实评测。' : '')}
      </p>
      {live && (
        <>
          {s.prompts.map((p, i) => (
            <div className="stack" key={i}>
              <strong>
                {i ? 'B · 候选' : 'A · 基线'} · {info.models[i]}
              </strong>
              <textarea
                aria-label={i ? '候选提示词' : '基线提示词'}
                rows={5}
                maxLength={6000}
                required
                value={p}
                onChange={(e) => {
                  const prompts: [string, string] = [...s.prompts]
                  prompts[i] = e.target.value
                  set({ ...s, prompts })
                }}
              />
            </div>
          ))}
          <button
            type="button"
            className="secondary"
            onClick={() => set({ ...s, prompts: [s.prompts[0], s.prompts[0]] })}
          >
            将 A 的提示词复制到 B
          </button>
          <label className="spread">
            输入
            <select
              value={s.input}
              onChange={(e) => set({ ...s, input: e.target.value as Settings['input'] })}
            >
              <option value="reference">固定标注原话</option>
              <option value="asr" disabled={!info.asr}>
                先转写录音再对比
              </option>
            </select>
          </label>
        </>
      )}
      <label className="spread">
        <strong>每组重复</strong>
        <select value={s.rounds} onChange={(e) => set({ ...s, rounds: Number(e.target.value) })}>
          {[1, 3, 5, 10].map((n) => (
            <option key={n} value={n}>
              {n} 轮
            </option>
          ))}
        </select>
      </label>
      <div className="row spread">
        <strong>选择样本 · {s.ids.length}</strong>
        <button
          className="soft"
          type="button"
          onClick={() => set({ ...s, ids: all ? [] : info.defaults.ids })}
        >
          {all ? '取消全选' : '全选'}
        </button>
      </div>
      <div className="checklist">
        {info.suite.cases.map((row) => (
          <label key={row.id}>
            <input
              type="checkbox"
              checked={s.ids.includes(row.id)}
              onChange={(e) =>
                set({
                  ...s,
                  ids: e.target.checked ? [...s.ids, row.id] : s.ids.filter((id) => id !== row.id),
                })
              }
            />
            {row.name}
          </label>
        ))}
      </div>
      <button className="primary" disabled={!s.ids.length || s.prompts.some((p) => !p.trim())}>
        应用设置
      </button>
    </form>
  )
}

function Lab() {
  const [info, setInfo] = useState<Info>()
  const [options, setOptions] = useState<Settings>()
  const [dialog, setDialog] = useState('')
  const [report, setReport] = useState<Report>()
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<Progress>()
  const [running, setRunning] = useState(false)
  const [file, setFile] = useState('')
  function handle(e: unknown) {
    setError(message(e))
    setRunning(false)
  }
  async function loadReport(name: string) {
    setDialog('')
    setReport(await request<Report>('reports/' + encodeURIComponent(name)))
    setFile(name)
  }
  async function poll() {
    let p: Progress
    do {
      p = await request<Progress>('progress')
      setProgress(p)
      if (p.active) await new Promise((r) => setTimeout(r, 500))
    } while (p.active)
    setRunning(false)
    if (p.error) throw Error(p.error)
    if (p.report) {
      setInfo(await request<Info>('lab'))
      await loadReport(p.report)
    }
  }
  useEffect(() => {
    async function init() {
      const data = await request<Info>('lab')
      setInfo(data)
      setOptions(data.defaults)
      const p = await request<Progress>('progress')
      if (p.active) {
        setRunning(true)
        await poll()
      } else if (data.history.length) await loadReport(data.history[0])
    }
    init().catch(handle)
  }, [])
  if (!info || !options) return <p className="loading">{error || '正在打开评测台…'}</p>
  const live = options.mode === 'live'
  async function run() {
    setError('')
    setDialog('')
    setRunning(true)
    setProgress(undefined)
    try {
      await request('evaluate', options)
      await poll()
    } catch (e) {
      handle(e)
    }
  }
  const close = () => setDialog('')
  return (
    <>
      <header>
        <div className="top">
          <Brand lab />
          <div className="row">
            <button className="soft" disabled={running} onClick={() => setDialog('library')}>
              <FilePlus2 />
              添加样本
            </button>
            <button
              className="soft"
              disabled={!info.history.length || running}
              onClick={() => setDialog('history')}
            >
              <History />
              历史报告
            </button>
          </div>
        </div>
      </header>
      <main className="lab">
        <div className="row spread wrap title">
          <div>
            <h1>评测对比</h1>
            <p className="sub row">
              <AudioLines />
              {live ? info.models.join(' → ') : '离线自检'} · {options.ids.length} 条样本 ·{' '}
              {options.rounds} 轮
            </p>
          </div>
          <div className="row">
            <button className="secondary" disabled={running} onClick={() => setDialog('settings')}>
              <SlidersHorizontal />
              评测设置
            </button>
            <button
              className="primary"
              disabled={running}
              onClick={() => (live ? setDialog('confirm') : run())}
            >
              {running ? (
                <>
                  <LoaderCircle className="spin" />
                  运行中 {progress?.done ?? 0}/{progress?.total ?? options.ids.length * options.rounds}
                </>
              ) : (
                <>
                  <Play />
                  运行评测
                </>
              )}
            </button>
          </div>
        </div>
        {error && (
          <div role="alert" className="error">
            {error}
          </div>
        )}
        {running && <progress value={progress?.done || 0} max={progress?.total || 1} />}
        {report ? (
          <Highlights report={report} />
        ) : (
          <div className="intro paper">
            <h2>用同一条原话，核对两组结果</h2>
            <p className="sub">
              点击播放可试听合成录音。默认按标注原话执行离线自检，无需开口，也不会上传数据。
            </p>
          </div>
        )}
        <Cases key={report?.id || 'default'} suite={info.suite} report={report} />
        <div className="row spread wrap foot">
          <small>本地评测独立运行，不占用 Nota 额度。</small>
          {file && (
            <a className="row" download={file} href={'/api/reports/' + file}>
              <Download />
              下载 JSON 报告
            </a>
          )}
        </div>
      </main>
      {dialog === 'library' && (
        <Modal title="录音样本" close={close}>
          <Library
            suite={info.suite}
            reload={async () => {
              const data = await request<Info>('lab')
              setInfo(data)
              setOptions({
                ...options,
                ids: data.defaults.ids.filter(
                  (id) => options.ids.includes(id) || !info.defaults.ids.includes(id),
                ),
              })
              setReport(undefined)
              setFile('')
              close()
            }}
          />
        </Modal>
      )}
      {dialog === 'settings' && (
        <Modal title="评测设置" close={close}>
          <SettingsPanel
            info={info}
            current={options}
            apply={(s) => {
              setOptions(s)
              close()
            }}
          />
        </Modal>
      )}
      {dialog === 'confirm' && (
        <Modal title="运行真实模型对比" close={close}>
          <div className="stack">
            <p>
              将向已配置的模型服务发送选中的 {options.ids.length} 条样本（含{' '}
              {options.ids.filter((id) => id.startsWith('local-')).length}{' '}
              条自定义样本）、提示词和检索结果，最多请求 {options.ids.length * options.rounds * 6}{' '}
              次，可能产生费用。
              {options.input === 'asr' ? '录音将先发送到转写服务，每段只处理一次。' : '不会发送音频。'}
            </p>
            <button className="primary" onClick={run}>
              确认运行
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'history' && (
        <Modal title="历史报告" close={close}>
          <div className="stack">
            {info.history.map((name) => (
              <button className="history" key={name} onClick={() => loadReport(name).catch(handle)}>
                <span>
                  {name.slice(0, 10)}　{name.slice(11, 19).replaceAll('-', ':')} UTC
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Lab />)
