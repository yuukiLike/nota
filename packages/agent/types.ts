import type { Note } from '@nota/memory/types'

export type { Note, Search } from '@nota/memory/types'

export type CalendarEvent = { startAt: string; endAt: string; alarmMinutesBefore?: number }

export type Event =
  | { tool: 'search_notes'; query: string; ids: string[] }
  | { tool: 'create_todo'; title: string; sourceIds: string[] }
  | { tool: 'set_reminder'; title: string; sourceIds: string[]; remindAt: string }
  | { tool: 'create_calendar_event'; title: string; sourceIds: string[]; calendar: CalendarEvent }
export type Result = {
  kind?: 'answer'
  summary: string
  events: Event[]
  sources: Note[]
  proposal?: { title: string; sourceIds: string[]; remindAt?: string; calendar?: CalendarEvent }
  tokens: number | null
  calls: number
}

export type Call = { id: string; type: 'function'; function: { name: string; arguments: string } }
export type Message = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  reasoning_content?: string | null
  tool_call_id?: string
  tool_calls?: Call[]
}
export type Model = (
  messages: Message[],
  allowed?: string[],
) => Promise<{
  message: { content?: string | null; reasoning_content?: string | null; tool_calls?: Call[] }
  tokens?: number
}>

export class InvalidOutput extends Error {}
export class ServiceError extends Error {}
