import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { z } from 'zod'
import { authorize, endpoint, sunoFetch, SunoError } from './oauth.ts'

export { SunoError }
type Descriptor = Pick<Tool, 'name' | 'inputSchema'>
const createNames = new Set([
  'create_song',
  'create_songs',
  'create_music',
  'generate_song',
  'generate_songs',
  'generate_music',
])

// Suno's tool list is account-specific. Never guess a tool from its description.
export function prepareOriginal(tools: Descriptor[], text: string) {
  const prompt = z.string().trim().min(1).max(1000).safeParse(text)
  if (!prompt.success) throw new SunoError('请用 1 至 1000 字符描述你的原创音乐')
  const matches = tools.filter(
    ({ name, inputSchema }) =>
      createNames.has(name) &&
      z.object({ type: z.literal('string') }).safeParse(inputSchema.properties?.prompt).success,
  )
  if (matches.length !== 1)
    throw new SunoError('未发现唯一兼容的原创生成工具，请用 connect 查看工具定义')
  const { name, inputSchema } = matches[0]
  const args = Object.freeze({ prompt: prompt.data })
  try {
    const validate = new AjvJsonSchemaValidator().getValidator(inputSchema)
    if (validate(args).valid) return Object.freeze({ name, arguments: args })
  } catch {
    // Unknown schema dialects must not turn into unchecked requests.
  }
  throw new SunoError('描述与当前 Suno 工具定义不匹配，请用 connect 查看参数约束')
}

export async function connectSuno(mode: 'list' | 'create', onLogin: (url: URL) => void | Promise<void>) {
  const client = new Client({ name: 'nota-cli', version: '1.0.0' })
  try {
    const token = await authorize(mode === 'create', onLogin)
    const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
      fetch: sunoFetch,
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    })
    await client.connect(transport)
    const tools: Descriptor[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      if (++pages > 20) throw new SunoError('Suno 工具分页异常')
      const page = await client.listTools({ cursor })
      tools.push(...page.tools.map(({ name, inputSchema }) => ({ name, inputSchema })))
      cursor = page.nextCursor
    } while (cursor)

    let submitted = false
    return {
      tools: structuredClone(tools),
      async createOriginal(
        text: string,
        confirm: (request: ReturnType<typeof prepareOriginal>) => Promise<boolean>,
      ) {
        if (mode !== 'create') throw new SunoError('当前连接仅用于查看工具')
        const request = prepareOriginal(tools, text)
        if ((await confirm(request)) !== true) return false
        if (submitted) throw new SunoError('本次连接已提交过请求，请先查看 Suno 曲库')
        submitted = true
        try {
          const response = await client.callTool(request)
          if (!response.isError) return true
        } catch {
          // A timeout may have occurred after the request reached Suno. Do not retry.
        }
        throw new SunoError('无法确认生成结果，请先查看 Suno 曲库和额度，避免重复提交')
      },
      async close() {
        try {
          await transport.terminateSession()
        } finally {
          await client.close()
        }
      },
    }
  } catch (error) {
    await client.close()
    if (error instanceof SunoError) throw error
    throw new SunoError('Suno 连接失败，请核对网络、账号及授权范围')
  }
}
