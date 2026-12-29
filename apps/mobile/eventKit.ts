import { ApiError } from '@nota/client'
import { AppleNotWritten, type AppleDriver } from '@nota/client/apple'

// Keep Expo's React Native global declarations out of the Node worker/test build.
type Calendar = {
  requestCalendarPermissionsAsync(): Promise<{ granted: boolean }>
  requestRemindersPermissionsAsync(): Promise<{ granted: boolean }>
  getDefaultCalendarAsync(): Promise<{ id?: string; allowsModifications?: boolean }>
  createReminderAsync(
    list: null,
    value: {
      title: string
      startDate?: Date
      dueDate?: Date
      alarms?: { absoluteDate: string }[]
    },
  ): Promise<string>
  createEventAsync(
    list: string,
    value: {
      title: string
      startDate: Date
      endDate: Date
      allDay: boolean
      timeZone: string
      alarms: { relativeOffset: number }[]
    },
  ): Promise<string>
  getEventAsync(id: string): Promise<{ id?: string }>
  getReminderAsync(id: string): Promise<{ id?: string }>
}

export function eventKit(cal: Calendar): AppleDriver {
  return {
    async authorize({ calendar }) {
      const permission = calendar
        ? await cal.requestCalendarPermissionsAsync()
        : await cal.requestRemindersPermissionsAsync()
      if (!permission.granted) {
        const target = calendar ? '日历' : '提醒事项'
        throw new ApiError('请在系统设置中允许 Nota 访问' + target + '，再重试。', 403)
      }
    },
    async create({ title, calendar, remind_at }) {
      // The native save methods reject when EventKit refused to commit.
      if (calendar) {
        const list = await cal.getDefaultCalendarAsync().catch(() => null)
        if (!list?.id || !list.allowsModifications)
          throw new AppleNotWritten('请先在系统设置中选择可写的默认日历。')
        const { startAt, endAt, alarmMinutesBefore } = calendar
        return cal
          .createEventAsync(list.id, {
            title,
            allDay: false,
            startDate: new Date(startAt),
            endDate: new Date(endAt),
            timeZone: 'Asia/Shanghai',
            alarms: alarmMinutesBefore ? [{ relativeOffset: -alarmMinutesBefore }] : [],
          })
          .catch(() => {
            throw new AppleNotWritten('系统未保存日程，请检查默认日历和权限。')
          })
      }
      // Passing null lets EventKit use the system default Reminders list.
      const at = remind_at ? new Date(remind_at) : undefined
      return cal
        .createReminderAsync(null, {
          title,
          ...(at ? { startDate: at, dueDate: at, alarms: [{ absoluteDate: at.toISOString() }] } : {}),
        })
        .catch(() => {
          throw new AppleNotWritten('系统未保存待办，请检查默认提醒清单和权限。')
        })
    },
    async verify({ calendar }, id) {
      const item = calendar ? cal.getEventAsync(id) : cal.getReminderAsync(id)
      return (await item.catch(() => null))?.id === id
    },
  }
}
