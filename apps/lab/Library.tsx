import React, { useState } from 'react'
import { normalize } from '@nota/ui/audio'
import { message, request } from '@nota/ui'
import type { Suite } from '@nota/evals'

const terms = (value: string) =>
  value
    .split(/[,，、]/)
    .map((x) => x.trim())
    .filter(Boolean)
export function Library({ suite, reload }: { suite: Suite; reload: () => Promise<void> }) {
  const [wav, setWav] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [action, setAction] = useState('note')
  const [remove, setRemove] = useState('')
  const personal = suite.cases.filter((c) => c.id.startsWith('local-'))
  async function change(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="stack library">
      <p className="sub">
        导入一段不超过 10 秒的录音，填入正确原话。样本保存在本机，命令行通过 --local 选用。
      </p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const values = new FormData(e.currentTarget)
          const value = (name: string) => String(values.get(name) || '')
          change(async () => {
            await request('samples', {
              name: value('name'),
              text: value('text'),
              action,
              history: value('history'),
              quantity: value('quantity'),
              contains: terms(value('contains')),
              forbid: terms(value('forbid')),
              wav,
            })
            await reload()
          })
        }}
      >
        <input
          type="file"
          accept="audio/*"
          required
          aria-label="样本录音"
          onChange={(e) => {
            const file = e.target.files?.[0]
            setWav('')
            if (file)
              change(async () => {
                setWav(await normalize(file))
              })
          }}
        />
        {wav && <audio controls src={'data:audio/wav;base64,' + wav} />}
        <input name="name" placeholder="样本名称" maxLength={64} required />
        <textarea name="text" rows={2} placeholder="标注原话" maxLength={2000} required />
        <label className="spread">
          期望行为
          <select value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="note">只记录</option>
            <option value="search">只查历史</option>
            <option value="draft">直接拟建</option>
            <option value="search+draft">查后拟建</option>
            <option value="clarify">查无依据时追问</option>
          </select>
        </label>
        {action.startsWith('search') && (
          <textarea name="history" placeholder="应被引用的历史原话" maxLength={2000} required />
        )}
        <input
          name="quantity"
          placeholder="数量或金额，如 18箱、1.8元（选填）"
          pattern="[0-9]+([.][0-9]+)?[一-龥]+"
          title="请用阿拉伯数字加单位，如 18箱、1.8元"
        />
        <input name="contains" placeholder="必须包含的词，用逗号隔开（选填）" />
        <input name="forbid" placeholder="不得出现的词，用逗号隔开（选填）" />
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button className="primary" disabled={!wav || busy}>
          保存并加入评测
        </button>
      </form>
      {personal.length > 0 && (
        <>
          <h3>我的样本</h3>
          <small>移除样本会删除本地录音和标注。已有报告仍保留原话及结果。</small>
          {personal.map((row) => (
            <div key={row.id} className="row spread">
              <span>{row.name}</span>
              {remove === row.id ? (
                <div className="row">
                  <button className="soft" onClick={() => setRemove('')}>
                    取消
                  </button>
                  <button
                    className="bad"
                    disabled={busy}
                    onClick={() =>
                      change(async () => {
                        await request('samples/' + row.id, undefined, { method: 'DELETE' })
                        await reload()
                      })
                    }
                  >
                    确认删除
                  </button>
                </div>
              ) : (
                <button className="soft" onClick={() => setRemove(row.id)}>
                  移除
                </button>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  )
}
