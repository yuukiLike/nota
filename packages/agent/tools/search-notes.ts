import { tool } from 'ai'
import { z } from 'zod'
import { noteTools } from '../catalog.ts'
import { compact } from '../intent.ts'
import { stockQuestion } from '../stock.ts'
import { InvalidOutput } from '../types.ts'
import type { ToolContext } from './context.ts'

const spec = noteTools.find((t) => t.id === 'search_notes')!
export const searchSchema = {
  description: spec.description,
  inputSchema: z.strictObject({
    query: z.string().trim().max(80).describe(spec.properties.query.description!),
  }),
}

function asksForRecap(input: string) {
  const text = compact(input)
  const records = /记录|便签|笔记|对话|原话|录音|(?:记|存|说|聊|写)(?:下|过|了|的|入)/
  const recap = /最近|之前|上次|刚才|上回|先前|过去|历史|近几|上一条|前几条|最新|回顾|哪些|什么/
  return records.test(text) && recap.test(text)
}

export function searchNotes({ input, now, search, path, sources, events }: ToolContext) {
  return tool({
    ...searchSchema,
    execute: async ({ query }) => {
      // An empty substring matches every note. Only allow an explicit request for a recap.
      if (!query && !asksForRecap(input))
        throw new InvalidOutput('请提供要查的关键词，或明确要回顾最近记录')
      path?.push('search_notes')
      // The original request fixes the day. No new date argument is exposed to models.
      const day = stockQuestion(input)?.product === query ? now : undefined
      const hits = await search(query, day)
      for (const hit of hits) sources.set(hit.id, hit)
      events.push({ tool: 'search_notes', query, ids: hits.map((hit) => hit.id) })
      return hits
    },
  })
}
