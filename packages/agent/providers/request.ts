import { ServiceError } from '../types.ts'
import type { Config } from './config.ts'

export async function send(config: Config, path: string, body: string | FormData) {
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
