import { InvalidOutput, type Event, type Note, type Search } from '../types.ts'

export type ToolContext = {
  input: string
  now: Date
  search: Search
  sources: Map<string, Note>
  events: Event[]
  path?: string[]
}

// Neither a todo nor a reminder may cite notes outside this run.
export function proposal(
  { title, source_ids: sourceIds }: { title: string; source_ids: string[] },
  { events, sources }: ToolContext,
) {
  if ((events.length && !sourceIds.length) || sourceIds.some((id) => !sources.has(id)))
    throw new InvalidOutput('拟建的引用缺失或未经检索')
  return { title, sourceIds }
}
