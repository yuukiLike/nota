import { generateText, hasToolCall, isStepCount } from 'ai'
import { noteTools } from './catalog.ts'
import { notaModel } from './providers/sdk.ts'
import { bindTools, type ToolName } from './tools/index.ts'
import { InvalidOutput, type Model, type Result, type Search, type Note } from './types.ts'

const terminal = noteTools.filter((t) => t.access === 'propose').map((t) => t.id)

export async function runAgent(
  input: string,
  system: string,
  ask: Model,
  search: Search,
  options: { tools?: string[]; rounds?: number; path?: string[]; now?: Date } = {},
): Promise<Result> {
  const { tools, path, now = new Date() } = options
  const sources = new Map<string, Note>()
  const events: Result['events'] = []
  const actions = bindTools({ input, now, search, sources, events, path })
  const provider = notaModel(ask, tools, path)
  const limit = Math.min(options.rounds ?? 3, 3)
  if (!Number.isInteger(limit) || limit < 1) throw new InvalidOutput('超过工具调用上限')
  const { finalStep, steps } = await generateText({
    model: provider.model,
    system,
    prompt: input,
    tools: actions,
    activeTools: (Object.keys(actions) as ToolName[]).filter((k) => !tools || tools.includes(k)),
    maxRetries: 0,
    stopWhen: [
      isStepCount(limit),
      hasToolCall(...terminal),
      // Never send validation errors or database failures back to the model.
      ({ steps }) => steps.at(-1)!.content.some((part) => part.type === 'tool-error'),
    ],
  })
  for (const part of finalStep.content) {
    if (part.type === 'tool-call' && part.invalid) throw new InvalidOutput('工具参数无效')
    if (part.type === 'tool-error') {
      if (part.error instanceof Error) throw part.error
      throw new InvalidOutput('工具未返回有效结果')
    }
  }
  const base = {
    events,
    sources: [...sources.values()],
    calls: steps.length,
    tokens: provider.tokens(),
  }
  const last = finalStep.toolResults[0]
  if (last?.dynamic) throw new InvalidOutput('请求了未提供的工具')
  if (last?.toolName === 'search_notes') throw new InvalidOutput('超过工具调用上限')
  if (last) {
    const draft = last.output
    if ('question' in draft) return { ...base, summary: draft.question }
    if ('schedule' in draft) {
      const { schedule, ...proposal } = draft
      return { ...base, summary: '待确认 · ' + proposal.title + ' · ' + schedule, proposal }
    }
    return { ...base, summary: '待确认 · ' + draft.title, proposal: draft }
  }
  const text = finalStep.text.trim()
  const summary = text.replace(/^答[：:]\s*/, '')
  if (!summary) throw new InvalidOutput('模型没有返回有效内容')
  if (text !== summary && !events.length) return { ...base, kind: 'answer', summary }
  return { ...base, summary }
}
