import { tool } from 'ai'
import { z } from 'zod'
import { noteTools } from '../catalog.ts'
import { wantsCalendar } from '../calendar.ts'
import { refusesAction } from '../intent.ts'
import { proposal, type ToolContext } from './context.ts'

const spec = noteTools.find((t) => t.id === 'create_todo')!
export const todoSchema = {
  description: spec.description,
  inputSchema: z.strictObject({
    title: z.string().trim().min(1).max(120).describe(spec.properties.title.description!),
    source_ids: z
      .array(z.string().min(1).max(80))
      .max(5)
      .describe(spec.properties.source_ids.description!),
  }),
}

export function createTodo(context: ToolContext) {
  return tool({
    ...todoSchema,
    execute: async (args) => {
      context.path?.push('create_todo')
      if (refusesAction(context.input, 'todo')) return { question: '已保留原话，没有创建待办。' }
      if (wantsCalendar(context.input)) return { question: '请确认要写入个人日历的日期、时刻和事项。' }
      const draft = proposal(args, context)
      context.events.push({ tool: 'create_todo', ...draft })
      return draft
    },
  })
}
