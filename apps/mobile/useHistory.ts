import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, type NotaClient, type Run } from '@nota/client'

type Page = { items: Run[]; more: boolean }
const empty: Page = { items: [], more: false }

// Rebuild the loaded pages from fresh cursors. Keep the old bottom row when
// new entries push it onto the next page, without fetching the entire history.
export async function historyWindow(
  client: Pick<NotaClient, 'history'>,
  query: string,
  deviceId: string | undefined,
  previous: Run[],
  append: boolean,
  stopped: () => boolean,
): Promise<Page | undefined> {
  const last = previous.at(-1)?.id
  const items = append ? [...previous] : []
  let extraPage = false
  while (!stopped()) {
    const page = await client.history(query.trim(), items.at(-1)?.id, deviceId)
    if (stopped()) return
    items.push(...page.items)
    if (append || !page.items.length) return { items, more: page.more }
    const bottom = last ? page.items.findIndex((row) => row.id === last) : -1
    if (bottom >= 0 && bottom < page.items.length - 1) {
      items.splice(items.length - page.items.length + bottom + 1)
      return { items, more: true }
    }
    if (!page.more || bottom >= 0 || extraPage || !last) return { items, more: page.more }
    extraPage = items.length >= previous.length
  }
}

export function useHistory(client: NotaClient, visible: boolean, fail: (e: unknown) => void) {
  const [query, setQuery] = useState('')
  const [deviceId, setDeviceId] = useState<string>()
  const [page, setPage] = useState(empty)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const current = useRef(empty)
  const request = useRef<(append?: boolean) => void>(undefined)
  const reload = useCallback(() => request.current?.(), [])

  useEffect(() => {
    if (!visible) return
    const stopped = () => request.current !== search
    let pending = false
    let again = false
    async function search(append = false) {
      if (pending) {
        again = true
        return
      }
      pending = true
      setLoading(true)
      try {
        const result = await historyWindow(
          client,
          query,
          deviceId,
          current.current.items,
          append,
          stopped,
        )
        if (!result || stopped()) return
        current.current = result
        setPage(result)
        setError('')
      } catch (e) {
        if (stopped()) return
        if (e instanceof ApiError && e.status === 401) fail(e)
        else setError('无法读取对话记录，请检查网络后刷新重试。')
      } finally {
        pending = false
        if (!stopped()) {
          if (again) {
            again = false
            void search()
          } else setLoading(false)
        }
      }
    }
    const timer = setTimeout(
      () => {
        request.current = search
        void search()
      },
      query ? 300 : 0,
    )
    return () => {
      clearTimeout(timer)
      request.current = undefined
    }
  }, [visible, query, deviceId, client, fail])

  function clearResults() {
    request.current = undefined
    current.current = empty
    setPage(empty)
    setError('')
    setLoading(true)
  }

  return {
    query,
    setQuery: (text: string) => {
      if (text === query) return
      clearResults()
      setQuery(text)
    },
    deviceId,
    setDeviceId: (id?: string) => {
      if (id === deviceId) return
      clearResults()
      setDeviceId(id)
    },
    ...page,
    error,
    loading,
    reload,
    next: () => request.current?.(true),
  }
}
