import { tool } from 'ai'
import { z } from 'zod'
import { calendarProposal } from '../calendar.ts'
import { noteTools } from '../catalog.ts'
import { proposal, type ToolContext } from './context.ts'
import { todoSchema } from './create-todo.ts'

const spec = noteTools.find((t) => t.id === 'create_calendar_event')!
export const calendarSchema = {
  description: spec.description,
  inputSchema: z.strictObject({
    title: z.string().trim().min(1).max(120).describe(spec.properties.title.description!),
    source_ids: todoSchema.inputSchema.shape.source_ids,
  }),
}

export function createCalendarEvent(context: ToolContext) {
  return tool({
    ...calendarSchema,
    execute: async (args) => {
      context.path?.push('create_calendar_event')
      const timing = calendarProposal(context.input, context.now)
      if ('question' in timing) return timing
      const draft = { ...proposal(args, context), calendar: timing.calendar }
      context.events.push({ tool: 'create_calendar_event', ...draft })
      return { ...draft, schedule: timing.schedule }
    },
  })
}
