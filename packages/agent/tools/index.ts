import { z } from 'zod'
import type { ToolContext } from './context.ts'
import { calendarSchema, createCalendarEvent } from './create-calendar-event.ts'
import { createTodo, todoSchema } from './create-todo.ts'
import { searchNotes, searchSchema } from './search-notes.ts'
import { setReminder, reminderSchema } from './set-reminder.ts'

export function bindTools(context: ToolContext) {
  return {
    search_notes: searchNotes(context),
    create_todo: createTodo(context),
    set_reminder: setReminder(context),
    create_calendar_event: createCalendarEvent(context),
  }
}
export type ToolName = keyof ReturnType<typeof bindTools>

// Chat Completions receives the same strict schemas as the AI SDK executors.
const definitions = {
  search_notes: searchSchema,
  create_todo: todoSchema,
  set_reminder: reminderSchema,
  create_calendar_event: calendarSchema,
}
export const tools = Object.entries(definitions).map(([name, { description, inputSchema }]) => ({
  type: 'function' as const,
  function: { name, description, parameters: z.toJSONSchema(inputSchema, { target: 'draft-7' }) },
}))
