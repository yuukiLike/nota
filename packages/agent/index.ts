import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { Annotation, describeGraph, END, recordNodes, START, StateGraph } from './runtime.ts'
import { createTodo, searchNotes } from './tools.ts'
import {
  InvalidOutput,
  type Call,
  type Event,
  type Message,
  type Model,
  type Note,
  type Result,
  type Search,
} from './types.ts'

export * from './types.ts'
export { tools } from './tools.ts'
export { localModel } from './local.ts'
export { chatModel, transcribe, provider } from './provider.ts'
export { validWav } from './audio.ts'

export const prompt = (name: 'baseline' | 'candidate') =>
  readFileSync(new URL('../../prompts/' + name + '.txt', import.meta.url), 'utf8').trim()

const State = Annotation.Root({
  messages: Annotation<Message[]>(),
  sources: Annotation<Note[]>(),
  events: Annotation<Event[]>(),
  calls: Annotation<number>(),
  tokens: Annotation<number | null>(),
  action: Annotation<Call>(),
  summary: Annotation<string>(),
  proposal: Annotation<Result['proposal']>(),
})
const Context = z.object({
  ask: z.custom<Model>(),
  search: z.custom<Search>(),
  policy: z.object({ tools: z.array(z.string()), rounds: z.number() }).optional(),
})

// Model arguments are always plain parameters, never a nested LangChain tool call.
function parameters<T>(action: Call, schema: z.ZodType<T>, issue: string): T {
  let value: unknown
  try {
    value = JSON.parse(action.function.arguments)
  } catch {
    throw new InvalidOutput('工具参数不是 JSON')
  }
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new InvalidOutput(issue)
  return parsed.data
}

const notes = new StateGraph({ state: State, context: Context })
  .addNode('model', async (state, { context }) => {
    const { ask, policy } = context!
    if (state.calls >= Math.min(policy?.rounds ?? 3, 3)) throw new InvalidOutput('超过工具调用上限')
    const turn = await ask(state.messages, policy?.tools)
    const stats = {
      calls: state.calls + 1,
      tokens: state.tokens !== null && turn.tokens !== undefined ? state.tokens + turn.tokens : null,
    }
    const { content, tool_calls: actions = [] } = turn.message
    if (!actions.length) {
      if (!content?.trim()) throw new InvalidOutput('模型没有返回摘要')
      return { ...stats, summary: content.trim() }
    }
    if (actions.length !== 1) throw new InvalidOutput('同一轮请求了多个工具')
    const [action] = actions
    const name = action.function.name
    if (policy && !policy.tools.includes(name)) throw new InvalidOutput('此 Agent 未授权该工具')
    if (name !== searchNotes.name && name !== createTodo.name)
      throw new InvalidOutput('请求了未提供的工具')
    const reply: Message = {
      ...turn.message,
      role: 'assistant',
      content: content ?? null,
      tool_calls: actions,
    }
    return { ...stats, action, messages: [...state.messages, reply] }
  })
  .addNode(searchNotes.name, async (state, { context }) => {
    const args = parameters(state.action, searchNotes.schema, '检索参数无效')
    const { query, hits } = await searchNotes.invoke(args, { context: { search: context!.search } })
    const found = new Map(state.sources.map((n) => [n.id, n]))
    hits.forEach((hit) => found.set(hit.id, hit))
    const event: Event = { tool: 'search_notes', query, ids: hits.map((n) => n.id) }
    const reply: Message = { role: 'tool', tool_call_id: state.action.id, content: JSON.stringify(hits) }
    return {
      events: [...state.events, event],
      sources: [...found.values()],
      messages: [...state.messages, reply],
    }
  })
  .addNode(createTodo.name, async (state) => {
    const args = parameters(state.action, createTodo.schema, '待办参数无效')
    const proposal = await createTodo.invoke(args, {
      context: { searched: state.events.length > 0, sources: state.sources },
    })
    const event: Event = { tool: 'create_todo', ...proposal }
    return { events: [...state.events, event], proposal, summary: '待确认 · ' + proposal.title }
  })
  .addEdge(START, 'model')
  .addConditionalEdges('model', (state) => (state.summary ? END : state.action.function.name), [
    END,
    searchNotes.name,
    createTodo.name,
  ])
  .addEdge(searchNotes.name, 'model')
  .addEdge(createTodo.name, END)
  .compile()

export const noteFlow = () => describeGraph(notes)

export async function runAgent(
  input: string,
  system: string,
  ask: Model,
  search: Search,
  policy?: { tools: string[]; rounds: number },
  path?: string[],
): Promise<Result> {
  const messages: Message[] = [
    { role: 'system', content: system },
    { role: 'user', content: input },
  ]
  const { summary, calls, tokens, events, sources, proposal } = await notes.invoke(
    { messages, calls: 0, tokens: 0, events: [], sources: [] },
    { context: { ask, search, policy }, callbacks: recordNodes(path) },
  )
  // The graph's messages contain provider reasoning. Only public fields reach the ledger.
  return { tokens, calls, events, sources, summary, ...(proposal && { proposal }) }
}
