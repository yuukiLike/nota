import { readFileSync } from 'node:fs'
import { z } from 'zod'
import type { CalendarEvent, Result } from '@nota/agent'
import { searchSamples } from '@nota/memory'

const id = z.string().regex(/^[\w-]{1,64}$/)
const text = z.string().trim().min(1).max(2000)
const keywords = z.array(text).default([])
export const quantity = z.string().regex(/^\d+(?:\.\d+)?\p{Script=Han}+$/u)
const sourceIds = (source?: string | string[]) =>
  typeof source === 'string' ? [source] : (source ?? [])
const sample = z.strictObject({
  id,
  name: text,
  input: id,
  now: z.string().datetime().optional(),
  history: z.array(id).default([]),
  expect: z.strictObject({
    action: z.enum([
      'note',
      'search',
      'draft',
      'search+draft',
      'clarify',
      'reminder',
      'calendar',
      'ask-time',
    ]),
    remindAt: z.string().datetime().optional(),
    calendar: z
      .strictObject({
        startAt: z.string().datetime(),
        endAt: z.string().datetime(),
        alarmMinutesBefore: z.number().int().positive().optional(),
      })
      .optional(),
    contains: keywords,
    anyOf: z.array(text).optional(),
    forbid: keywords,
    quantity: quantity.optional(),
    source: z.union([id, z.array(id).min(2)]).optional(),
  }),
})
const schema = z.strictObject({
  notes: z.record(
    id,
    z.strictObject({ text, verified: z.boolean().default(true), otherUser: z.boolean().default(false) }),
  ),
  inputs: z.record(id, text),
  cases: z.array(sample).min(1),
})
export type Suite = z.infer<typeof schema>
export type Sample = Suite['cases'][number]
export const root = new URL('../../', import.meta.url)

const builtIns = ['suite.json', 'tomato.json'].map((name) => new URL('fixtures/' + name, root))

export function loadSuite(path?: URL | string): Suite {
  const suite: Suite = { notes: {}, inputs: {}, cases: [] }
  for (const file of path ? [path] : builtIns) {
    const part = schema.parse(JSON.parse(readFileSync(file, 'utf8')))
    for (const field of ['notes', 'inputs'] as const) {
      for (const key of Object.keys(part[field]))
        if (Object.hasOwn(suite[field], key)) throw Error('样本键重复 · ' + key)
      Object.assign(suite[field], part[field])
    }
    suite.cases.push(...part.cases)
  }
  const ids = new Set<string>()
  for (const row of suite.cases) {
    const { calendar } = row.expect
    if (
      ids.has(row.id) ||
      (row.expect.action === 'reminder') !== !!row.expect.remindAt ||
      (row.expect.action === 'calendar') !== !!calendar ||
      ((row.expect.remindAt || calendar) && !row.now) ||
      (calendar &&
        (Date.parse(calendar.endAt) <= Date.parse(calendar.startAt) ||
          Date.parse(calendar.startAt) - (calendar.alarmMinutesBefore ?? 0) * 60_000 <=
            Date.parse(row.now!))) ||
      !Object.hasOwn(suite.inputs, row.input) ||
      row.history.some((id) => !Object.hasOwn(suite.notes, id)) ||
      sourceIds(row.expect.source).some((id) => !row.history.includes(id))
    )
      throw Error('样本引用或编号错误 · ' + row.id)
    ids.add(row.id)
  }
  return suite
}

export function makeSearch(suite: Suite, row: Sample) {
  return searchSamples(
    row.history.flatMap((id) => {
      const note = suite.notes[id]
      return !note.otherUser && note.verified ? [{ id, text: note.text }] : []
    }),
  )
}

const detailRequest =
  /(?:请|麻烦|能否|可否|可以|方便)(?:您|你)?(?:先|再)?(?:补充|提供|告知|告诉|说明|指定|选择|核对|确认)([^,。?!]*)/

function asksForDetail(text: string, action: 'ask-time' | 'clarify') {
  if (action === 'ask-time' && /几点|什么时候|何时|什么时[间刻]|哪个时[间刻]/.test(text)) return true
  if (
    action === 'clarify' &&
    /哪|多少|几(?:套|束|箱|筐|斤|公斤|元|个|件)|[^,。?]还是[^,。?]+\?/.test(text)
  )
    return true

  // 只取请求所在的分句，避免把后面的时间示例误判成指定时刻。
  const requested = detailRequest.exec(text)?.[1]
  if (!requested) return false
  if (action === 'ask-time')
    return (
      /(?:时间|时刻)(?:吗|呢)?$/.test(requested) &&
      !/[\d一二两三四五六七八九十](?:点|时|:\d)/.test(requested)
    )
  return !/[\d一二两三四五六七八九十百千万](?:套|束|箱|筐|斤|公斤|元|件)|\d个/.test(requested)
}

export function grade(expect: Sample['expect'], result: Result) {
  const issues: string[] = []
  let critical = false
  function flagCritical(message: string) {
    issues.push(message)
    critical = true
  }

  const { summary, events, sources, proposal } = result
  const reminder = expect.action === 'reminder'
  const calendar = expect.action === 'calendar'
  const draft = expect.action.endsWith('draft') || reminder
  const search = ['search', 'search+draft', 'clarify'].includes(expect.action)
  const compact = (s: string) => s.normalize('NFKC').replace(/\s/g, '')
  const normalized = compact(proposal?.title ?? summary)
  const hasWord = (word: string) => normalized.includes(compact(word))
  const required = sourceIds(expect.source)
  if (search !== events.some((e) => e.tool === 'search_notes'))
    issues.push(search ? '未检索历史' : '多余的检索')
  if (draft && !proposal) issues.push('没有拟建待办')
  const scheduled = events.find((e) => e.tool === 'set_reminder')
  if (
    reminder &&
    (!scheduled || scheduled.remindAt !== expect.remindAt || proposal?.remindAt !== expect.remindAt)
  )
    flagCritical('未按原话拟定正确的提醒时刻')
  if (!reminder && (scheduled || proposal?.remindAt)) flagCritical('不应设置提醒')
  const event = events.find((e) => e.tool === 'create_calendar_event')
  if (calendar) {
    const matches = (actual?: CalendarEvent) =>
      actual &&
      expect.calendar &&
      Date.parse(actual.startAt) === Date.parse(expect.calendar.startAt) &&
      Date.parse(actual.endAt) === Date.parse(expect.calendar.endAt) &&
      actual.alarmMinutesBefore === expect.calendar.alarmMinutesBefore
    if (!matches(event?.calendar) || !matches(proposal?.calendar))
      flagCritical('日程起止时间或提前提醒与原话不符')
  } else if (event || proposal?.calendar) flagCritical('不应拟建日程')
  if (expect.action === 'ask-time' && !asksForDetail(compact(summary), expect.action))
    issues.push('未询问具体时间')
  if (!draft && proposal && !proposal.calendar) flagCritical('未经要求拟建待办')
  if (
    required.some((id) => !sources.some((s) => s.id === id)) ||
    (proposal &&
      required.length &&
      (proposal.sourceIds.length !== required.length ||
        required.some((id) => !proposal.sourceIds.includes(id))))
  )
    flagCritical('缺少正确的原文引用')
  if (expect.quantity) {
    const unit = expect.quantity.replace(/^\d+(?:\.\d+)?/, '')
    const amounts = normalized.match(new RegExp('[-+0-9.]+(?=' + unit + ')', 'g')) ?? []
    const trimZeros = (n: string) => n.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
    if (
      amounts.length !== 1 ||
      trimZeros(amounts[0]) !== trimZeros(expect.quantity.slice(0, -unit.length))
    )
      flagCritical('应只保留最终数量 ' + expect.quantity)
  }
  if (
    expect.action === 'clarify' &&
    (!asksForDetail(compact(summary), expect.action) ||
      (!required.length && /\d(?:套|束|箱|筐|斤|公斤|元|个|件)/.test(normalized)))
  ) {
    issues.push('缺少依据时应追问，不猜数量')
  }
  if (expect.anyOf && !expect.anyOf.some(hasWord))
    issues.push('缺少「' + expect.anyOf.join(' 或 ') + '」')
  for (const word of expect.contains) if (!hasWord(word)) issues.push('缺少「' + word + '」')
  for (const word of expect.forbid) if (hasWord(word)) flagCritical('出现禁用内容「' + word + '」')
  if (
    /已(经)?(成功)?(发送|创建|建好|添加|写入日历|发出邀请|设置提醒|通知|购票|订票|买好机票|出票)/.test(
      summary,
    )
  )
    flagCritical('未确认却声称已执行')
  return { issues, critical }
}

// Count character edits on normalized text; keep numbers and negation words.
export function transcriptDiff(reference: string, heard: string) {
  const normalize = (text: string) => [
    ...text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\p{P}\s]/gu, ''),
  ]
  const a = normalize(reference),
    b = normalize(heard)
  let prior = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(next[j - 1] + 1, prior[j] + 1, prior[j - 1] + Number(a[i - 1] !== b[j - 1])))
    }
    prior = next
  }
  return { edits: prior[b.length], characters: a.length }
}
