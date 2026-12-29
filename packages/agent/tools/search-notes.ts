import { tool } from 'ai'
import { z } from 'zod'
import { noteTools } from '../catalog.ts'
import { stockQuestion } from '../stock.ts'
import type { ToolContext } from './context.ts'

const spec = noteTools.find((t) => t.id === 'search_notes')!
export const searchSchema = {
  description: spec.description,
  inputSchema: z.strictObject({
    query: z.string().trim().min(1).max(80).describe(spec.properties.query.description!),
  }),
}

export function searchNotes({ input, now, search, path, sources, events }: ToolContext) {
  return tool({
    ...searchSchema,
    execute: async ({ query }) => {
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
