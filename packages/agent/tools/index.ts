import { convertToOpenAITool } from '@langchain/core/utils/function_calling'
import type { z } from 'zod'
import { InvalidOutput, type Call } from '../types.ts'
import { createTodo } from './create-todo.ts'
import { searchNotes } from './search-notes.ts'

export { createTodo, searchNotes }
export const tools = [searchNotes, createTodo].map((t) => convertToOpenAITool(t))

// Model arguments are always plain parameters, never a nested LangChain tool call.
export function parseToolArgs<T>(action: Call, schema: z.ZodType<T>, issue: string): T {
  let value: unknown
  try {
    value = JSON.parse(action.function.arguments)
  } catch {
    throw new InvalidOutput('工具参数不是 JSON')
  }
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new InvalidOutput(issue)
  return parsed.data
}
