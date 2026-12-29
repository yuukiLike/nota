import React, { useEffect, useRef, useState } from 'react'
import { Headphones, Send, FileAudio2, Mic, Square, X, LoaderCircle, Smartphone } from 'lucide-react'
import { Failure, message, request, Modal } from '@nota/ui'
import { Proofread } from '@nota/ui/proofread'
import { useRecorder } from './useRecorder.ts'
import { normalize } from '@nota/ui/audio'

type Clip = { wav: string; recordingId?: string }
type Retry = { body: string; key: string; processing?: string }

type Props = {
  openDevices: () => void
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
  const [busy, setBusy] = useState(false)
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
    setBusy(true)
    setError('')
    try {
      replaceClip(await normalize(blob))
    } catch (e) {
      setError(e instanceof DOMException ? '无法读取音频，请尝试其他格式' : message(e))
    } finally {
      setBusy(false)
    }
  }
  const { record, elapsed, recording, pending } = useRecorder(load, setError)
  async function example(name: string) {
    setBusy(true)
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
      setBusy(false)
    }
  }
  async function preview() {
    if (!localAsr || !wav || draft.trim() || busy || modeChanged) return
    setError('')
    setBusy(true)
    try {
      const result = await request<{ text: string; receipt: string }>(
        'nota/preview',
        { wav },
        { headers: { 'X-Nota-Account': encodeURIComponent(owner) } },
      )
      if (!active.current) return
      setOriginal(result)
      setDraft(result.text)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  // The server can acknowledge a replay even with no daily slots left.
  const cannotSend = pending || busy || recording || modeChanged || (!draft.trim() && !(wav && asr))
  async function submit() {
    if (cannotSend) return
    const payload = { text: draft.trim(), ...clip }
    const body = JSON.stringify(payload)
    const key = retry?.body === body ? retry.key : crypto.randomUUID()
    setBusy(true)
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
                ? localAsr
                  ? '可输入原话，留空则在本机转写'
                  : '可输入原话，留空则发送给转写服务'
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
        {draft.trim() && !busy && !recording && (
          <div className="lex-actions row wrap">
            <Proofread owner={owner} value={draft} apply={setDraft} />
            {corrected && <small>提交后会在本机分析本次名称修正。</small>}
          </div>
        )}
        {wav && (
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
            <small>
              {asr && !draft.trim()
                ? localAsr
                  ? '录音将在本机转写。'
                  : '提交后将发送给已配置的转写服务。'
                : '将使用上方填写的原话。'}
              提交后录音随便签保存。
            </small>
            {localAsr && (
              <div className="row wrap">
                {!draft.trim() && (
                  <button className="soft good" disabled={busy || modeChanged} onClick={preview}>
                    试转写 · 不扣次
                  </button>
                )}
                <small>提交前请核对人名、数字和否定词。</small>
              </div>
            )}
          </div>
        )}
        <div className="row spread">
          <div className="row">
            <button
              className={recording ? 'record on' : 'record'}
              disabled={busy || pending || !!wav}
              onClick={() => {
                setError('')
                void record()
              }}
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
              disabled={busy || recording || pending}
              onClick={() => file.current?.click()}
            >
              <FileAudio2 />
            </button>
            <button
              className="soft sample"
              onClick={() => setExamples(true)}
              disabled={busy || recording || pending}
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
            <button className="primary send" disabled={cannotSend} onClick={submit}>
              {busy ? <LoaderCircle className="spin" /> : <Send />}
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
