import { z } from 'zod'
import { readFileSync } from 'node:fs'

export const prompt = (name: 'baseline' | 'candidate') =>
  readFileSync(new URL('../../prompts/' + name + '.txt', import.meta.url), 'utf8').trim()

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
type Call = { id: string; type: 'function'; function: { name: string; arguments: string } }
export type Message = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_call_id?: string
  tool_calls?: Call[]
}
export type Model = (messages: Message[]) => Promise<{
  message: { content?: string | null; tool_calls?: Call[] }
  tokens?: number
}>

export class InvalidOutput extends Error {}
export class ServiceError extends Error {}

const schemas = {
  search_notes: z.object({ query: z.string().trim().min(1).max(80) }).strict(),
  create_todo: z
    .object({
      title: z.string().trim().min(1).max(120),
      source_ids: z.array(z.string().min(1).max(80)).max(5),
    })
    .strict(),
}
function tool(name: string, description: string, properties: Record<string, unknown>) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: {
        type: 'object',
        properties,
        required: Object.keys(properties),
        additionalProperties: false,
      },
    },
  }
}
export const tools = [
  tool('search_notes', '检索本人已核对的历史原话。按简短项目名查询。', { query: { type: 'string' } }),
  tool('create_todo', '向用户提议一条待确认的站内待办，不会直接写入。', {
    title: { type: 'string' },
    source_ids: {
      type: 'array',
      items: { type: 'string' },
      description: '引用本次检索得到的记录 ID，直接拟建用空数组',
    },
  }),
]

// No expected answers or unchecked history enter the model context.
export async function runAgent(
  input: string,
  system: string,
  ask: Model,
  search: Search,
): Promise<Result> {
  const messages: Message[] = [
    { role: 'system', content: system },
    { role: 'user', content: input },
  ]
  const events: Event[] = []
  const found = new Map<string, Note>()
  let tokens: number | null = 0
  for (let calls = 1; calls <= 3; calls++) {
    const turn = await ask(messages)
    tokens = tokens !== null && turn.tokens !== undefined ? tokens + turn.tokens : null
    const { content, tool_calls: actions = [] } = turn.message
    const trace = { tokens, calls, events, sources: [...found.values()] }
    if (!actions.length) {
      if (!content?.trim()) throw new InvalidOutput('模型没有返回摘要')
      return { ...trace, summary: content.trim() }
    }
    if (actions.length !== 1) throw new InvalidOutput('同一轮请求了多个工具')
    const action = actions[0]
    let args: unknown
    try {
      args = JSON.parse(action.function.arguments)
    } catch {
      throw new InvalidOutput('工具参数不是 JSON')
    }

    if (action.function.name === 'search_notes') {
      const parsed = schemas.search_notes.safeParse(args)
      if (!parsed.success) throw new InvalidOutput('检索参数无效')
      const { query } = parsed.data
      const hits = await search(query)
      hits.forEach((hit) => found.set(hit.id, hit))
      events.push({ tool: 'search_notes', query, ids: hits.map((n) => n.id) })
      messages.push(
        { role: 'assistant', content: content ?? null, tool_calls: actions },
        { role: 'tool', tool_call_id: action.id, content: JSON.stringify(hits) },
      )
      continue
    }
    if (action.function.name !== 'create_todo') throw new InvalidOutput('请求了未提供的工具')
    const parsed = schemas.create_todo.safeParse(args)
    if (!parsed.success) throw new InvalidOutput('拟建待办参数无效')
    const { title, source_ids: sourceIds } = parsed.data
    if ((events.length && !sourceIds.length) || sourceIds.some((id) => !found.has(id))) {
      throw new InvalidOutput('拟建的引用缺失或未经检索')
    }
    events.push({ tool: 'create_todo', title, sourceIds })
    // Freeze the request. The HTTP confirmation path alone can write a todo.
    return { ...trace, summary: '待确认 · ' + title, proposal: { title, sourceIds } }
  }
  throw new InvalidOutput('超过工具调用上限')
}

export { localModel } from './local.ts'
export { chatModel, transcribe, provider } from './provider.ts'
export { validWav } from './audio.ts'
