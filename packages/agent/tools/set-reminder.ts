import { tool } from 'ai'
import { z } from 'zod'
import { noteTools } from '../catalog.ts'
import { wantsCalendar } from '../calendar.ts'
import { reminderProposal } from '../reminders/proposal.ts'
import { proposal, type ToolContext } from './context.ts'
import { todoSchema } from './create-todo.ts'

const spec = noteTools.find((t) => t.id === 'set_reminder')!
export const reminderSchema = {
  description: spec.description,
  inputSchema: z.strictObject({
    title: todoSchema.inputSchema.shape.title.describe(spec.properties.title.description!),
    time: z.string().trim().max(80).describe(spec.properties.time.description!),
    source_ids: todoSchema.inputSchema.shape.source_ids,
  }),
}

export function setReminder(context: ToolContext) {
  return tool({
    ...reminderSchema,
    execute: async (args) => {
      const { input, now, events, path } = context
      path?.push('set_reminder')
      if (wantsCalendar(input)) return { question: '请确认要写入个人日历的日期、时刻和事项。' }
      const reminder = reminderProposal(input, args.time, now, proposal(args, context))
      if ('remindAt' in reminder) events.push({ tool: 'set_reminder', ...reminder })
      return reminder
    },
  })
}
