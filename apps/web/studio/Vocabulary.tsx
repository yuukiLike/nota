import { useEffect, useState } from 'react'
import {
  ArrowRight,
  BookMarked,
  BookOpenCheck,
  Check,
  FilePenLine,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { Modal, request, message } from '@nota/ui'
import {
  categories,
  type Word,
  type Analysis,
  type Correction,
} from '../../../packages/agent/catalog.ts'
import { account, Steps } from './Activity.tsx'
import './vocabulary.css'

const example = ['今天用扣得克斯开发诺塔。', '今天用 Codex 开发 Nota。']

export function Learn({
  owner,
  from = '',
  to = '',
  close,
  updated,
}: {
  owner: string
  from?: string
  to?: string
  close: () => void
  updated?: () => void
}) {
  const [before, raw] = useState(from)
  const [after, fixed] = useState(to)
  const [report, set] = useState<Analysis>()
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  async function extract() {
    setBusy(true)
    fail('')
    try {
      const result = await request<Analysis>(
        'vocabulary/analyze',
        { before, after },
        { headers: account(owner) },
      )
      set(result)
      if (result.candidates.length) updated?.()
    } catch (e) {
      fail(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="从纠错提取" close={close}>
      <div className="stack lex-form">
        {!report ? (
          <>
            <div className="row spread wrap">
              <p className="sub">仅在本机处理。提取的词对进入待确认列表。</p>
              {!from && (
                <button
                  className="good"
                  onClick={() => {
                    raw(example[0])
                    fixed(example[1])
                  }}
                >
                  填入示例
                </button>
              )}
            </div>
            <label>
              原始转写
              <textarea
                maxLength={2000}
                rows={2}
                placeholder={example[0]}
                value={before}
                onChange={(e) => raw(e.target.value)}
              />
            </label>
            <label>
              修正后
              <textarea
                maxLength={2000}
                rows={2}
                placeholder={example[1]}
                value={after}
                onChange={(e) => fixed(e.target.value)}
              />
            </label>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button
              className="primary"
              disabled={busy || !before.trim() || !after.trim() || before.trim() === after.trim()}
              onClick={extract}
            >
              提取候选
            </button>
          </>
        ) : (
          <>
            <Steps trace={report.trace} />
            {!!report.candidates.length && (
              <p className="sub">候选已保存到工作台的个人词库。确认收录后才提供校对建议。</p>
            )}
            <button className="secondary" onClick={close}>
              完成
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}

type Match = Correction & { start: number }
export function Proofread({
  owner,
  value,
  apply,
}: {
  owner: string
  value: string
  apply: (s: string) => void
}) {
  const [reply, show] = useState<{ input: string; matches: Match[]; error?: string }>()
  const [busy, setBusy] = useState(false)
  async function check() {
    setBusy(true)
    try {
      show({
        input: value,
        matches: await request<Match[]>(
          'vocabulary/matches',
          { input: value },
          { headers: account(owner) },
        ),
      })
    } catch (e) {
      show({ input: value, matches: [], error: message(e) })
    } finally {
      setBusy(false)
    }
  }
  if (!reply || reply.input !== value)
    return (
      <button className="soft" onClick={check} disabled={busy || !value.trim() || value.length > 2000}>
        <BookOpenCheck />
        词库校对
      </button>
    )
  return (
    <div className="lex-suggestions row wrap">
      {!reply.matches.length && (
        <small className={reply.error ? 'bad' : ''}>{reply.error || '没有匹配的已确认别名'}</small>
      )}
      {reply.matches.map(({ term, alias, start }) => (
        <button
          key={start}
          className="lex-apply"
          title={'替换第 ' + (start + 1) + ' 字起的这处别名'}
          onClick={() => {
            apply(value.slice(0, start) + term + value.slice(start + alias.length))
            show(undefined)
          }}
        >
          {alias}
          <ArrowRight />
          {term}
        </button>
      ))}
      <button className="icon" aria-label="收起校对" onClick={() => show(undefined)}>
        <X />
      </button>
    </div>
  )
}

function Editor({
  entry,
  owner,
  close,
  update,
}: {
  entry?: Word
  owner: string
  close: () => void
  update: (words: Word[]) => void
}) {
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const review = entry && !entry.confirmed
  async function save(form: FormData) {
    const body = {
      term: String(form.get('term')),
      category: String(form.get('category')),
      context: String(form.get('context')),
      aliases: String(form.get('aliases'))
        .split(/[，、,\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
      revision: entry?.revision,
    }
    fail('')
    setBusy(true)
    try {
      update(
        await request<Word[]>(entry ? 'vocabulary/' + entry.id : 'vocabulary', body, {
          headers: account(owner),
          method: entry ? 'PUT' : 'POST',
        }),
      )
      close()
    } catch (e) {
      fail(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={review ? '核对候选词' : entry ? '编辑词条' : '添加词条'} close={close}>
      <form
        className="stack lex-form"
        onSubmit={(e) => {
          e.preventDefault()
          void save(new FormData(e.currentTarget))
        }}
      >
        <div className="lex-cols">
          <label>
            规范词
            <input
              autoFocus
              required
              name="term"
              maxLength={64}
              placeholder="例如 Nota"
              defaultValue={entry?.term}
            />
          </label>
          <label>
            类别
            <select name="category" defaultValue={entry?.category}>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          别名与常见误写
          <textarea
            rows={2}
            maxLength={800}
            name="aliases"
            placeholder="例如 诺塔、诺达"
            defaultValue={entry?.aliases.join('、')}
          />
        </label>
        <small>用顿号、逗号或换行分隔，最多 12 个。校对时逐项选择是否替换。</small>
        <label>
          语境
          <input
            name="context"
            maxLength={160}
            placeholder="例如 我正在做的语音便签项目"
            defaultValue={entry?.context}
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          <Check />
          {entry?.confirmed ? '保存词条' : '确认收录'}
        </button>
      </form>
    </Modal>
  )
}
export default function Vocabulary({ owner, dirty }: { owner: string; dirty: boolean }) {
  const [words, set] = useState<Word[]>()
  const [filter, select] = useState('全部')
  const [query, search] = useState('')
  const [test, write] = useState('')
  const [error, fail] = useState('')
  const [modal, open] = useState('')
  const close = () => open('')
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
  async function remove(entry: Word) {
    if (!confirm((entry.confirmed ? '删除词条及别名' : '忽略并移除候选') + '「' + entry.term + '」？'))
      return
    fail('')
    try {
      set(
        await request<Word[]>(
          'vocabulary/' + entry.id,
          { revision: entry.revision },
          { method: 'DELETE', headers: account(owner) },
        ),
      )
    } catch (e) {
      fail(message(e))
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
  const current = words?.find((w) => w.id === modal)
  function reset() {
    select('全部')
    search('')
  }
  return (
    <section className="st-page lex-page">
      <div className="row spread wrap lex-heading">
        <h2>我的词条</h2>
        <div className="row">
          <button className="secondary" onClick={() => open('learn')}>
            <FilePenLine />
            从纠错提取
          </button>
          <button className="primary" onClick={() => open('new')}>
            <Plus />
            添加词条
          </button>
        </div>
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
                <h3>把常听错的词记下来</h3>
                <p className="sub">添加人名、项目或术语。下次遇到别名时，你可以选择采用规范写法。</p>
                <button className="good" onClick={() => open('sample')}>
                  用示例试试 <ArrowRight />
                </button>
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
                      <p className="sub">{w.aliases.join('、') || '暂无别名'}</p>
                      {w.context && <p className="sub">{w.context}</p>}
                    </div>
                    <div className="row">
                      <span className={'tag ' + (w.confirmed ? 'ok' : 'warm')}>
                        {w.confirmed ? '已收录' : '待确认'}
                      </span>
                      <small>{w.source === 'manual' ? '手动添加' : '转写纠错'}</small>
                    </div>
                    <div className="row">
                      <button
                        className="soft"
                        onClick={() => open(w.id)}
                        aria-label={(w.confirmed ? '编辑' : '核对') + w.term}
                      >
                        {w.confirmed ? <Pencil /> : <Check />}
                        {w.confirmed ? '编辑' : '核对'}
                      </button>
                      <button
                        className="icon"
                        onClick={() => remove(w)}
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
                key={words.map((w) => w.id + w.revision).join(',')}
                owner={owner}
                value={test}
                apply={write}
              />
            </div>
          </div>
        </>
      )}
      {(modal === 'sample' || modal === 'learn') && (
        <Learn
          owner={owner}
          close={close}
          from={modal === 'sample' ? example[0] : ''}
          to={modal === 'sample' ? example[1] : ''}
          updated={() => {
            reset()
            void load()
          }}
        />
      )}
      {(modal === 'new' || current) && (
        <Editor
          owner={owner}
          entry={current}
          close={close}
          update={(next) => {
            reset()
            fail('')
            set(next)
          }}
        />
      )}
    </section>
  )
}
