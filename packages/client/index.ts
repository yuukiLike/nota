export { wavHeader } from '@nota/speech/wav'
// No Node imports at runtime. This module also ships in the iOS bundle.
import type { CalendarEvent, Result } from '@nota/agent/types'
export type { CalendarEvent } from '@nota/agent/types'

export type DeviceSource = {
  id: string | null
  kind: 'web' | 'atom' | 'mobile' | 'unknown'
  label: string
}
export type Run = {
  source?: DeviceSource
  recordingId?: string | null
  citation_labels?: Record<string, string> | null
  agent_name?: string | null
  id: string
  input: string
  created: string
  state: 'queued' | 'running' | 'ready' | 'failed'
  result?: Result | null
  failure?: string | null
  verified: boolean
  audio: boolean
  proposal?: 'pending' | 'confirmed' | 'cancelled' | 'expired' | null
  expires?: string | null
}
export function citationTitle(run: Run, id: string) {
  const label = run.citation_labels?.[id]
  return label ? '引用原话 · 来自 ' + label : '引用原话'
}
export type Todo = {
  source?: DeviceSource
  notification?: 'off' | 'here' | 'other'
  apple?: 'off' | 'here' | 'other' | 'saved'
  calendar?: CalendarEvent | null
  id: string
  created: string
  title: string
  done: boolean
  run: string
  remind_at?: string | null
}
// Only a fresh reservation authorizes a native create. A recovered attempt
// needs reconciliation with the original device's local record first.
export type AppleReservation = { status: 'reserved' | 'recover'; attempt: string } | { status: 'saved' }
export function formatReminderTime(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso))
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}/${values.month}/${values.day} ${values.hour}:${values.minute}`
}
export type State = {
  owner: string
  used: number
  runs: Run[]
  todos: Todo[]
  sources: DeviceSource[]
  mac?: boolean
  devQuota?: boolean
  quotaHint?: string
}
export type Submission = { text?: string; wav?: string; recordingId?: string }
// Protect relative dates in a pending recording. The server's own clock
// independently determines which billing day is charged on first admission.
const shanghaiDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })
export function recordingExpired(created: number, now = Date.now()) {
  return (
    !Number.isSafeInteger(created) ||
    created > now ||
    now - created >= 86_400_000 ||
    shanghaiDay.format(created) !== shanghaiDay.format(now)
  )
}
export type Connection = { url: string; token: string; owner: string }
export type Board = { board: 'atoms3' | 'atoms3r'; id: string; version: string }
export class ApiError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message)
  }
}

export function serverUrl(input: string) {
  const raw = input.trim()
  if (!/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(raw)) throw new ApiError('请填写完整的服务器地址，不带路径')
  const url = new URL(raw)
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw new ApiError('远程连接请用 HTTPS，本机可用 http://127.0.0.1:3000')
  return url.origin
}

async function send<T>(base: string, path: string, options: RequestInit = {}): Promise<T> {
  const abort = new AbortController()
  const cancel = () => abort.abort()
  if (options.signal?.aborted) cancel()
  else options.signal?.addEventListener('abort', cancel)
  const timer = setTimeout(() => abort.abort(), 15000)
  try {
    const response = await fetch(base + '/api/' + path, {
      ...options,
      credentials: 'omit',
      redirect: 'error',
      signal: abort.signal,
    })
    if (!response.ok) {
      // Reverse proxies may return HTML or no body. Keep the status for retry decisions.
      const data = await response.json().catch(() => null)
      throw new ApiError(data?.error || '请求失败', response.status)
    }
    return await response.json()
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError('无法连接 Nota，请检查服务地址和网络')
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', cancel)
  }
}

async function exchange(input: string, code: string, metadata: object) {
  const url = serverUrl(input)
  const pin = code.replace(/[\s-]/g, '').toUpperCase()
  if (!/^[0-9A-F]{12}$/.test(pin)) throw new ApiError('请输入 12 位配对码')
  const { token, owner } = await send<Connection>(url, 'pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: pin, ...metadata }),
  })
  if (!/^[a-f0-9]{64}$/.test(token) || !owner) throw new ApiError('配对响应无效')
  return { url, token, owner }
}

export const pair = (url: string, code: string, label: string) =>
  exchange(url, code, { kind: 'mobile', label })
export const pairBoard = (url: string, code: string, info: Board) =>
  exchange(url, code, { kind: 'atom', ...info })

export class NotaClient {
  private base: string
  private headers: Record<string, string>
  constructor(connection: Connection) {
    this.base = serverUrl(connection.url)
    this.headers = {
      Authorization: 'Bearer ' + connection.token,
      'X-Nota-Account': encodeURIComponent(connection.owner),
    }
  }
  private call<T>(path: string, body?: object, method = body ? 'POST' : 'GET', key?: string) {
    return send<T>(this.base, path, {
      method,
      headers: {
        ...this.headers,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: JSON.stringify(body),
    })
  }
  state() {
    return this.call<State>('state')
  }
  history(query: string, before?: string, deviceId?: string) {
    return this.call<{ items: Run[]; more: boolean }>('nota/history/search', { query, before, deviceId })
  }
  // The cursor is only an invalidation hint. Refresh after every (re)connection.
  watch(onChange: () => void, onUnauthorized: (error: ApiError) => void) {
    const controller = new AbortController()
    let retry: ReturnType<typeof setTimeout> | undefined
    let cursor: string | undefined
    const poll = async () => {
      while (!controller.signal.aborted) {
        try {
          const path = 'nota/changes' + (cursor ? '?since=' + encodeURIComponent(cursor) : '')
          const next = await send<{ cursor: string }>(this.base, path, {
            headers: this.headers,
            signal: controller.signal,
          })
          if (controller.signal.aborted) return
          if (!next.cursor) throw new ApiError('无效的同步响应')
          if (cursor !== next.cursor) onChange()
          cursor = next.cursor
        } catch (error) {
          if (controller.signal.aborted) return
          if (error instanceof ApiError && error.status === 401) return onUnauthorized(error)
          cursor = undefined
          retry = setTimeout(poll, 3000)
          return
        }
      }
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(retry)
    }
  }
  async claimReminder(todoId: string, takeover = false) {
    await this.call('nota/todos/' + encodeURIComponent(todoId) + '/reminder', { takeover })
  }
  async reserveApple(todoId: string): Promise<AppleReservation> {
    const result = await this.call<AppleReservation>(
      'nota/todos/' + encodeURIComponent(todoId) + '/apple',
      {
        action: 'reserve',
      },
    )
    if (result?.status === 'saved') return result
    if (
      (result?.status !== 'reserved' && result?.status !== 'recover') ||
      typeof result.attempt !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(result.attempt)
    )
      throw new ApiError('无法核实 Apple 写入状态，请在原设备上核对')
    return result
  }
  private async finishApple(todoId: string, action: 'complete' | 'release', attempt: string) {
    const result = await this.call<{ ok: true }>('nota/todos/' + encodeURIComponent(todoId) + '/apple', {
      action,
      attempt,
    })
    if (result?.ok !== true) throw new ApiError('无法核实 Apple 写入回执，请在原设备上核对')
  }
  completeApple(todoId: string, attempt: string) {
    return this.finishApple(todoId, 'complete', attempt)
  }
  releaseApple(todoId: string, attempt: string) {
    return this.finishApple(todoId, 'release', attempt)
  }
  async reportBoard(board: Board) {
    await this.call('device/board', board, 'PATCH')
  }
  example(name: 'remember' | 'direct') {
    return this.call<{ text: string; wav: string }>('examples/' + name)
  }
  audio(id: string) {
    return {
      uri: this.base + '/api/nota/runs/' + encodeURIComponent(id) + '/audio',
      headers: { ...this.headers },
    }
  }
  async preview(wav: string) {
    return (await this.call<{ text: string }>('nota/preview', { wav })).text
  }
  submit(input: Submission, key: string) {
    return this.call<{ id: string; state: Run['state']; replay: boolean }>(
      'nota/runs',
      input,
      'POST',
      key,
    )
  }
  async decide(id: string, action: 'verify' | 'confirm' | 'cancel', options?: { verify: true }) {
    await this.call(
      'nota/runs/' + encodeURIComponent(id) + '/' + action,
      action === 'confirm' && options?.verify ? { verify: true } : {},
    )
  }
  async toggle(id: string, done: boolean) {
    await this.call('nota/todos/' + encodeURIComponent(id), { done }, 'PATCH')
  }
  async disconnect() {
    await this.call('device', undefined, 'DELETE')
  }
  async device() {
    const current = await this.call<{
      owner: string
      asr: boolean
      localAsr: boolean
      processing: string
      model: string
      kind: 'atom' | 'mobile'
    }>('device')
    this.headers['X-Nota-Mode'] = current.processing
    return current
  }
}
