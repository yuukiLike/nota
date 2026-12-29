import { tool } from 'ai'
import { z } from 'zod'
import { noteTools } from '../catalog.ts'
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
      const reminder = reminderProposal(input, args.time, now, proposal(args, context))
      if ('remindAt' in reminder) events.push({ tool: 'set_reminder', ...reminder })
      return reminder
    },
  })
}
