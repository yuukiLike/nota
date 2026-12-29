import { useState } from 'react'
import { CheckCircle2, Circle } from 'lucide-react'
import type { Todo } from '@nota/client'
import { canSaveApple } from '@nota/client/apple'
import { time } from '@nota/ui'
import { CalendarTime, ReminderTime } from './Reminder.tsx'
import './todo.css'

function status(t: Todo) {
  const destination = t.calendar ? 'Apple 日历' : 'Apple 提醒事项'
  if (t.apple === 'saved') return '已导出到 ' + destination + '，后续改动请分别更新。'
  if (t.apple === 'other') return '请在原设备上核对 ' + destination + ' 的导出结果。'
  if (t.apple === 'here') return '正在等待 Mac 确认或同步回执。'
  if (!t.done && t.remind_at && Date.parse(t.remind_at) > Date.now())
    return t.notification === 'other' ? '已指定手机提醒' : '尚未指定提醒手机'
  if (t.calendar) return '仅保存在 Nota'
}

export function TodoItem({
  todo: t,
  mac,
  update,
}: {
  todo: Todo
  mac?: boolean
  update: (url: string, body?: object, method?: string) => Promise<void>
}) {
  const [saving, setSaving] = useState(false)
  const hint = status(t)
  return (
    <div className="task-row">
      <button
        className={'todo ' + (t.done ? 'complete' : '')}
        role="checkbox"
        aria-checked={t.done}
        disabled={saving}
        onClick={() => update('nota/todos/' + t.id, { done: !t.done }, 'PATCH')}
      >
        {t.done ? <CheckCircle2 /> : <Circle />}
        <span className="todo-text">
          <span>{t.title}</span>
          {t.calendar && <CalendarTime event={t.calendar} />}
          {t.remind_at && <ReminderTime at={t.remind_at} />}
          {hint && <small>{hint}</small>}
          {t.source && <small>来自 {t.source.label}</small>}
        </span>
        {!t.remind_at && !t.calendar && <small>{time(t.created)}</small>}
      </button>
      {mac && canSaveApple(t) && (
        <button
          className="secondary"
          disabled={saving}
          onClick={async () => {
            setSaving(true)
            try {
              await update('mac/todos/' + t.id)
            } finally {
              setSaving(false)
            }
          }}
        >
          {saving
            ? '请在 Mac 上确认…'
            : t.apple === 'here'
              ? '核对导出结果'
              : t.calendar
                ? '添加到 Apple 日历'
                : '存入 Apple 提醒事项'}
        </button>
      )}
    </div>
  )
}
