export type Note = { id: string; text: string }
export type Event =
  | { tool: 'search_notes'; query: string; ids: string[] }
  | { tool: 'create_todo'; title: string; sourceIds: string[] }
export type Result = {
  summary: string
  events: Event[]
  sources: Note[]
  proposal?: { title: string; sourceIds: string[] }
  tokens: number | null
  calls: number
}

export type Search = (query: string) => Promise<Note[]>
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
