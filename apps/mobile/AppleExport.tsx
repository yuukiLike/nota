import { calendarDetails } from '@nota/client/apple'
import { Text, View } from 'react-native'
import type { CalendarEvent, Todo } from '@nota/client'
import { apple } from './apple'
import { canSaveApple } from './reminders'
import { Button, ui } from './ui'

export function CalendarTime({ event }: { event: CalendarEvent }) {
  const { time, alarm } = calendarDetails(event)
  return (
    <View style={ui.quote}>
      <Text style={ui.label}>{time}</Text>
      <Text style={ui.muted}>{alarm} · 不发送邀请</Text>
    </View>
  )
}

export function AppleExport({
  calendar,
  todo,
  disabled,
  save,
}: {
  calendar: boolean
  todo?: Todo
  disabled: boolean
  save: () => void
}) {
  const destination = calendar ? 'Apple 日历' : 'Apple 提醒事项'
  if (todo?.apple === 'saved')
    return <Text style={ui.muted}>已导出到 {destination}，后续改动请分别更新。</Text>
  if (todo?.apple === 'other')
    return <Text style={ui.muted}>请在原设备核对 {destination} 的导出结果。</Text>
  if (todo?.apple === 'here') {
    return (
      <View style={ui.row}>
        <Text style={ui.muted}>{destination} 的导出结果待核对。</Text>
        {apple && <Button label="核对导出结果" disabled={disabled} onPress={save} />}
      </View>
    )
  }
  if (!apple)
    return todo?.calendar && todo.apple === 'off' ? (
      <Text style={ui.muted}>日程仅保存在 Nota。</Text>
    ) : null
  if (todo && !canSaveApple(todo)) {
    if (
      !todo.done &&
      todo.notification === 'other' &&
      todo.apple === 'off' &&
      todo.remind_at &&
      Date.parse(todo.remind_at) > Date.now()
    )
      return <Text style={ui.muted}>请在原手机导出到 {destination}，或先改由本机提醒。</Text>
    return null
  }
  return (
    <View style={{ gap: 6 }}>
      <Button
        primary={calendar && !todo}
        label={calendar ? '添加到 Apple 日历' : '存入 Apple 提醒事项'}
        disabled={disabled}
        onPress={save}
      />
      <Text style={ui.muted}>
        {!todo && '同时存入 Nota。'}
        {todo?.notification === 'here' && '导出成功后会取消这条 Nota 本机通知。'}
        {calendar ? '系统默认日历' : '系统默认清单'}可能已共享。仅导出一次，后续改动请分别更新。
      </Text>
    </View>
  )
}
