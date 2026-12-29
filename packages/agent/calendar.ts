import { formatCalendar } from './catalog.ts'
import { compact, explicitTodo, refusesAction } from './intent.ts'
import { clock, parseReminder } from './reminders/time.ts'
import type { CalendarEvent } from './types.ts'

const destination = '(?:我的)?(?:个人|系统|苹果|Apple|iPhone|macOS|Mac)?(?:日历|日程表?)'
const directive = new RegExp(
  '(?:加[入到进]?|添加到?|[写放存][入进到在]|保存到|记[在到入进]?|建|创建|新建|安排到?|设置)(?:一[条个项])?' +
    destination +
    '(?:事件|安排|里|中|上)?|(?:在|往)' +
    destination +
    '[中里上]?(?:加|添加|创建|新建|安排|记下)|^' +
    destination +
    ':',
  'i',
)
const dayPattern =
  /\d{4}-\d{1,2}-\d{1,2}|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]|[本这下]个?(?:周|星期|礼拜)[一二三四五六日天]|[今明后][天日]|[今明](?=[早晚])/g
const advance =
  /(?:请|帮我)?提前([1-9]\d{0,4}|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九半])个?(分钟|小时|天)(?:提醒我?|通知我)/
const askTime = '请问要安排在未来哪一天、几点（上海时间）？'
const askAlarm = '请说明一次提前提醒的间隔，例如提前一天、两小时或十五分钟提醒我。'
const hour = 3_600_000
type Question = { question: string }
type Request = {
  title: string
  day: string
  start: string
  end?: string
  period?: string
  alarmMinutesBefore?: number
}

export function wantsCalendar(input: string) {
  const text = compact(input)
  return (
    directive.test(text) ||
    (/约|开会|会议|见面|聚餐|吃饭/.test(text) && /提前.*(?:提醒|通知)/.test(text))
  )
}

function minutes(count: string, unit: string) {
  if (count === '半') return unit === '小时' ? 30 : 0
  const digits = count
    .replace('两', '二')
    .replace(/[一二三四五六七八九]/g, (n) => String('零一二三四五六七八九'.indexOf(n)))
  const [tens, ones] = digits.split('十')
  const n = ones === undefined ? Number(digits) : Number(tens || 1) * 10 + Number(ones)
  return n * (unit === '天' ? 1440 : unit === '小时' ? 60 : 1)
}

const otherDate =
  /昨天|前天|周[一二三四五六日天末]|星期|礼拜|[上本这下]个?[周月]|[去今明后]年|[\d一二两三四五六七八九十][天日周月号年]/
const otherTime =
  /全天|时长|持续|小时|分钟|钟头|[\d一二两三四五六七八九十]分|一刻|三刻|上午|下午|早上|晚上|中午|凌晨|傍晚|时区|时间|[ap]m\b|UTC|GMT/i
const uncertain = /推迟|改成|改为|大约|左右|前后|可能|或|并非|不是|待定|暂定/
const noAlarm = /(?:不用|不要|别)(?:设置?)?(?:提醒|通知)我?(?=[,。!]|$)/

// Extract the same fields in the offline model and in the tool. The tool always
// reads the original input again, including any restrictions the model omitted.
export function calendarRequest(input: string): Request | Question {
  const original = compact(input)
  if (noAlarm.test(original) && original.includes('提前')) return { question: askAlarm }
  const text = original
    .replace('上海时间', '')
    .replace(noAlarm, '')
    .replace(/(?:不用|不要|别)(?:发送?|发出)邀请/, '')
  if (
    !wantsCalendar(input) ||
    refusesAction(text, 'reminder') ||
    explicitTodo.test(text) ||
    /取消|(?:不|别|禁止|无需).*(?:日[历程]|提前)|只(?:要|需)?(?:提醒|待办)|不去|别去/.test(text)
  )
    return { question: '已保留原话，没有创建日程。' }
  if (/邀请|发消息|发邮件|通知(?!我)/.test(text))
    return { question: '只能拟定个人日程，不会发送邀请。是否只保存到自己的日历？' }
  if (/每|重复|循环|工作日|隔周|隔天/.test(text))
    return { question: '目前只能拟定一次日程，请指定其中一次的日期和时刻。' }

  const alarm = text.match(advance)
  const alarmMinutesBefore = alarm ? minutes(alarm[1], alarm[2]) : undefined
  const body = text.replace(advance, '').replace(directive, '')
  if (/提前|提醒|通知|闹钟/.test(body) || alarmMinutesBefore === 0) return { question: askAlarm }
  const [day, extra] = body.match(dayPattern) ?? []
  if (!day || extra || /下下|大后天|大后日/.test(body)) return { question: askTime }
  const rest = body.replace(day, '')
  const [start, end, more] = rest.matchAll(clock)
  if (!start) return { question: '请问日程具体几点开始（上海时间）？' }
  if (more) return { question: askTime }
  const until = start.index + start[0].length
  if (end && !/^(?:到|至|[-~—])$/.test(rest.slice(until, end.index))) return { question: askTime }
  const after = rest.slice(end ? end.index + end[0].length : until)
  const subject = rest.slice(0, start.index) + after
  // Never silently discard a second date, duration, correction or time zone.
  if (
    /^[\d:秒分点时前后至~—-]|^到(?:$|[\d一二两三四五六七八九十,。])/.test(after) ||
    otherDate.test(subject) ||
    otherTime.test(subject) ||
    uncertain.test(subject)
  )
    return { question: askTime }
  const title = subject
    .replace(/^(?:请|帮我|给我|替我|把|将|在|安排|一个|一条|的|[,。:!])+/, '')
    .replace(/(?:[,。:!]|请|帮我|给我|的|结束)+$/, '')
  if (!title || title.length > 120) return { question: '请补充简短的日程事项。' }
  return { title, day, start: start[0], end: end?.[0], period: start[1], alarmMinutesBefore }
}

// Anchor the Shanghai calendar day at local noon. Weeks start on Monday,
// including when the request arrives on a Sunday or across New Year.
function reference(day: string, now: Date) {
  const date = new Date(now.getTime() + 8 * hour)
  date.setUTCHours(4, 0, 0, 0)
  if (/^\d/.test(day)) {
    const parts = day.match(/\d+/g)!.map(Number)
    const [year, month, number] = parts.length === 3 ? parts : [date.getUTCFullYear(), ...parts]
    date.setUTCFullYear(year, month - 1, number)
    if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== number) return
  } else if (/周|星期|礼拜/.test(day)) {
    const weekday = '一二三四五六日'.indexOf(day.at(-1)!.replace('天', '日'))
    const monday = date.getUTCDate() - ((date.getUTCDay() + 6) % 7)
    date.setUTCDate(monday + weekday + (day.startsWith('下') ? 7 : 0))
  } else {
    date.setUTCDate(date.getUTCDate() + '今明后'.indexOf(day[0]))
  }
  return date
}

export function calendarProposal(
  input: string,
  now: Date,
): { calendar: CalendarEvent; schedule: string } | Question {
  const request = calendarRequest(input)
  if ('question' in request) return request
  const date = reference(request.day, now)
  if (!date) return { question: askTime }
  const start = parseReminder('今天' + request.start, date)?.due
  if (!start || start <= now) return { question: askTime }
  let end = new Date(start.getTime() + hour)
  if (request.end) {
    const inherit = !request.end.includes(':') && /^[\d零〇一二两三四五六七八九十]/.test(request.end)
    const explicit = parseReminder('今天' + (inherit ? (request.period ?? '') : '') + request.end, date)
    if (!explicit || explicit.due <= start) return { question: '请给出同一天内晚于开始时刻的结束时间。' }
    end = explicit.due
  }
  const calendar: CalendarEvent = { startAt: start.toISOString(), endAt: end.toISOString() }
  const lead = request.alarmMinutesBefore
  if (lead) {
    if (start.getTime() - lead * 60_000 <= now.getTime())
      return { question: '提前提醒的时间已过，请改用更短的提前间隔或更晚的日程。' }
    calendar.alarmMinutesBefore = lead
  }
  return { calendar, schedule: formatCalendar(calendar, !request.end) }
}
