import React, { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { Headphones, Send, FileAudio2, Mic, Square, X, LoaderCircle, Smartphone } from 'lucide-react'
import { Failure, message, request, Modal } from '@nota/ui'
import { Proofread } from '@nota/ui/proofread'
import { useRecorder } from './useRecorder.ts'
import { normalize } from '@nota/ui/audio'

type Clip = { wav: string; recordingId?: string }
type Retry = { body: string; key: string; processing?: string }
const talkKey = navigator.platform.startsWith('Mac') ? '右 ⌥ Option' : '右 Alt'

type Props = {
  openDevices: () => void
  shortcuts: boolean
  owner: string
  asr: boolean
  localAsr: boolean
  processing: string
  used: number
  onSent: () => void
  draft: string
  setDraft: (v: string) => void
}
export default function Composer({
  openDevices,
  shortcuts,
  owner,
  asr,
  localAsr,
  processing,
  used,
  onSent,
  draft,
  setDraft,
}: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [examples, setExamples] = useState(false)
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [sending, setSending] = useState(false)
  const [nextRecording, setNextRecording] = useState<Blob>()
  const busy = working || transcribing || sending
  // A recording can finish after the user has typed or selected a different draft.
  const latestDraft = useRef(draft)
  useLayoutEffect(() => {
    latestDraft.current = draft
  }, [draft])
  const [original, setOriginal] = useState<{ text: string; receipt: string }>()
  const [clip, setClip] = useState<Clip>()
  const wav = clip?.wav
  const corrected = wav && original && draft.trim() && draft.trim() !== original.text.trim()
  const cacheKey = 'nota-retry-' + owner
  const [retry, setRetry] = useState<Retry>()
  const modeChanged = retry?.processing !== undefined && retry.processing !== processing
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    try {
      const stored = sessionStorage.getItem(cacheKey)
      if (stored) {
        const saved: Retry = JSON.parse(stored)
        const { text, wav, recordingId } = JSON.parse(saved.body)
        if (
          typeof saved.key !== 'string' ||
          typeof text !== 'string' ||
          (wav !== undefined && typeof wav !== 'string') ||
          (recordingId !== undefined && (!wav || typeof recordingId !== 'string'))
        )
          throw Error('无效的提交记录')
        // Older submissions had only an idempotency key. Never invent a new
        // recording identity when recovering one of those requests.
        setRetry(saved)
        setClip(wav ? { wav, recordingId } : undefined)
        setDraft(text)
        if (!saved.processing || saved.processing === processing)
          setError('上次提交未收到回执，原样重试将沿用原编号。')
      }
    } catch {
      setError('未能恢复上次提交，请先核对最近对话。')
    }
    return () => {
      active.current = false
    }
  }, [cacheKey])

  function storeRetry(entry?: Retry) {
    if (entry) sessionStorage.setItem(cacheKey, JSON.stringify(entry))
    else sessionStorage.removeItem(cacheKey)
    setRetry(entry)
  }
  function replaceClip(wav?: string) {
    if (!active.current) return
    if (retry) storeRetry()
    setClip(wav ? { wav, recordingId: crypto.randomUUID() } : undefined)
    setOriginal(undefined)
    setError('')
  }
  async function load(blob: Blob) {
    setWorking(true)
    setError('')
    try {
      const audio = await normalize(blob)
      replaceClip(audio)
      return audio
    } catch (e) {
      setError(e instanceof DOMException ? '无法读取音频，请尝试其他格式' : message(e))
    } finally {
      setWorking(false)
    }
  }
  const empty = !wav && !retry && !draft.trim()
  // A submit owns its original draft until acknowledged. The next key press
  // must work throughout that interval, including across the response itself.
  const holdToTalk = shortcuts && !examples && !nextRecording && (sending || (!busy && empty))
  async function prepareRecording(blob: Blob) {
    const audio = await load(blob)
    if (audio && localAsr) await preview(audio)
  }
  const { record, elapsed, recording, pending, held } = useRecorder(
    (blob) => {
      if (sending) setNextRecording(blob)
      else void prepareRecording(blob)
    },
    setError,
    holdToTalk,
  )
  const prepareNext = useEffectEvent(prepareRecording)
  useEffect(() => {
    if (!nextRecording || busy || !empty) return
    setNextRecording(undefined)
    void prepareNext(nextRecording)
  }, [nextRecording, busy, empty])
  async function example(name: string) {
    setWorking(true)
    setError('')
    try {
      const sample = await request<{ text: string; wav: string }>('examples/' + name, undefined, {
        headers: { 'X-Nota-Account': encodeURIComponent(owner) },
      })
      if (!active.current) return
      replaceClip(sample.wav)
      setDraft(asr ? '' : sample.text)
      setExamples(false)
    } catch (e) {
      setError(message(e))
      setExamples(false)
    } finally {
      setWorking(false)
    }
  }
  async function preview(audio: string) {
    if (!active.current || !localAsr || latestDraft.current.trim() || busy || modeChanged) return
    setError('')
    setTranscribing(true)
    try {
      const result = await request<{ text: string; receipt: string }>(
        'nota/preview',
        { wav: audio },
        { headers: { 'X-Nota-Account': encodeURIComponent(owner) } },
      )
      if (!active.current || latestDraft.current.trim()) return
      setOriginal(result)
      setDraft(result.text)
    } catch (e) {
      setError(message(e))
    } finally {
      setTranscribing(false)
    }
  }
  // The server can acknowledge a replay even with no daily slots left.
  const cannotSend = pending || busy || recording || modeChanged || (!draft.trim() && !(wav && asr))
  async function submit() {
    if (cannotSend) return
    const payload = { text: draft.trim(), ...clip }
    const body = JSON.stringify(payload)
    const key = retry?.body === body ? retry.key : crypto.randomUUID()
    setSending(true)
    setError('')
    try {
      storeRetry({ body, key, processing })
      const run = await request<{ id: string; replay: boolean }>('nota/runs', payload, {
        headers: {
          'Idempotency-Key': key,
          'X-Nota-Mode': processing,
          'X-Nota-Account': encodeURIComponent(owner),
        },
      })
      if (!active.current) return
      storeRetry()
      // Only analyze submitted local transcriptions. A failed suggestion
      // must never resubmit a note or consume another slot.
      if (corrected && !run.replay) {
        void request(
          'vocabulary/analyze',
          { id: run.id, original: original.text, receipt: original.receipt },
          {
            headers: { 'X-Nota-Account': encodeURIComponent(owner) },
          },
        ).catch(() => setError('对话已提交，本次用词修正未能分析。'))
      }
      setOriginal(undefined)
      setClip(undefined)
      setDraft('')
      onSent()
    } catch (e) {
      // A rejected edit must not overwrite the original unacknowledged submission.
      if (active.current && retry && e instanceof Failure && e.status === 409) storeRetry(retry)
      setError(message(e))
    } finally {
      setSending(false)
    }
  }
  function placeholder() {
    if (transcribing) return '正在本机转写…'
    if (pending) return '正在打开麦克风，请等录音计时开始再说话…'
    if (recording) return held ? '正在录音，松开按键结束。' : '正在录音，说完点「停止」'
    if (sending)
      return nextRecording ? '下一段已录好，正在等上一段提交完成…' : '正在提交，可以按住快捷键录下一段。'
    if (!wav) return localAsr ? '点「录音」说话，停止后自动转成文字。' : '记下一个想法，或问问之前的事…'
    if (!asr) return '离线模式请填入录音的原话'
    return localAsr ? '可先试转写，或直接提交录音' : '可输入原话，留空则发送给转写服务'
  }
  function recordingStatus() {
    if (transcribing) return '正在本机转写，不扣次数。'
    if (original && draft.trim()) return '已在本机转写，请核对人名和数字。'
    if (draft.trim() || !asr) return '将使用上方填写的原话。'
    return localAsr ? '录音将在本机转写。' : '提交后将发送给已配置的转写服务。'
  }
  function shortcutHint() {
    if (pending) return '正在打开麦克风…'
    if (recording) return held ? '松开结束' : '最长 10 秒'
    if (holdToTalk)
      return (
        <>
          按住 <kbd>{talkKey}</kbd> 说话
        </>
      )
    return draft.length > 1750 ? draft.length + ' / 2000' : '⌘ ↵'
  }
  return (
    <section aria-label="新建便签">
      <div className="composer paper">
        <textarea
          id="draft"
          aria-label="便签内容"
          placeholder={placeholder()}
          maxLength={2000}
          disabled={busy}
          value={sending ? '' : draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) submit()
          }}
        />
        {draft.trim() && !busy && !recording && (
          <div className="lex-actions row wrap">
            <Proofread owner={owner} value={draft} apply={setDraft} />
            {corrected && <small>提交后会在本机分析本次名称修正。</small>}
          </div>
        )}
        {wav && !sending && (
          <div className="attachment">
            <div className="row">
              <audio src={'data:audio/wav;base64,' + wav} controls />
              <button
                className="icon"
                disabled={busy}
                onClick={() => replaceClip()}
                aria-label="移除录音"
              >
                <X />
              </button>
            </div>
            <small role="status">
              {recordingStatus()}
              {processing === 'live/local'
                ? '提交后，文字会发给模型服务，录音随便签保存在本机。'
                : '提交后录音随便签保存。'}
            </small>
            {localAsr && !transcribing && !draft.trim() && (
              <div className="row wrap">
                <button
                  className="soft good"
                  disabled={busy || modeChanged}
                  onClick={() => preview(wav)}
                >
                  试转写 · 不扣次
                </button>
              </div>
            )}
          </div>
        )}
        <div className="row spread">
          <div className="row">
            <button
              className={recording ? 'record on' : 'record'}
              disabled={pending || (!recording && (busy || !!wav || !!nextRecording))}
              onClick={() => {
                setError('')
                void record()
              }}
              title={
                holdToTalk && !recording ? `按住${talkKey} 说话，松开结束，最长 10 秒` : '最多录制 10 秒'
              }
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
              disabled={busy || recording || pending || !!nextRecording}
              onClick={() => file.current?.click()}
            >
              <FileAudio2 />
            </button>
            <button
              className="soft sample"
              onClick={() => setExamples(true)}
              disabled={busy || recording || pending || !!nextRecording}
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
            <small className="desktop" role="status">
              {shortcutHint()}
            </small>
            <button className="primary send" disabled={cannotSend} onClick={submit}>
              {busy ? <LoaderCircle className="spin" /> : <Send />}
              {sending ? '提交中' : wav && !draft.trim() && asr && !transcribing ? '转写并提交' : '提交'}
            </button>
          </div>
        </div>
      </div>
      {nextRecording && !sending && !empty && (
        <div className="error row spread wrap" role="alert">
          下一段录音已暂存。请重试上面的提交，或放弃上一段草稿后继续。
          <button
            className="soft"
            onClick={() => {
              replaceClip()
              setDraft('')
            }}
          >
            放弃上一段草稿，保留新录音
          </button>
        </div>
      )}
      {examples && (
        <Modal title="试用录音样本" close={() => setExamples(false)}>
          <div className="stack">
            <p className="sub">
              选择后会替换当前草稿，不会自动播放或提交。
              {asr
                ? localAsr
                  ? '可试用本机转写。'
                  : '可提交给转写服务。'
                : '离线模式会同时填入标注原话。'}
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
      {modeChanged && (
        <div className="error row spread wrap" role="alert">
          处理模式已变更，请切回原模式并刷新后再试。
          <button
            className="soft"
            onClick={() => {
              replaceClip()
              setDraft('')
            }}
          >
            丢弃草稿
          </button>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="quota row" title="同一账号的所有设备每天共用 10 次，上海时间零点恢复">
        <button
          type="button"
          className="setup-link"
          onClick={openDevices}
          disabled={recording || pending}
        >
          <Smartphone /> 连接设备
        </button>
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
