import { useState } from 'react'
import { ArrowRight, BookOpenCheck, X } from 'lucide-react'
import { request, message } from './index.tsx'
import type { Correction } from '@nota/agent/catalog'
import './proofread.css'

type Match = Correction & { start: number }
export function Proofread({
  owner,
  value,
  label = '校对用词',
  apply,
}: {
  owner: string
  value: string
  label?: string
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
          { headers: { 'X-Nota-Account': encodeURIComponent(owner) } },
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
        {label}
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
