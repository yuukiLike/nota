import type { Model, Note } from '../types.ts'
import { calendarRequest, wantsCalendar } from '../calendar.ts'
import { findTime } from '../reminders/time.ts'
import { refusesAction, todoSubject } from '../intent.ts'
import { stockQuestion, stockSummary } from '../stock.ts'

// Separate line items and loss counts are not revisions of one order.
function counts(text: string, legacy: boolean) {
  const values = [...text.matchAll(/\d+(?:\.\d+)?\s*(套|束|件|箱|台|包|本|个|支|份|筐|斤|公斤)/g)]
  const revised =
    values.length > 1 &&
    values.slice(1).every((match, i) => {
      const prior = values[i]
      return (
        prior[1] === match[1] &&
        /改成|改为|改到|更正|不对|说错|最后(?:定|要|用)|最终(?:定|要|为)/.test(
          text.slice(prior.index + prior[0].length, match.index),
        )
      )
    })
  return { revised, amounts: revised ? [values.at(legacy ? 0 : -1)![0]] : values.map((v) => v[0]) }
}
function call(name: string, args: object) {
  return {
    message: {
      tool_calls: [
        {
          id: 'demo-' + name,
          type: 'function' as const,
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    },
  }
}
const answer = (content: string) => ({ message: { content } })
function project(input: string) {
  const stripped = input.replace(
    /^(请|帮我|按|按照|查询|查一?下|搜索|关于|查查|找找|查|找|之前的|我想知道)+/,
    '',
  )
  return (
    stripped.split(/试单|项目|上次|之前|最后|最初|最终|的|有几|几套|相关|[？?，。]/)[0].trim() ||
    stripped
  )
}

// A deliberately small local stand-in. "legacy" exposes two typical mistakes for
// exercising the comparison UI. It never pretends to evaluate a model or prompt.
export function localModel(legacy = false): Model {
  return async (messages) => {
    const input = messages.find((m) => m.role === 'user')!.content!
    const previous = messages.at(-1)!
    if (wantsCalendar(input)) {
      const event = calendarRequest(input)
      if ('question' in event) return answer(event.question)
      return call('create_calendar_event', { title: event.title, source_ids: [] })
    }
    const wantsTodo =
      /待办|帮我(?:添加|建|创建|安排)|(?:需要|得|记得)(?:先)?(?:买|订|联系|准备|取|送)/.test(input) &&
      !refusesAction(input, 'todo')
    const wantsHistory =
      /查|搜索|最后.*(?:定|几)|几套|之前|多少|历史|找找|上次|哪天/.test(input) && !/只记/.test(input)
    const stock = stockQuestion(input)
    if (stock) {
      if (!stock.product)
        return answer('请确认要核算的品名和日期。要按上海时间今天的收货和销售记录算吗？')
      if (previous.role !== 'tool') return call('search_notes', { query: stock.product })
      return answer(stockSummary(stock.product, JSON.parse(previous.content!)))
    }
    if (previous.role === 'tool') {
      const hits: Note[] = JSON.parse(previous.content!)
      if (!hits.length) return answer('没有找到可用原话，请补充项目名或提供具体内容。')
      const quantities = hits.map((n) => counts(n.text, legacy).amounts)
      if (
        quantities.some((q) => q.length > 1) ||
        new Set(quantities.flat().map((q) => q.replace(/\s/g, ''))).size > 1
      )
        return answer('查到多个数量，请先选择要引用的原话和数量。')
      const note = hits[0]
      const amount = quantities[0][0]
      if (!wantsTodo) return answer(amount ? project(input) + '最终为 ' + amount + '。' : note.text)
      if (!amount) return answer('请补充待办的具体内容。')
      const action = input.match(/(?:一条|一个)(.+?)(?:的?待办|，|。|$)/)?.[1] || '跟进'
      return call('create_todo', {
        title: project(input) + ' · ' + action + ' ' + amount,
        source_ids: [note.id],
      })
    }
    if (wantsHistory) return call('search_notes', { query: project(input).slice(0, 80) })
    if (
      !input.includes('待办') &&
      !refusesAction(input, 'reminder') &&
      (/提醒|通知我/.test(input) || (/开会|会议/.test(input) && /点|时|[:：]/.test(input)))
    ) {
      const time = findTime(input)
      if (!time) return answer('请补充明确的提醒日期和时刻，例如明天上午九点。')
      const title = input
        .replace(time, '')
        .replace(/(?:请|帮我)?(?:设置)?提醒我?[：:，,]?/g, '')
        .replace(/^[\s，,：:]+|[。，,！!\s]+$/g, '')
        .trim()
      if (!title) return answer('请补充要提醒的事项。')
      return call('set_reminder', { title, time, source_ids: [] })
    }
    if (wantsTodo) {
      const title = todoSubject(input)
      if (!title) return answer('请补充待办的具体内容。')
      return call('create_todo', { title, source_ids: [] })
    }
    const { revised, amounts } = counts(input, legacy)
    if (revised) return answer(input.split(/先|[0-9]/)[0].trim() + '最终为 ' + amounts[0] + '。')
    return answer(input.replace(/[，。]?(?:只记一下|只记录)。?$/, '') || input)
  }
}
