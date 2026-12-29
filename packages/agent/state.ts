import { z } from 'zod'
import { Annotation } from './runtime.ts'
import type { Call, Event, Message, Model, Note, Result, Search } from './types.ts'

// Only serializable data belongs to a run. Model and search are bound per request.
export const NoteState = Annotation.Root({
  messages: Annotation<Message[]>(),
  sources: Annotation<Note[]>(),
  events: Annotation<Event[]>(),
  calls: Annotation<number>(),
  tokens: Annotation<number | null>(),
  action: Annotation<Call>(),
  summary: Annotation<string>(),
  proposal: Annotation<Result['proposal']>(),
})

export const NoteContext = z.object({
  ask: z.custom<Model>(),
  search: z.custom<Search>(),
  policy: z.object({ tools: z.array(z.string()), rounds: z.number() }).optional(),
})
