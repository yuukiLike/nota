import { useEffect, useState } from 'react'
import { ArrowRight, BookMarked, Check, Search, Trash2, X } from 'lucide-react'
import { request, message } from '@nota/ui'
import type { Word } from '../../../packages/agent/catalog.ts'
import { account } from './Activity.tsx'
import { Proofread } from '../Proofread.tsx'
import './vocabulary.css'

export default function Vocabulary({ owner, dirty }: { owner: string; dirty: boolean }) {
  const [words, set] = useState<Word[]>()
  const [filter, select] = useState('全部')
  const [query, search] = useState('')
  const [test, write] = useState('')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  async function load() {
    fail('')
    try {
      set(await request<Word[]>('vocabulary', undefined, { headers: account(owner) }))
    } catch (e) {
      fail(message(e))
    }
  }
  useEffect(() => {
    void load()
  }, [])
  async function decide(entry: Word, accept = false) {
    if (
      !accept &&
      !confirm((entry.confirmed ? '删除词条及别名' : '忽略并移除候选') + '「' + entry.term + '」？')
    )
      return
    fail('')
    setBusy(true)
    try {
      set(
        await request<Word[]>(
          'vocabulary/' + entry.id + (accept ? '/confirm' : ''),
          { revision: entry.revision },
          { method: accept ? 'POST' : 'DELETE', headers: account(owner) },
        ),
      )
    } catch (e) {
      fail(message(e))
    } finally {
      setBusy(false)
    }
  }
  const visible = words?.filter(
    (w) =>
      (filter === '全部' || (filter === '已收录') === w.confirmed) &&
      [w.term, ...w.aliases, w.category, w.context].some((s) =>
        s.toLowerCase().includes(query.toLowerCase().trim()),
      ),
  )
  const pending = words?.filter((w) => !w.confirmed).length ?? 0
  return (
    <section className="st-page lex-page">
      <div className="stack">
        <h2>转写纠错记录</h2>
        <p className="sub">
          词库助手从提交的转写修正中提取候选。确认收录后，才会在草稿中提示相同的写法。
        </p>
      </div>
      {dirty && <p className="sub">词库使用已保存的 Agent 权限。画布上的改动尚未生效。</p>}
      {error && (
        <div className="error row spread" role="alert">
          {error}
          <button onClick={load}>重新载入</button>
        </div>
      )}
      {words && (
        <>
          <div className="paper lex-paper">
            <div className="row spread wrap lex-toolbar">
              <div className="row">
                {['全部', '待确认', '已收录'].map((f, i) => (
                  <button key={f} aria-pressed={filter === f} onClick={() => select(f)}>
                    {f}
                    <small>{[words.length, pending, words.length - pending][i]}</small>
                  </button>
                ))}
              </div>
              <label className="row st-query">
                <Search />
                <input
                  type="search"
                  value={query}
                  placeholder="搜索词条或别名"
                  onChange={(e) => search(e.target.value)}
                />
              </label>
            </div>
            {!words.length ? (
              <div className="lex-empty">
                <div className="lex-art">
                  <span>诺塔</span>
                  <ArrowRight />
                  <span>
                    <BookMarked />
                    Nota
                  </span>
                </div>
                <h3>还没有识别到名称纠错</h3>
                <p className="sub">修改本机试转写中的名称并提交后，这里会显示可核对的写法。</p>
              </div>
            ) : visible?.length ? (
              <div className="lex-entries">
                {visible.map((w) => (
                  <article key={w.id}>
                    <div>
                      <div className="row wrap">
                        <strong>{w.term}</strong>
                        <span className="tag">{w.category}</span>
                      </div>
                      <p className="sub">原写法　{w.aliases.join('、') || '无'}</p>
                      {w.context && <p className="sub">{w.context}</p>}
                    </div>
                    <div className="row">
                      <span className={'tag ' + (w.confirmed ? 'ok' : 'warm')}>
                        {w.confirmed ? '已收录' : '待确认'}
                      </span>
                      <small>{w.source === 'manual' ? '历史词条' : '转写纠错'}</small>
                    </div>
                    <div className="row">
                      {!w.confirmed && (
                        <button
                          className="soft"
                          disabled={busy}
                          onClick={() => decide(w, true)}
                          aria-label={'确认收录' + w.term}
                        >
                          <Check />
                          收录
                        </button>
                      )}
                      <button
                        className="icon"
                        disabled={busy}
                        onClick={() => decide(w)}
                        aria-label={(w.confirmed ? '删除' : '忽略') + w.term}
                      >
                        {w.confirmed ? <Trash2 /> : <X />}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <p className="empty">没有匹配的词条</p>
            )}
          </div>
          <div className="lex-proof paper">
            <h3>试试校对</h3>
            <div className="row wrap">
              <input
                aria-label="校对文本"
                maxLength={2000}
                value={test}
                onChange={(e) => write(e.target.value)}
                placeholder="输入一段含有已收录别名的原话"
              />
              <Proofread
                label="词库校对"
                key={words.map((w) => w.id + w.revision).join(',')}
                owner={owner}
                value={test}
                apply={write}
              />
            </div>
          </div>
        </>
      )}
    </section>
  )
}
