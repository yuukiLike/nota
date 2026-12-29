import { ServiceError } from '../types.ts'

export const miniMax = { cn: 'https://api.minimax.cn/v1', global: 'https://api.minimax.io/v1' }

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
  // The shared DeepSeek key belongs only to A's official endpoint and B inheriting it.
  const separateB = profile === 'B' && !!settings.NOTA_B_URL?.trim()
  let key = separateB ? settings.NOTA_B_KEY?.trim() : env('KEY')
  if (!key && !separateB && profile !== 'ASR' && base === 'https://api.deepseek.com')
    key = settings.DEEPSEEK_API_KEY?.trim()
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

export type Config = ReturnType<typeof provider>
