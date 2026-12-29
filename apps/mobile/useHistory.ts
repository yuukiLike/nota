import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, type NotaClient, type Run } from '@nota/client'

export function useHistory(client: NotaClient, visible: boolean, fail: (e: unknown) => void) {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<Run[]>([])
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const revision = useRef(0)

  const search = useCallback(
    async (term: string, before?: string) => {
      const current = ++revision.current
      setLoading(true)
      setError('')
      if (!before) {
        setItems([])
        setMore(false)
      }
      try {
        const page = await client.history(term, before)
        if (current !== revision.current) return
        setItems((previous) => (before ? [...previous, ...page.items] : page.items))
        setMore(page.more)
      } catch (e) {
        if (current !== revision.current) return
        if (e instanceof ApiError && e.status === 401) fail(e)
        else setError('无法读取对话记录，请检查网络后刷新重试。')
      } finally {
        if (current === revision.current) setLoading(false)
      }
    },
    [client, fail],
  )

  useEffect(() => {
    if (!visible) return
    const timer = setTimeout(() => void search(query.trim()), query ? 300 : 0)
    return () => {
      clearTimeout(timer)
      revision.current++
    }
  }, [visible, query, search])

  return {
    query,
    setQuery: (text: string) => {
      if (text === query) return
      revision.current++
      setQuery(text)
      setItems([])
      setError('')
      setLoading(true)
      setMore(false)
    },
    items,
    error,
    loading,
    more,
    reload: () => search(query.trim()),
    next: () => search(query.trim(), items.at(-1)?.id),
  }
}
