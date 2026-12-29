import { tool } from 'langchain'
import { convertToOpenAITool } from '@langchain/core/utils/function_calling'
import { z } from 'zod'
import { noteTools } from './catalog.ts'
import { InvalidOutput, type Note, type Search } from './types.ts'

const search = noteTools.find((t) => t.id === 'search_notes')!
const todo = noteTools.find((t) => t.id === 'create_todo')!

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

// A tool can only propose a pending todo. The ledger owns the confirmation and write.
export const createTodo = tool(
  ({ title, source_ids: sourceIds }, { context }) => {
    const { searched, sources }: { searched: boolean; sources: Note[] } = context
    if ((searched && !sourceIds.length) || sourceIds.some((id) => !sources.some((n) => n.id === id))) {
      throw new InvalidOutput('拟建的引用缺失或未经检索')
    }
    return { title, sourceIds }
  },
  {
    name: 'create_todo',
    description: todo.description,
    schema: z.strictObject({
      title: z.string().trim().min(1).max(120).describe(todo.properties.title.description!),
      source_ids: z
        .array(z.string().min(1).max(80))
        .max(5)
        .describe(todo.properties.source_ids.description!),
    }),
  },
)

export const tools = [searchNotes, createTodo].map((t) => convertToOpenAITool(t))
