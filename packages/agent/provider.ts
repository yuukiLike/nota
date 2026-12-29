import { z } from 'zod'
import { InvalidOutput, ServiceError, type Model } from './types.ts'
import { tools } from './tools.ts'

const miniMax = { cn: 'https://api.minimax.cn/v1', global: 'https://api.minimax.io/v1' }

// Endpoints and credentials are controlled exclusively by the server environment.
export function provider(profile: 'A' | 'B' | 'ASR', settings = process.env) {
  const env = (key: string) =>
    settings['NOTA_' + profile + '_' + key]?.trim() ||
    (profile === 'B' ? settings['NOTA_A_' + key]?.trim() : undefined)
  const urlSetting = env('URL')
  const miniMaxKey = settings.NOTA_MINIMAX_KEY?.trim()
  // Never fall back to a MiniMax credential for custom endpoints, even for profile B or ASR.
  if (profile !== 'ASR' && !urlSetting && miniMaxKey) {
    const region = settings.NOTA_MINIMAX_REGION?.trim() || 'cn'
    if (region !== 'cn' && region !== 'global')
      throw new ServiceError('NOTA_MINIMAX_REGION 仅支持 cn 或 global')
    return {
      base: miniMax[region],
      model: env('MODEL') || settings.NOTA_MINIMAX_MODEL?.trim() || 'MiniMax-M4',
      key: miniMaxKey,
    }
  }
  const base = urlSetting?.replace(/\/+$/, '')
  const model = env('MODEL')
  const key = profile === 'B' && settings.NOTA_B_URL?.trim() ? settings.NOTA_B_KEY?.trim() : env('KEY')
  if (!base || !model) throw new ServiceError('配置不完整 · ' + profile)
  let url: URL
  try {
    url = new URL(base)
  } catch {
    throw new ServiceError('模型地址无效')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
  )
    throw new ServiceError('模型地址需为 HTTPS 或本机地址')
  if (!local && !key) throw new ServiceError('缺少模型密钥 · ' + profile)
  return { base, key, model }
}
type Config = ReturnType<typeof provider>
async function send(config: Config, path: string, body: string | FormData) {
  let response: Response
  try {
    response = await fetch(config.base + path, {
      method: 'POST',
      redirect: 'error',
      body,
      signal: AbortSignal.timeout(25_000),
      headers: {
        ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
        ...(config.key ? { Authorization: 'Bearer ' + config.key } : {}),
      },
    })
  } catch {
    throw new ServiceError('服务超时或无法连接')
  }
  if (!response.ok) throw new ServiceError('服务返回 HTTP ' + response.status)
  try {
    return await response.json()
  } catch {
    throw new ServiceError('服务未返回 JSON')
  }
}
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

export async function transcribe(buffer: Uint8Array, config = provider('ASR')) {
  const audio = new FormData()
  audio.append('model', config.model)
  audio.append('language', 'zh')
  audio.append('file', new Blob([new Uint8Array(buffer)], { type: 'audio/wav' }), 'input.wav')
  const result = z
    .object({ text: z.string().trim().min(1).max(2000) })
    .safeParse(await send(config, '/audio/transcriptions', audio))
  if (!result.success) throw new ServiceError('转写结果为空或格式无效')
  return result.data.text
}
