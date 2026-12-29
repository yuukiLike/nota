import { z } from 'zod'
import { InvalidOutput, ServiceError, type Model } from '../types.ts'
import { tools } from '../tools/index.ts'
import { miniMax, type Config } from './config.ts'
import { send } from './request.ts'

const reply = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({
          content: z.string().max(8000).nullish(),
          reasoning_content: z.string().max(64000).nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string().min(1),
                type: z.literal('function'),
                function: z.object({ name: z.string(), arguments: z.string().max(8000) }),
              }),
            )
            .nullish()
            .transform((calls) => calls ?? undefined),
        }),
      }),
    )
    .min(1),
  usage: z.object({ total_tokens: z.number().nonnegative() }).nullish(),
})
export function chatModel(config: Config): Model {
  const isMiniMax = Object.values(miniMax).includes(config.base)
  const options = isMiniMax
    ? {
        max_completion_tokens: 4096,
        reasoning_effort: 'low',
        ...(config.model === 'MiniMax-M4' ? { parallel_tool_calls: false } : {}),
      }
    : { temperature: 0, max_tokens: 512 }
  return async (messages, allowed) => {
    const available = tools.filter((t) => !allowed || allowed.includes(t.function.name))
    const functions = available.length ? { tools: available, tool_choice: 'auto' } : {}
    const raw = await send(
      config,
      '/chat/completions',
      JSON.stringify({ messages, model: config.model, ...functions, ...options }),
    )
    if (raw?.error || raw?.base_resp?.status_code) throw new ServiceError('模型服务拒绝了请求')
    const parsed = reply.safeParse(raw)
    if (!parsed.success) throw new InvalidOutput('模型响应结构无效')
    const { message, finish_reason } = parsed.data.choices[0]
    if (finish_reason === 'length') throw new InvalidOutput('模型达到输出上限，结果不完整')
    return { message, tokens: parsed.data.usage?.total_tokens }
  }
}
