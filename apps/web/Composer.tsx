import React, { useEffect, useRef, useState } from 'react'
import { Headphones, ArrowUp, FileAudio2, Mic, Square, X, LoaderCircle } from 'lucide-react'
import { message, request, Modal } from '@nota/ui'
import { normalize } from '@nota/ui/audio'

type Props = {
  owner: string
  asr: boolean
  used: number
  onSent: () => Promise<void>
  draft: string
  setDraft: (v: string) => void
}
export default function Composer({ owner, asr, used, onSent, draft, setDraft }: Props) {
  const file = useRef<HTMLInputElement>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const [examples, setExamples] = useState(false)
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [wav, setWav] = useState<string>()
  const cacheKey = 'nota-retry-' + owner
  const previous = useRef<{ body: string; key: string } | null>(
    JSON.parse(sessionStorage.getItem(cacheKey) || 'null'),
  )
  useEffect(() => {
    if (previous.current) {
      const body = JSON.parse(previous.current.body)
      setWav(body.wav)
      setDraft(body.text)
      setError('上次提交未收到回执，重试将沿用原编号。')
    }
    return () => {
      recorder.current?.stream.getTracks().forEach((t) => t.stop())
    }
  }, [])
  async function load(blob: Blob) {
    setBusy(true)
    setError('')
    try {
      setWav(await normalize(blob))
    } catch (e) {
      setError(e instanceof DOMException ? '无法读取音频，请尝试其他格式' : message(e))
    } finally {
      setBusy(false)
    }
  }
  async function record() {
    if (recorder.current?.state === 'recording') {
      recorder.current.stop()
      return
    }
    setError('')
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mic = new MediaRecorder(stream)
      recorder.current = mic
      const chunks: Blob[] = []
      mic.ondataavailable = (e) => chunks.push(e.data)
      mic.onstop = () => {
        clearInterval(timer)
        clearTimeout(stop)
        mic.stream.getTracks().forEach((t) => t.stop())
        setRecording(false)
        load(new Blob(chunks))
      }
      mic.start()
      const timer = setInterval(() => setElapsed((v) => v + 1), 1000)
      const stop = setTimeout(() => {
        if (mic.state === 'recording') mic.stop()
      }, 9900)
      setElapsed(0)
      setRecording(true)
    } catch {
      stream?.getTracks().forEach((t) => t.stop())
      setError('麦克风不可用，可以导入录音或直接输入。')
    }
  }
  async function example(name: string) {
    setBusy(true)
    setError('')
    try {
      const clip = await request<{ text: string; wav: string }>('examples/' + name)
      setWav(clip.wav)
      setDraft(asr ? '' : clip.text)
      setExamples(false)
    } catch (e) {
      setError(message(e))
      setExamples(false)
    } finally {
      setBusy(false)
    }
  }
  async function submit() {
    if (busy || recording || (!draft.trim() && !(wav && asr))) return
    const payload = { text: draft.trim(), wav }
    const body = JSON.stringify(payload)
    const key = previous.current?.body === body ? previous.current.key : crypto.randomUUID()
    previous.current = { body, key }
    setBusy(true)
    setError('')
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify(previous.current))
      await request('nota/runs', payload, {
        headers: { 'Idempotency-Key': key, 'X-Nota-Account': encodeURIComponent(owner) },
      })
      previous.current = null
      sessionStorage.removeItem(cacheKey)
      setWav(undefined)
      setDraft('')
      await onSent()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="新建便签">
      <div className="composer paper">
        <textarea
          id="draft"
          aria-label="便签内容"
          placeholder={
            wav
              ? asr
                ? '可输入原话，留空则发送给转写服务'
                : '离线模式请填入录音的原话'
              : '记下一个想法，或问问之前的事…'
          }
          maxLength={2000}
          disabled={busy}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) submit()
          }}
        />
        {wav && (
          <div className="attachment">
            <div className="row">
              <audio src={'data:audio/wav;base64,' + wav} controls />
              <button className="icon" onClick={() => setWav(undefined)} aria-label="移除录音">
                <X />
              </button>
            </div>
            <small>
              {asr && !draft.trim() ? '提交后将发送给已配置的转写服务。' : '将使用上方填写的原话。'}
              录音随便签保存在本地数据库中。
            </small>
          </div>
        )}
        <div className="row spread">
          <div className="row">
            <button
              className={recording ? 'record on' : 'record'}
              disabled={busy || !!wav}
              onClick={record}
              title="最多录制 10 秒"
            >
              {recording ? (
                <>
                  <Square fill="currentColor" />
                  停止 {elapsed}s
                </>
              ) : (
                <>
                  <Mic />
                  录音
                </>
              )}
            </button>
            <button
              className="icon"
              aria-label="导入录音"
              title="导入录音 · 最长 10 秒"
              disabled={busy || recording}
              onClick={() => file.current?.click()}
            >
              <FileAudio2 />
            </button>
            <button
              className="soft sample"
              onClick={() => setExamples(true)}
              disabled={busy || recording}
            >
              录音样本
            </button>
            <input
              type="file"
              hidden
              ref={file}
              accept="audio/*"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) load(f)
                e.target.value = ''
              }}
            />
          </div>
          <div className="row">
            <small className="desktop">{draft.length > 1750 ? draft.length + ' / 2000' : '⌘ ↵'}</small>
            <button
              className="primary send"
              disabled={recording || busy || (!draft.trim() && !(wav && asr))}
              onClick={submit}
            >
              {busy ? <LoaderCircle className="spin" /> : <ArrowUp />}
              {wav && !draft.trim() && asr ? '转写' : '提交'}
            </button>
          </div>
        </div>
      </div>
      {examples && (
        <Modal title="试用录音样本" close={() => setExamples(false)}>
          <div className="stack">
            <p className="sub">
              选择后会替换当前草稿，不会自动播放或提交。
              {asr ? '可提交给转写服务。' : '离线模式会同时填入标注原话。'}
              提交样本和正常记录一样消耗额度。
            </p>
            {[
              ['remember', '先记一笔', '北辰试单从 30 套改成 12 套'],
              ['lookup', '只查询', '最后定了几套？别建待办'],
              ['prepare', '查后拟建', '按最后数量联系仓库备货'],
              ['direct', '直接拟建', '买电池'],
            ].map(([name, label, hint]) => (
              <button
                key={name}
                className="example-choice row"
                onClick={() => example(name)}
                disabled={busy}
              >
                <Headphones />
                <span>
                  <strong>{label}</strong>
                  <small>{hint}</small>
                </span>
              </button>
            ))}
            <small>先提交第一段并核对原话，再选第三段，可以验证引用和待办数量。</small>
          </div>
        </Modal>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="quota row" title="Free 每人每天 10 次，上海时间零点恢复">
        <span className="meter">
          {Array.from({ length: 10 }, (_, n) => (
            <i key={n} className={n < used ? 'used' : ''} />
          ))}
        </span>
        今日剩余 {10 - used} / 10 次
      </div>
    </section>
  )
}
