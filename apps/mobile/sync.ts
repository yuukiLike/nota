import { ApiError, type NotaClient, type State } from '@nota/client'
import type { ReminderScheduler, ReminderState } from './reminders'

type Device = Awaited<ReturnType<NotaClient['device']>>
type Foreground = {
  client: Pick<NotaClient, 'watch' | 'state' | 'device' | 'claimReminder'>
  reminders?: Pick<ReminderScheduler, 'sync'>
  writing: () => boolean
  reloadHistory: () => void
  apply: (state: State, device?: Device, local?: ReminderState) => void
  fail: (e: unknown) => void
}

// Coalesce bursts without losing a change that arrived during a read.
// A local write invalidates any older snapshot, including its notification work.
export function watchForeground({ client, reminders, writing, reloadHistory, apply, fail }: Foreground) {
  let stopped = false
  let running: Promise<void> | undefined
  let pending = false
  let checkDevice = true
  let revision = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function refresh(manual = false) {
    if (stopped) return
    pending = true
    checkDevice ||= manual
    if (!running && !writing()) running = drain()
    return running
  }

  async function drain() {
    while (pending && !stopped && !writing()) {
      clearTimeout(timer)
      pending = false
      const version = revision
      const stale = () => stopped || version !== revision || pending
      const deviceNeeded = checkDevice
      checkDevice = false
      let delay = 30_000
      try {
        reloadHistory()
        const [state, device] = await Promise.all([
          client.state(),
          deviceNeeded ? client.device() : undefined,
        ])
        if (stale()) continue
        const local = await reminders?.sync(state.todos, undefined, client)
        if (stale()) continue
        apply(state, device, local)
        if (state.runs.some((run) => run.state === 'running' || run.state === 'queued')) delay = 1000
      } catch (e) {
        checkDevice ||= deviceNeeded
        if (!stopped && (version === revision || (e instanceof ApiError && e.status === 401))) fail(e)
      } finally {
        if (stale()) checkDevice ||= deviceNeeded
        if (!stopped) timer = setTimeout(refresh, delay)
      }
    }
    running = undefined
  }

  void refresh()
  const unsubscribe = client.watch(refresh, (error) => {
    if (!stopped) fail(error)
  })
  return {
    refresh,
    invalidate() {
      revision++
    },
    stop() {
      if (stopped) return
      stopped = true
      clearTimeout(timer)
      unsubscribe()
    },
  }
}
