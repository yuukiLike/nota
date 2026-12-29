import { formatLead } from '@nota/agent/catalog'
import { ApiError, formatReminderTime, type CalendarEvent, type NotaClient, type Todo } from './index.ts'

type Ledger = Pick<NotaClient, 'reserveApple' | 'completeApple' | 'releaseApple'>
export type AppleStore = {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}
export type AppleDriver = {
  authorize?(todo: Todo): Promise<void>
  create(todo: Todo): Promise<string>
  verify(todo: Todo, id: string): Promise<boolean>
}

// Only a definite refusal before commit can free an attempt for another device.
export class AppleNotWritten extends ApiError {}

export function canSaveApple(todo: Todo, now = Date.now()) {
  if (todo.apple === 'here') return true
  if (todo.apple !== 'off' || todo.done || todo.notification === 'other') return false
  if (todo.calendar) {
    const { startAt, endAt, alarmMinutesBefore = 0 } = todo.calendar
    return (
      !todo.remind_at &&
      Date.parse(endAt) > Date.parse(startAt) &&
      Number.isSafeInteger(alarmMinutesBefore) &&
      alarmMinutesBefore >= 0 &&
      Date.parse(startAt) - alarmMinutesBefore * 60_000 > now
    )
  }
  return !todo.remind_at || Date.parse(todo.remind_at) > now
}

const uncertain = '未能核实 Apple 写入结果。请在原设备上核对，暂不重复创建。'

export class AppleWriter {
  private busy = new Set<string>()

  constructor(
    private driver: AppleDriver,
    private local: AppleStore,
  ) {}

  async save(client: Ledger, todo: Todo, onWritten?: () => Promise<void>) {
    if (todo.apple === 'saved') return
    if (!canSaveApple(todo)) throw new ApiError('请刷新并核对事项时间、完成状态和提醒设备。', 409)
    if (this.busy.has(todo.id)) throw new ApiError('正在处理这条事项。', 409)
    this.busy.add(todo.id)
    try {
      await this.driver.authorize?.(todo)
      const result = await client.reserveApple(todo.id)
      if (result.status === 'saved') return
      const { attempt } = result
      const key = 'nota.apple.' + attempt
      if (result.status === 'recover') {
        // A lost acknowledgment is not permission to create a second item.
        const id = await this.local.get(key)
        if (!id || !(await this.driver.verify(todo, id))) throw new ApiError(uncertain)
      } else {
        let id: string
        try {
          if (todo.apple === 'here' || !canSaveApple(todo))
            throw new AppleNotWritten('状态已变化，请重新确认。', 409)
          id = await this.driver.create(todo)
        } catch (error) {
          if (!(error instanceof AppleNotWritten)) throw new ApiError(uncertain)
          await client.releaseApple(todo.id, attempt)
          throw error
        }
        if (!id) throw new ApiError(uncertain)
        // Apple identifiers never leave this device. If storage is full, still
        // acknowledge the successful write while the connection is available.
        await this.local.set(key, id).catch(() => {})
      }
      const cleanup = await onWritten?.().catch((error: unknown) => error)
      try {
        await client.completeApple(todo.id, attempt)
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) throw error
        throw new ApiError('已存入 Apple，回执尚未同步。请在原设备上核对导出结果。')
      }
      await this.local.remove(key).catch(() => {})
      if (cleanup) throw cleanup
    } finally {
      this.busy.delete(todo.id)
    }
  }
}

// Hermes versions differ in support for Intl.DateTimeFormat.formatRange.
export function calendarDetails(event: CalendarEvent) {
  const start = formatReminderTime(event.startAt)
  const end = formatReminderTime(event.endAt)
  const until = end.slice(0, 10) === start.slice(0, 10) ? end.slice(11) : end
  return {
    time: start + ' – ' + until + '（上海时间）',
    alarm: event.alarmMinutesBefore
      ? '提前 ' + formatLead(event.alarmMinutesBefore) + '提醒'
      : '未设提前提醒',
  }
}
