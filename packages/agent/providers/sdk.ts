import type { LanguageModelV4, LanguageModelV4Content, LanguageModelV4Prompt } from '@ai-sdk/provider'
import { InvalidOutput, type Message, type Model } from '../types.ts'
import { noteTools } from '../catalog.ts'

// AI SDK owns the conversation. Preserve the provider's exact assistant turns
// (including MiniMax reasoning) in this invocation only, never in a public result.
function toChat(prompt: LanguageModelV4Prompt, replies: Message[]): Message[] {
  let turn = 0
  return prompt.map((m): Message => {
    if (m.role === 'system') return { role: 'system', content: m.content }
    if (m.role === 'assistant') return replies[turn++]
    const part = m.content[0]
    if (part.type === 'text') return { role: 'user', content: part.text }
    if (part.type === 'tool-result' && part.output.type === 'json')
      return { role: 'tool', tool_call_id: part.toolCallId, content: JSON.stringify(part.output.value) }
    throw new InvalidOutput('工具没有返回有效结果')
  })
}

export function notaModel(ask: Model, allowed?: string[], path?: string[]) {
  const replies: Message[] = []
  let tokens: number | null = 0
  const model: LanguageModelV4 = {
    specificationVersion: 'v4',
    provider: 'nota',
    modelId: 'chat',
    supportedUrls: {},
    doStream() {
      throw new Error('便签使用非流式响应')
    },
    async doGenerate({ prompt }) {
      path?.push('model')
      const { message, tokens: used } = await ask(toChat(prompt, replies), allowed)
      tokens = tokens === null || used == null ? null : tokens + used
      const actions = message.tool_calls ?? []
      // Reject parallel or unauthorized calls before the SDK can execute any of them.
      if (actions.length > 1) throw new InvalidOutput('同一轮请求了多个工具')
      const call = actions[0]
      let content: LanguageModelV4Content
      if (call) {
        const toolName = call.function.name
        if (allowed && !allowed.includes(toolName)) throw new InvalidOutput('此 Agent 未授权该工具')
        if (!noteTools.some((t) => t.id === toolName)) throw new InvalidOutput('请求了未提供的工具')
        content = { type: 'tool-call', toolCallId: call.id, toolName, input: call.function.arguments }
      } else {
        const text = message.content?.trim()
        if (!text) throw new InvalidOutput('模型没有返回摘要')
        content = { type: 'text', text }
      }
      replies.push({ ...message, role: 'assistant', content: message.content ?? null })
      return {
        content: [content],
        finishReason: { unified: call ? 'tool-calls' : 'stop', raw: undefined },
        // The wire format only exposes a total. Never invent input/output token splits.
        usage: {
          inputTokens: {
            total: undefined,
            noCache: undefined,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: { total: undefined, text: undefined, reasoning: undefined },
        },
        warnings: [],
      }
    },
  }
  return { model, tokens: () => tokens }
}
