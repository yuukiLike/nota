import { readFileSync } from 'node:fs'
import { ServiceError } from '@nota/agent'
import { validWav } from '@nota/speech/audio'
import { SpeechError } from '@nota/speech/errors'
import type { VoiceEngine } from '@nota/speech/voice'
import fastify, { type FastifyRequest } from 'fastify'
import serve from '@fastify/static'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { Todo } from '@nota/client'
import type { Pool } from '@nota/database'
import {
  admit,
  claimReminder,
  confirmedTodo,
  decide,
  digest,
  getRun,
  historyPage,
  HttpError,
  resetDevQuota,
  state,
  writeApple,
} from './ledger.ts'
import { checkOwner, credentials, registerDevices, throttle } from './devices.ts'
import { registerEvents } from './events.ts'
import { registerVoice } from './voice.ts'
import { registerVocabulary } from './vocabulary.ts'
import { registerStudio } from './studio.ts'
import { processing, type Engine } from './worker.ts'

export const demoUsers = { 林舟: '', 小北: '' }
const usesDemoNames = (users: Record<string, string>) =>
  Object.keys(users).some((name) => Object.hasOwn(demoUsers, name))

export function accounts(): Record<string, string> {
  const raw = process.env.NOTA_USERS
  if (!raw) {
    if (
      process.env.NOTA_LIVE === '1' ||
      process.env.NOTA_MOBILE_ORIGIN ||
      process.env.NOTA_BRIDGE_ORIGIN ||
      process.env.NOTA_VOICE === '1'
    )
      throw Error('真实模式、远程接入或声纹需配置 NOTA_USERS，可运行 pnpm setup:local')
    return demoUsers
  }
  let users: Record<string, string>
  try {
    users = z
      .record(
        z
          .string()
          .min(1)
          .max(40)
          .regex(/^[^\p{C}]+$/u),
        z.string().min(10).max(500),
      )
      .parse(JSON.parse(raw))
  } catch {
    throw Error('请检查 NOTA_USERS 的 JSON 格式、账号名和密码长度（10 到 500 位）')
  }
  if (usesDemoNames(users)) throw Error('体验账号名已保留，请另选名称以隔离私人数据')
  if (!Object.keys(users).length) throw Error('请配置登录账号')
  return users
}

export function checkProxyOrigins(mobileOrigin?: string, bridgeOrigin?: string) {
  function hostname(origin?: string) {
    if (origin === undefined) return
    const url = URL.parse(origin)
    if (url?.protocol !== 'https:' || url.origin !== origin)
      throw Error('远程入口仅填 HTTPS 源地址，不带凭据、路径或末尾斜线')
    return url.hostname.replace(/\.$/, '')
  }
  const mobile = hostname(mobileOrigin)
  const bridge = hostname(bridgeOrigin)
  if (mobile !== undefined && mobile === bridge) throw Error('手机与 ATOM 入口需使用不同域名')
}

const bridgeRoutes = new Set([
  'POST /api/pair',
  'GET /api/device',
  'PATCH /api/device/board',
  'POST /api/nota/preview',
  'POST /api/nota/runs',
])
const params = z.object({ id: z.string().uuid() })
const login = z.object({ id: z.string(), password: z.string().max(500) }).strict()
const submit = z
  .object({
    text: z.string().trim().max(2000).default(''),
    wav: z.string().max(430000).optional(),
    recordingId: z.string().uuid().toLowerCase().optional(),
  })
  .strict()
  .refine(({ recordingId, wav }) => !recordingId || !!wav)
const empty = z.object({}).strict()
const confirmation = z.object({ verify: z.literal(true).optional() }).strict()
const appleAction = z.union([
  z.object({ action: z.literal('reserve') }).strict(),
  z.object({ action: z.enum(['complete', 'release']), attempt: z.string().uuid() }).strict(),
])
const cookieName = 'nota_sid'
export function createAPI(
  pool: Pool,
  engine: Engine,
  users: Record<string, string>,
  web = true,
  options: {
    mobileOrigin?: string
    bridgeOrigin?: string
    voice?: VoiceEngine
    devQuota?: boolean
    publicUrl?: string
    mac?: { owner: string; id: string; directCalendar?: boolean; save: (todo: Todo) => Promise<void> }
  } = {},
) {
  const demo = users === demoUsers
  const { mobileOrigin, bridgeOrigin } = options
  checkProxyOrigins(mobileOrigin, bridgeOrigin)
  if (mobileOrigin && bridgeOrigin) throw Error('手机与 ATOM 入口需分别监听')
  const proxyOrigin = mobileOrigin ?? bridgeOrigin
  const proxyKind = mobileOrigin ? 'mobile' : bridgeOrigin ? 'atom' : undefined
  if (proxyOrigin && (usesDemoNames(users) || web)) throw Error('远程入口需使用独立账号，不能开放网页')
  const app = fastify({ bodyLimit: 450000 })
  const loginLimit = throttle(20)
  const devQuota = web && !proxyOrigin && options.devQuota && process.env.NODE_ENV !== 'production'
  const quotaHint = '要继续测试，请在电脑上用同一账号打开「随手记」，点「今日剩余」旁的「重置」。'
  const localBrowser = (req: FastifyRequest) =>
    !proxyOrigin &&
    req.headers.authorization === undefined &&
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip) &&
    req.headers.forwarded === undefined &&
    req.headers['x-forwarded-for'] === undefined &&
    (req.headers['sec-fetch-site'] === undefined || req.headers['sec-fetch-site'] === 'same-origin')
  const localMac = (req: FastifyRequest, owner: string) =>
    options.mac?.owner === owner && localBrowser(req) ? options.mac : undefined
  const keys = credentials(users)
  const previewReceipt = (owner: string, audio: Buffer, original: string) =>
    keys.hash('preview', JSON.stringify([owner, digest(audio), original]))
  const token = keys.session
  const browser = async (req: FastifyRequest): Promise<string> => {
    if (proxyOrigin || req.headers.authorization !== undefined)
      throw new HttpError(403, '仅限电脑登录账号')
    const row = (
      await pool.query(
        'SELECT owner FROM nota_sessions WHERE token_hash=$1 AND expires>clock_timestamp()',
        [token(req)],
      )
    ).rows[0]
    if (!row || !Object.hasOwn(users, row.owner)) throw new HttpError(401, '请先登录')
    return checkOwner(req, row.owner)
  }
  app.addHook('onRequest', async (req, reply) => {
    const { host, origin } = req.headers
    if (req.routeOptions.url === '/api/session' && req.headers.authorization !== undefined)
      throw new HttpError(403, '请从电脑管理登录状态')
    if (proxyOrigin) {
      // The TLS proxy only forwards native API calls to a separate loopback port.
      const route = req.routeOptions.url ?? ''
      const allowed = bridgeOrigin
        ? bridgeRoutes.has(req.method + ' ' + route)
        : route === '/api/pair' ||
          route === '/api/device' ||
          route === '/api/state' ||
          route.startsWith('/api/examples/') ||
          route.startsWith('/api/nota/')
      if (
        !allowed ||
        !host ||
        'https://' + host !== proxyOrigin ||
        origin !== undefined ||
        req.headers.cookie !== undefined ||
        req.headers['sec-fetch-site'] !== undefined ||
        req.headers['sec-fetch-dest'] !== undefined
      )
        throw new HttpError(403, bridgeOrigin ? '仅限 ATOM 桥接接口' : '仅限手机接口')
    } else if (
      !host ||
      !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
      (origin && origin !== 'http://' + host) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    ) {
      throw new HttpError(403, '仅接受本机同源请求')
    }
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Referrer-Policy', 'no-referrer')
  })
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof HttpError) {
      const showReset =
        devQuota && req.headers.authorization && error.status === 429 && req.routeOptions.url === '/api/nota/runs'
      return reply.code(error.status).send({
        error: showReset ? error.message + '。' + quotaHint : error.message,
      })
    }
    if (error instanceof SpeechError) {
      const status = { invalid: 400, insufficient: 422, unreadable: 409, unavailable: 503 }
      return reply.code(status[error.reason]).send({ error: error.message })
    }
    if (
      error instanceof z.ZodError ||
      (error instanceof Error && 'statusCode' in error && Number(error.statusCode) < 500)
    )
      return reply.code(400).send({ error: '请检查请求参数或输入长度' })
    req.log.error('API 处理失败')
    return reply.code(500).send({ error: '服务暂时不可用，请按原请求重试' })
  })
  const identify = registerDevices(
    app,
    pool,
    engine,
    browser,
    keys,
    proxyKind,
    demo ? [] : Object.keys(demoUsers),
  )
  const auth = async (req: FastifyRequest, allowAtom = false) => (await identify(req, allowAtom)).owner
  if (!bridgeOrigin) registerEvents(app, pool, auth)
  const searchHistory = async (req: FastifyRequest, owner: string) => {
    const { query, filter, before, deviceId } = z
      .object({
        query: z.string().trim().max(2000),
        filter: z.enum(['all', 'starred', 'pending', 'audio']).default('all'),
        before: z.string().uuid().optional(),
        deviceId: z.union([z.string().uuid(), z.enum(['web', 'unknown'])]).optional(),
      })
      .strict()
      .parse(req.body)
    return historyPage(pool, owner, query, filter, before, deviceId)
  }
  app.post('/api/nota/history/search', async (req) => searchHistory(req, await auth(req)))
  if (!proxyOrigin) {
    if (devQuota) {
      app.post('/api/dev/quota/reset', async (req) => {
        const owner = await browser(req)
        if (
          !localBrowser(req) ||
          req.headers.origin !== 'http://' + req.headers.host ||
          !req.headers['x-nota-account']
        )
          throw new HttpError(403, '请从本机开发页面重置额度')
        empty.parse(req.body)
        return resetDevQuota(pool, owner)
      })
    }
    const macLimit = throttle(10)
    app.post('/api/mac/todos/:id', async (req) => {
      const owner = await browser(req)
      const mac = localMac(req, owner)
      if (!mac || req.headers.origin !== 'http://' + req.headers.host ||
          (mac.directCalendar && (demo || !req.headers['x-nota-account'])))
        throw new HttpError(403, '请从已连接此账号的本机 Mac 网页操作')
      empty.parse(req.body)
      const { id } = params.parse(req.params)
      macLimit()
      const todo = await confirmedTodo(pool, owner, mac.id, id)
      await mac.save(todo)
      return { ok: true }
    })
    registerStudio(app, pool, browser, engine.system)
    registerVocabulary(app, pool, browser, previewReceipt)
    app.post('/api/history/search', async (req) => searchHistory(req, await browser(req)))
    app.patch('/api/history/:id', async (req) => {
      const owner = await browser(req)
      const { id } = params.parse(req.params)
      const { starred } = z.object({ starred: z.boolean() }).strict().parse(req.body)
      const saved = await pool.query('UPDATE nota_runs SET starred=$3 WHERE owner=$1 AND id=$2', [
        owner,
        id,
        starred,
      ])
      if (!saved.rowCount) throw new HttpError(404, '找不到记录')
      return { starred }
    })
    registerVoice(app, pool, browser, demo ? undefined : options.voice)
  }
  app.get('/api/config', async (req) => ({
    mobileUrl: options.publicUrl,
    demo: demo ? Object.keys(users) : [],
    model: engine.name,
    asr: !!engine.asr,
    localAsr: !!engine.localAsr,
    processing: processing(engine),
    signedIn:
      (
        await pool.query(
          'SELECT 1 FROM nota_sessions WHERE token_hash=$1 AND expires>now() AND owner=ANY($2::text[])',
          [token(req), Object.keys(users)],
        )
      ).rowCount === 1,
  }))
  app.get('/api/examples/:name', async (req) => {
    await auth(req)
    const { name } = z
      .object({ name: z.enum(['remember', 'lookup', 'prepare', 'direct']) })
      .parse(req.params)
    const root = new URL('../../fixtures/', import.meta.url)
    const { inputs } = JSON.parse(readFileSync(new URL('suite.json', root), 'utf8'))
    return {
      text: inputs[name],
      wav: readFileSync(new URL('audio/' + name + '.wav', root)).toString('base64'),
    }
  })
  app.post('/api/session', async (req, reply) => {
    if (!demo) loginLimit()
    const { id, password } = login.parse(req.body)
    const correct =
      Object.hasOwn(users, id) &&
      typeof users[id] === 'string' &&
      timingSafeEqual(Buffer.from(digest(users[id])), Buffer.from(digest(password)))
    if (!correct) throw new HttpError(401, '账号或密码不正确')
    const session = randomBytes(32).toString('hex')
    await pool.query('INSERT INTO nota_accounts(id) VALUES($1) ON CONFLICT DO NOTHING', [id])
    await pool.query('DELETE FROM nota_sessions WHERE token_hash=$1 OR expires<=now()', [token(req)])
    await pool.query('INSERT INTO nota_sessions(token_hash,owner) VALUES($1,$2)', [
      keys.hash('cookie', session),
      id,
    ])
    reply.header(
      'Set-Cookie',
      cookieName + '=' + session + '; HttpOnly; SameSite=Strict; Path=/api; Max-Age=604800',
    )
    return { owner: id }
  })
  app.delete('/api/session', async (req, reply) => {
    await browser(req)
    await pool.query('DELETE FROM nota_sessions WHERE token_hash=$1', [token(req)])
    reply.header('Set-Cookie', cookieName + '=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0')
    return { ok: true }
  })
  app.get('/api/state', async (req) => {
    const { owner, id } = await identify(req)
    const snapshot = await state(pool, owner, id, localMac(req, owner)?.id)
    if (devQuota && id && snapshot.used >= 10) return { ...snapshot, quotaHint }
    return devQuota && localBrowser(req) ? { ...snapshot, devQuota: true } : snapshot
  })
  const previewLimit = throttle(15)
  let previewing = false
  app.post('/api/nota/preview', async (req) => {
    const owner = await auth(req, true)
    if (!engine.localAsr || !engine.asr) throw new HttpError(403, '仅开启本机转写时可预览')
    previewLimit()
    if (previewing) throw new HttpError(429, '正在转写，请稍后再试')
    const { wav } = z
      .object({ wav: z.string().min(1).max(430000) })
      .strict()
      .parse(req.body)
    const audio = Buffer.from(wav, 'base64')
    if (!validWav(audio)) throw new HttpError(400, '需要 10 秒以内的单声道 16 kHz PCM16 WAV')
    previewing = true
    try {
      const text = await engine.asr(audio)
      return req.headers.authorization ? { text } : { text, receipt: previewReceipt(owner, audio, text) }
    } catch (e) {
      if (e instanceof ServiceError) throw new HttpError(422, e.message)
      throw e
    } finally {
      previewing = false
    }
  })
  app.post('/api/nota/runs', async (req, reply) => {
    const { text, wav, recordingId } = submit.parse(req.body)
    // Text-only runs are trusted immediately. Hardware always requires a recording and review.
    const source = await identify(req, !!wav)
    const key = z.string().uuid().parse(req.headers['idempotency-key'])
    const audio = wav === undefined ? undefined : Buffer.from(wav, 'base64')
    if (audio && !validWav(audio)) throw new HttpError(400, '需要 10 秒以内的单声道 16 kHz PCM16 WAV')
    if (!text && (!audio || !engine.asr)) throw new HttpError(400, '请输入原话或配置转写服务')
    const mode = processing(engine)
    if (req.headers['x-nota-mode'] && req.headers['x-nota-mode'] !== mode)
      throw new HttpError(409, '处理模式已更改，请刷新或重连后重新核对')
    const result = await admit(pool, source, key, text, audio, mode, recordingId)
    return reply.code(['queued', 'running'].includes(result.state) ? 202 : 200).send(result)
  })
  app.get('/api/nota/runs/:id', async (req) =>
    getRun(pool, await auth(req), params.parse(req.params).id),
  )
  app.get('/api/nota/runs/:id/audio', async (req, reply) => {
    const { rows } = await pool.query('SELECT audio FROM nota_runs WHERE owner=$1 AND id=$2', [
      await auth(req),
      params.parse(req.params).id,
    ])
    if (!rows[0]?.audio) throw new HttpError(404, '找不到录音')
    const audio: Buffer = rows[0].audio
    reply.header('Accept-Ranges', 'bytes').type('audio/wav')
    if (!req.headers.range) return reply.send(audio)
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
    const from = Number(range?.[1])
    const to = Math.min(Number(range?.[2] || audio.length - 1), audio.length - 1)
    if (!range || from > to)
      return reply
        .code(416)
        .header('Content-Range', 'bytes */' + audio.length)
        .send()
    return reply
      .code(206)
      .header('Content-Range', 'bytes ' + from + '-' + to + '/' + audio.length)
      .send(audio.subarray(from, to + 1))
  })
  app.delete('/api/nota/runs/:id/audio', async (req) => {
    const owner = await browser(req)
    const { id } = params.parse(req.params)
    const result = await pool.query(
      "UPDATE nota_runs SET audio=NULL WHERE owner=$1 AND id=$2 AND (state='failed' OR (state='ready' AND verified))",
      [owner, id],
    )
    if (!result.rowCount) throw new HttpError(409, '找不到记录或尚未核对原话')
    return { ok: true }
  })
  for (const action of ['verify', 'confirm', 'cancel'] as const) {
    app.post('/api/nota/runs/:id/' + action, async (req) => {
      const owner = await auth(req)
      const options: { verify?: true } =
        action === 'confirm' ? confirmation.parse(req.body) : empty.parse(req.body)
      return decide(pool, owner, params.parse(req.params).id, action, options.verify)
    })
  }
  app.post('/api/nota/todos/:id/reminder', async (req) => {
    const user = await identify(req)
    const { takeover } = z
      .object({ takeover: z.boolean().default(false) })
      .strict()
      .parse(req.body)
    return claimReminder(pool, user, params.parse(req.params).id, takeover)
  })
  app.post('/api/nota/todos/:id/apple', async (req) => {
    const user = await identify(req)
    return writeApple(pool, user, params.parse(req.params).id, appleAction.parse(req.body))
  })
  app.patch('/api/nota/todos/:id', async (req) => {
    const owner = await auth(req)
    const { done } = z.object({ done: z.boolean() }).strict().parse(req.body)
    const { rows } = await pool.query(
      `UPDATE nota_todos t SET done=$3,notification_device_id=CASE WHEN $3 THEN NULL ELSE notification_device_id END
       FROM nota_runs r WHERE r.id=t.run AND r.owner=$1 AND t.id=$2
       RETURNING t.id,t.run,t.title,t.done,t.created,t.remind_at`,
      [owner, params.parse(req.params).id, done],
    )
    if (!rows.length) throw new HttpError(404, '找不到待办')
    return rows[0]
  })
  if (web) app.register(serve, { root: fileURLToPath(new URL('../web/dist/', import.meta.url)) })
  return app
}
