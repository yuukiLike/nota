import { tool } from 'langchain'
import { z } from 'zod'
import { noteTools } from '../catalog.ts'
import type { Search } from '../types.ts'

const search = noteTools.find((t) => t.id === 'search_notes')!

export const searchNotes = tool(
  async ({ query }, { context }) => {
    const lookup: Search = context.search
    return { query, hits: await lookup(query) }
  },
  {
    name: 'search_notes',
    description: search.description,
    schema: z.strictObject({
      query: z.string().trim().min(1).max(80).describe(search.properties.query.description!),
    }),
  },
)
