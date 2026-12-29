import type { Todo } from '@nota/client'

export type NotificationDriver = {
  permission: (request: boolean) => Promise<'allowed' | 'denied' | 'undecided'>
  pending: () => Promise<string[]>
  schedule: (id: string, title: string, at: Date) => Promise<void>
  cancel: (id: string) => Promise<void>
  dismissDelivered: (prefix: string) => Promise<void>
}

export type ReminderStatus = 'scheduled' | 'off' | 'denied' | 'failed' | 'elapsed'
export type ReminderState = { byRun: Record<string, ReminderStatus>; warning: string }
const prefix = 'nota-reminder-'

// A failed cleanup must not release the queue while sibling operations are still running.
export async function waitForCleanup(tasks: Promise<unknown>[]) {
  const results = await Promise.allSettled(tasks)
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
}

// Refreshes, iOS permission prompts and sign-out can overlap. Only one operation
// may change the native queue at a time. The server never marks a phone as armed.
export class ReminderScheduler {
  private queue = Promise.resolve()
  private failed = new Set<string>()

  constructor(private driver: NotificationDriver) {}

  private enqueue<T>(work: () => Promise<T>) {
    const next = this.queue.then(work)
    this.queue = next.then(
      () => {},
      () => {},
    )
    return next
  }

  private async prune(keep: ReadonlyMap<string, Todo>) {
    const pending = new Set(await this.driver.pending())
    const obsolete = [...pending].filter((id) => id.startsWith(prefix) && !keep.has(id))
    const results = await Promise.allSettled(obsolete.map((id) => this.driver.cancel(id)))
    if (results.some((result) => result.status === 'rejected')) throw Error('本机提醒清理失败')
    return pending
  }

  clear() {
    return this.enqueue(async () => {
      this.failed.clear()
      await waitForCleanup([this.prune(new Map()), this.driver.dismissDelivered(prefix)])
    })
  }

  cancel(run: string) {
    return this.enqueue(async () => {
      this.failed.delete(run)
      await this.driver.cancel(prefix + run)
    })
  }

  // Only explicit confirmation or a retry can request permission and schedule a notification.
  sync(todos: Todo[], enableRun?: string): Promise<ReminderState> {
    return this.enqueue(async () => {
      const byRun: Record<string, ReminderStatus> = {}
      const future = new Map<string, Todo>()
      for (const todo of todos) {
        if (todo.done || !todo.remind_at) continue
        const when = Date.parse(todo.remind_at)
        if (!Number.isFinite(when)) byRun[todo.run] = 'failed'
        else if (when <= Date.now()) byRun[todo.run] = 'elapsed'
        else future.set(prefix + todo.run, todo)
      }
      try {
        const pending = await this.prune(future)
        if (!future.size) return { byRun, warning: '' }
        const permission = await this.driver.permission(!!enableRun && future.has(prefix + enableRun))
        for (const [id, todo] of future) {
          const run = todo.run
          const when = new Date(todo.remind_at!)
          if (when.getTime() <= Date.now()) byRun[run] = 'elapsed'
          else if (permission === 'denied') byRun[run] = 'denied'
          else if (permission !== 'allowed') byRun[run] = 'off'
          else if (pending.has(id)) byRun[run] = 'scheduled'
          else if (run !== enableRun) byRun[run] = this.failed.has(run) ? 'failed' : 'off'
          else {
            try {
              await this.driver.schedule(id, todo.title, when)
              if (!(await this.driver.pending()).includes(id)) throw Error('未找到本机提醒')
              this.failed.delete(run)
              byRun[run] = 'scheduled'
            } catch {
              this.failed.add(run)
              byRun[run] = 'failed'
            }
          }
        }
        return { byRun, warning: '' }
      } catch {
        for (const todo of future.values()) byRun[todo.run] = 'failed'
        return { byRun, warning: '无法核对本机通知，请刷新重试。已完成的提醒可能仍会响起。' }
      }
    })
  }
}
