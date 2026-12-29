import { Bell, CalendarDays } from 'lucide-react'
import { calendarDetails } from '@nota/client/apple'
import { formatReminderTime, type CalendarEvent } from '@nota/client'

export const reminderHint =
  '每条提醒可指定一部 iPhone。请在手机的待办中开启提醒并允许通知，网页不会发送提醒。'

export function ReminderTime({ at }: { at: string }) {
  return (
    <small className="reminder-time">
      <Bell aria-hidden />
      <time dateTime={at}>{formatReminderTime(at)}（上海时间）</time>
    </small>
  )
}

export function CalendarTime({ event }: { event: CalendarEvent }) {
  const { time, alarm } = calendarDetails(event)
  return (
    <small className="reminder-time">
      <CalendarDays aria-hidden />
      <span>
        {time} · {alarm}
      </span>
    </small>
  )
}
