import { Bell } from 'lucide-react'
import { formatReminderTime } from '@nota/client'

export const reminderHint = '请在已配对的 iPhone 上打开 Nota 同步并允许通知。网页不会发送提醒。'

export function ReminderTime({ at }: { at: string }) {
  return (
    <small className="reminder-time">
      <Bell aria-hidden />
      <time dateTime={at}>{formatReminderTime(at)}（上海时间）</time>
    </small>
  )
}
