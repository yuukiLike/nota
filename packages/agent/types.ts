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
