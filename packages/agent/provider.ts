import { z } from 'zod'
import { InvalidOutput, ServiceError, tools, type Model } from './index.ts'

// Endpoints and credentials are controlled exclusively by the server environment.
export function provider(profile: 'A' | 'B' | 'ASR') {
  const env = (key: string) =>
    process.env['NOTA_' + profile + '_' + key] ||
    (profile === 'B' ? process.env['NOTA_A_' + key] : undefined)
  const base = env('URL')?.replace(/\/+$/, '')
  const model = env('MODEL')
  const key = profile === 'B' && process.env.NOTA_B_URL ? process.env.NOTA_B_KEY : env('KEY')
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
        message: z.object({
          content: z.string().max(8000).nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string().min(1),
                type: z.literal('function'),
                function: z.object({ name: z.string(), arguments: z.string().max(8000) }),
              }),
            )
            .optional(),
        }),
      }),
    )
    .min(1),
  usage: z.object({ total_tokens: z.number().nonnegative() }).nullish(),
})
export function chatModel(config: Config): Model {
  return async (messages) => {
    const parsed = reply.safeParse(
      await send(
        config,
        '/chat/completions',
        JSON.stringify({
          messages,
          tools,
          model: config.model,
          temperature: 0,
          tool_choice: 'auto',
          max_tokens: 512,
        }),
      ),
    )
    if (!parsed.success) throw new InvalidOutput('模型响应结构无效')
    return { message: parsed.data.choices[0].message, tokens: parsed.data.usage?.total_tokens }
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
