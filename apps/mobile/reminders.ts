import { ApiError, type NotaClient, type Todo } from '@nota/client'

export type NotificationDriver = {
  permission: (request: boolean) => Promise<'allowed' | 'denied' | 'undecided'>
  pending: () => Promise<string[]>
  schedule: (id: string, title: string, at: Date) => Promise<void>
  cancel: (id: string) => Promise<void>
  dismissDelivered: (prefix: string) => Promise<void>
}

export type ReminderStatus =
  | 'scheduled'
  | 'unconfirmed'
  | 'off'
  | 'other'
  | 'denied'
  | 'failed'
  | 'elapsed'
export type ReminderState = { byRun: Record<string, ReminderStatus>; warning: string }
type ReminderClient = Pick<NotaClient, 'claimReminder'>
const prefix = 'nota-reminder-'
// Only pre-sync identifiers are eligible for migration. If a task was completed
// and reopened while offline, a stale owned notification must not reclaim it.
const ownedPrefix = prefix + 'owned-'

function statusOf(error: unknown) {
  return error instanceof Error && 'status' in error ? error.status : undefined
}

export { canSaveApple } from '@nota/client/apple'

// A failed cleanup must not release the queue while sibling operations are still running.
export async function waitForCleanup(tasks: Promise<unknown>[]) {
  const results = await Promise.allSettled(tasks)
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
}

// Refreshes, iOS permission prompts and sign-out can overlap. Only one operation
// may change the native queue at a time. Ownership alone does not prove delivery.
export class ReminderScheduler {
  private queue = Promise.resolve()
  private failed = new Set<string>()
  private written = new Set<string>()

  constructor(private driver: NotificationDriver) {}

  private enqueue<T>(work: () => Promise<T>) {
    const next = this.queue.then(work)
    this.queue = next.then(
      () => {},
      () => {},
    )
    return next
  }

  private async prune(keep: ReadonlySet<string>) {
    const pending = new Set(await this.driver.pending())
    const obsolete = [...pending].filter((id) => id.startsWith(prefix) && !keep.has(id))
    const results = await Promise.allSettled(obsolete.map((id) => this.driver.cancel(id)))
    if (results.some((result) => result.status === 'rejected')) throw Error('本机提醒清理失败')
    return pending
  }

  clear() {
    return this.enqueue(async () => {
      this.failed.clear()
      this.written.clear()
      await waitForCleanup([this.prune(new Set()), this.driver.dismissDelivered(prefix)])
    })
  }

  cancel(run: string, reason?: 'apple') {
    return this.enqueue(async () => {
      this.failed.delete(run)
      // If iOS refuses cancellation and the network receipt is also lost,
      // the next sync must retry cleanup instead of preserving both alarms.
      if (reason === 'apple') this.written.add(run)
      await waitForCleanup([this.driver.cancel(prefix + run), this.driver.cancel(ownedPrefix + run)])
    })
  }

  private async schedule(id: string, todo: Todo, when: Date) {
    await this.driver.schedule(id, todo.title, when)
    if (!(await this.driver.pending()).includes(id)) throw Error('未找到本机提醒')
    this.failed.delete(todo.run)
  }

  private async rollback(id: string, error: unknown): Promise<never> {
    try {
      await this.driver.cancel(id)
    } catch {
      // A 401 triggers sign-out, which retries clearing the whole queue.
      if (statusOf(error) !== 401)
        throw new ApiError('未能撤销本机临时通知，请刷新核对。其他手机可能也会响起。')
    }
    throw error
  }

  // Only a user action can prompt. A concurrent confirmation on a different phone
  // must not turn this into an implicit takeover while the permission sheet is up.
  async enable(
    todos: Todo[],
    run: string,
    client: ReminderClient,
    takeover = false,
  ): Promise<ReminderStatus | undefined> {
    const todo = todos.find((item) => item.run === run)
    if (!todo?.remind_at || todo.done || !(Date.parse(todo.remind_at) > Date.now())) return
    if (this.written.has(run) || (todo.apple && todo.apple !== 'off')) return
    if (todo.notification === 'other' && !takeover) return
    if (todo.notification === undefined) return (await this.sync(todos, run)).byRun[run]
    const when = new Date(todo.remind_at)
    return this.enqueue(async () => {
      const permission = await this.driver.permission(true)
      if (permission !== 'allowed') throw new ApiError('请在系统设置中允许通知，再重试。')
      if (when.getTime() <= Date.now()) return 'elapsed'

      // The previous phone may cancel immediately after the POST commits.
      // Verify delivery is armed here before making that transfer possible.
      const id = ownedPrefix + run
      const pending = await this.driver.pending()
      if (!pending.includes(id)) {
        try {
          await this.schedule(id, todo, when)
        } catch {
          this.failed.add(run)
          const error = new ApiError('未能核实本机通知，提醒手机未变更，请重试。')
          if (todo.notification === 'here') throw error
          return this.rollback(id, error)
        }
      }
      if (when.getTime() <= Date.now()) return 'elapsed'
      if (todo.notification === 'here') return 'scheduled'
      try {
        await client.claimReminder(todo.id, takeover)
        return 'scheduled'
      } catch (error) {
        const status = statusOf(error)
        if (typeof status === 'number' && status >= 400 && status < 500) return this.rollback(id, error)
        // The transaction may have committed despite a lost response. The
        // next authorized snapshot keeps this schedule only for 'here'.
        return 'unconfirmed'
      }
    })
  }

  // Old servers lack notification ownership. Only those use the local-only enableRun.
  sync(todos: Todo[], enableRun?: string, client?: ReminderClient): Promise<ReminderState> {
    return this.enqueue(async () => {
      const byRun: Record<string, ReminderStatus> = {}
      const future = new Map<string, Todo>()
      const held = new Set<string>()
      for (const todo of todos) {
        if (todo.apple === 'saved') this.written.delete(todo.run)
        if (todo.done || !todo.remind_at || todo.apple === 'saved' || this.written.has(todo.run))
          continue
        // While the Apple receipt is unresolved, keep an existing alarm but
        // never recreate one that the local EventKit writer already removed.
        if (todo.apple === 'here' || todo.apple === 'other') {
          if (todo.notification === 'here' && Date.parse(todo.remind_at) > Date.now())
            held.add(ownedPrefix + todo.run)
          continue
        }
        const when = Date.parse(todo.remind_at)
        if (!Number.isFinite(when)) byRun[todo.run] = 'failed'
        else if (when <= Date.now()) byRun[todo.run] = 'elapsed'
        else if (todo.notification === 'other') byRun[todo.run] = 'other'
        else future.set((todo.notification === 'here' ? ownedPrefix : prefix) + todo.run, todo)
      }
      try {
        const pending = await this.prune(new Set([...held, ...future.keys()]))
        if (!future.size) return { byRun, warning: '' }
        const request = enableRun && future.get(prefix + enableRun)
        const legacy = request && request.notification === undefined ? request : undefined
        const permission = await this.driver.permission(!!legacy)
        let warning = ''
        for (const [id, todo] of future) {
          const run = todo.run
          const when = new Date(todo.remind_at!)
          // Upgrade an existing iOS schedule without silently taking another
          // phone's reminder. A network failure leaves that old schedule intact.
          if (todo.notification === 'off' && pending.has(id) && permission === 'allowed' && client) {
            try {
              await client.claimReminder(todo.id)
            } catch (error) {
              if (statusOf(error) === 401) throw error
              if (statusOf(error) === 409) {
                await this.driver.cancel(id)
                byRun[run] = 'off'
                continue
              }
              warning = '本机已有提醒尚未同步，请联网后刷新。其他手机可能也会响起。'
            }
          }
          if (when.getTime() <= Date.now()) byRun[run] = 'elapsed'
          else if (permission === 'denied') byRun[run] = 'denied'
          else if (permission !== 'allowed') byRun[run] = 'off'
          else if (pending.has(id)) byRun[run] = 'scheduled'
          else if (todo.notification !== 'here' && todo !== legacy)
            byRun[run] = this.failed.has(run) ? 'failed' : 'off'
          else {
            try {
              await this.schedule(id, todo, when)
              byRun[run] = 'scheduled'
            } catch {
              this.failed.add(run)
              byRun[run] = 'failed'
            }
          }
        }
        return { byRun, warning }
      } catch (error) {
        if (statusOf(error) === 401) throw error
        for (const todo of future.values()) byRun[todo.run] = 'failed'
        return { byRun, warning: '无法核对本机通知，请刷新重试。已完成或已转移的提醒可能仍会响起。' }
      }
    })
  }
}
