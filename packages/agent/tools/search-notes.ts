import { tool } from 'ai'
import { z } from 'zod'
import { noteTools } from '../catalog.ts'
import type { ToolContext } from './context.ts'

const spec = noteTools.find((t) => t.id === 'search_notes')!
export const searchSchema = {
  description: spec.description,
  inputSchema: z.strictObject({
    query: z.string().trim().min(1).max(80).describe(spec.properties.query.description!),
  }),
}

export function searchNotes({ search, path, sources, events }: ToolContext) {
  return tool({
    ...searchSchema,
    execute: async ({ query }) => {
      path?.push('search_notes')
      const hits = await search(query)
      for (const hit of hits) sources.set(hit.id, hit)
      events.push({ tool: 'search_notes', query, ids: hits.map((hit) => hit.id) })
      return hits
    },
  })
}
