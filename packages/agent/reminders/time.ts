import { zh } from 'chrono-node'

const duration = '(?:[0-9零〇一二两三四五六七八九十半几]+个?|个)(?:天|工作日|周|月|年|小时|分钟|钟头)'
const offset = new RegExp(`(?:过|隔|再等|还有|前|后)${duration}|${duration}[以之]?[前后]`)
const day = /[今明后]\s*[天日]|[今明](?=[早晚])/g
const digits = '[0-9零〇一二两三四五六七八九十]+'
export const clock = new RegExp(
  String.raw`(?:${day.source})?\s*(?:(凌晨|早上|上午|中午|下午|晚上|早|晚)\s*)?(${digits})\s*(?::\s*\d{2}|[点时](?:\s*(?:半|整|${digits})(?:\s*分)?)?)`,
  'gu',
)

// Chrono resolves calendar dates and Chinese numerals. Only accept an explicit,
// single clock time. Never silently drop an unsupported offset or recurrence.
export function parseReminder(input: string, now: Date) {
  const text = input.replace(/[０-９：]/g, (c) => c.normalize('NFKC'))
  const compact = text.replace(/\s/g, '')
  if (offset.test(compact) || /昨[天日晚早]|前天|大后[天日]|后[早晚]|每[天日周晚早月隔]/.test(compact))
    return
  if (/星期|礼拜|周[一二三四五六日天末]|[上下本这]个?[周月]|[去明后]年|月底|月初/.test(compact)) return
  if (/[\d一二三四五六七八九十]+[年月日号]|\d[-/]\d|提前|推迟|左右|一刻|三刻|[ap]m\b/i.test(compact))
    return

  const [dayText, extraDay] = text.match(day) ?? []
  const [match, extraClock] = text.matchAll(clock)
  if (!match || extraClock || extraDay) return
  if (/(?:不是|并非|别在|不要在)\s*$/.test(text.slice(0, match.index))) return
  const [, period, hourText] = match
  const end = match.index + match[0].length
  if (/^\s*[:\d秒点时]/.test(text.slice(end))) return

  // Rejoin separated dates ("明天提醒我晚上十点") and avoid treating
  // 24-hour notation ("今晚22:00") as a second PM conversion.
  const date = (dayText?.[0] ?? '今') + '天'
  const raw = match[0].slice(match[0].indexOf(hourText)).replace(/\s/g, '')
  const marker = period === '早' ? '早上' : period === '晚' ? '晚上' : period
  const expression = date + (Number(hourText) > 12 ? '' : (marker ?? '')) + raw
  const [hit] = zh.hans.parse(expression, { instant: now, timezone: 480 })
  if (!hit || hit.end || hit.text !== expression || !hit.start.isCertain('hour')) return
  const hour = hit.start.get('hour')!
  if (!marker && !raw.includes(':') && hour > 0 && hour <= 12) return
  if (marker === '下午' && (hour < 13 || hour > 18)) return
  if (marker === '晚上' && hour < 18) return
  if (marker === '中午' && (hour < 11 || hour > 13)) return
  if (
    marker &&
    ['早上', '上午', '凌晨'].includes(marker) &&
    (hour >= 12 || /^(12|十二)$/.test(hourText))
  )
    return
  return { fragment: input.slice(match.index, end).trim(), due: hit.date() }
}

export const findTime = (input: string) => parseReminder(input, new Date())?.fragment
export function reminderTime(input: string, now: Date) {
  const due = parseReminder(input, now)?.due
  return due && due > now ? due.toISOString() : undefined
}
