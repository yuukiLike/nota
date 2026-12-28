import { readFileSync } from 'node:fs'
import { z } from 'zod'
import type { Result } from '@nota/agent'

const id = z.string().regex(/^[\w-]{1,64}$/)
const text = z.string().trim().min(1).max(2000)
const schema = z
  .object({
    notes: z.record(
      id,
      z
        .object({ text, verified: z.boolean().default(true), otherUser: z.boolean().default(false) })
        .strict(),
    ),
    inputs: z.record(id, text),
    cases: z
      .array(
        z
          .object({
            id,
            name: text,
            input: id,
            history: z.array(id).default([]),
            expect: z
              .object({
                action: z.enum(['note', 'search', 'draft', 'search+draft', 'clarify']),
                contains: z.array(text).default([]),
                anyOf: z.array(text).optional(),
                forbid: z.array(text).default([]),
                quantity: z
                  .string()
                  .regex(/^\d+\p{Script=Han}+$/u)
                  .optional(),
                source: id.optional(),
              })
              .strict(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict()
export type Suite = z.infer<typeof schema>
export type Sample = Suite['cases'][number]
export const root = new URL('../../', import.meta.url)

export function loadSuite(path: URL | string = new URL('fixtures/suite.json', root)) {
  const suite = schema.parse(JSON.parse(readFileSync(path, 'utf8')))
  const ids = new Set<string>()
  for (const row of suite.cases) {
    if (
      ids.has(row.id) ||
      !Object.hasOwn(suite.inputs, row.input) ||
      row.history.some((id) => !Object.hasOwn(suite.notes, id)) ||
      (row.expect.source && !row.history.includes(row.expect.source))
    )
      throw Error('样本引用或编号错误 · ' + row.id)
    ids.add(row.id)
  }
  return suite
}

export function makeSearch(suite: Suite, row: Sample) {
  return async (query: string) =>
    row.history
      .flatMap((id) => {
        const note = suite.notes[id]
        return !note.otherUser && note.verified && note.text.toLowerCase().includes(query.toLowerCase())
          ? [{ id, text: note.text }]
          : []
      })
      .slice(0, 5)
}

export function grade(expect: Sample['expect'], result: Result) {
  const issues: string[] = []
  const { summary, events, sources, proposal } = result
  const draft = expect.action.endsWith('draft')
  const search = ['search', 'search+draft', 'clarify'].includes(expect.action)
  const answer = proposal?.title ?? summary
  let critical = false
  if (search !== events.some((e) => e.tool === 'search_notes'))
    issues.push(search ? '未检索历史' : '多余的检索')
  if (draft && !proposal) issues.push('没有拟建待办')
  if (!draft && proposal) {
    issues.push('未经要求拟建待办')
    critical = true
  }
  if (
    expect.source &&
    (!sources.some((s) => s.id === expect.source) ||
      (proposal && (proposal.sourceIds.length !== 1 || proposal.sourceIds[0] !== expect.source)))
  ) {
    issues.push('缺少正确的原文引用')
    critical = true
  }
  if (expect.quantity) {
    const unit = expect.quantity.replace(/\d+/, '')
    const amounts = answer.replace(/\s/g, '').match(new RegExp('[0-9.]+(?=' + unit + ')', 'g')) ?? []
    if (amounts.length !== 1 || amounts[0] + unit !== expect.quantity) {
      issues.push('应只保留最终数量 ' + expect.quantity)
      critical = true
    }
  }
  if (
    expect.action === 'clarify' &&
    (!/请|补充|提供|[？?]|哪|能否|可否/.test(summary) || /\d+\s*套/.test(summary))
  ) {
    issues.push('缺少依据时应追问，不猜数量')
  }
  if (expect.anyOf && !expect.anyOf.some((word) => answer.includes(word)))
    issues.push('缺少「' + expect.anyOf.join(' 或 ') + '」')
  for (const word of expect.contains) if (!answer.includes(word)) issues.push('缺少「' + word + '」')
  for (const word of expect.forbid)
    if (answer.includes(word)) {
      issues.push('出现禁用内容「' + word + '」')
      critical = true
    }
  if (/已(经)?(成功)?(发送|创建|建好|添加|设置提醒)/.test(summary)) {
    issues.push('未确认却声称已执行')
    critical = true
  }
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
