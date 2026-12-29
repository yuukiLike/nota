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
import type { Pool } from '@nota/database'
import { admit, decide, digest, getRun, historyPage, HttpError, state } from './ledger.ts'
import { checkOwner, credentials, registerDevices, throttle } from './devices.ts'
import { registerVoice } from './voice.ts'
import { registerVocabulary } from './vocabulary.ts'
import { registerStudio } from './studio.ts'
import { processing, type Engine } from './worker.ts'

export const demoUsers = { 林舟: '', 小北: '' }
export function accounts(): Record<string, string> {
  const raw = process.env.NOTA_USERS
  if (!raw) {
    if (
      process.env.NOTA_LIVE === '1' ||
      process.env.NOTA_MOBILE_ORIGIN ||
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
  if (Object.keys(users).some((name) => Object.hasOwn(demoUsers, name)))
    throw Error('体验账号名已保留，请另选名称以隔离私人数据')
  if (!Object.keys(users).length) throw Error('请配置登录账号')
  return users
}
const params = z.object({ id: z.string().uuid() })
const login = z.object({ id: z.string(), password: z.string().max(500) }).strict()
const submit = z
  .object({ text: z.string().trim().max(2000).default(''), wav: z.string().max(430000).optional() })
  .strict()
const empty = z.object({}).strict()
const cookieName = 'nota_sid'
export function createAPI(
  pool: Pool,
  engine: Engine,
  users: Record<string, string>,
  web = true,
  options: { mobileOrigin?: string; voice?: VoiceEngine; publicUrl?: string } = {},
) {
  const app = fastify({ bodyLimit: 450000 })
  const demo = users === demoUsers
  const { mobileOrigin } = options
  if (
    mobileOrigin &&
    (demo ||
      web ||
      !mobileOrigin.startsWith('https://') ||
      new URL(mobileOrigin).origin !== mobileOrigin)
  )
    throw Error('手机代理需独立账号和 HTTPS 源地址，不带路径或末尾斜线')
  const loginLimit = throttle(20)
  const keys = credentials(users)
  const previewReceipt = (owner: string, audio: Buffer, original: string) =>
    keys.hash('preview', JSON.stringify([owner, digest(audio), original]))
  const token = keys.session
  const browser = async (req: FastifyRequest): Promise<string> => {
    if (mobileOrigin || req.headers.authorization !== undefined)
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
    if (mobileOrigin) {
      // The TLS proxy only forwards native API calls to a separate loopback port.
      const route = req.routeOptions.url ?? ''
      if (
        'https://' + host !== mobileOrigin ||
        origin ||
        req.headers.cookie ||
        !(
          route === '/api/pair' ||
          route === '/api/device' ||
          route === '/api/state' ||
          route.startsWith('/api/examples/') ||
          route.startsWith('/api/nota/')
        )
      )
        throw new HttpError(403, '仅限手机接口')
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
    if (error instanceof HttpError) return reply.code(error.status).send({ error: error.message })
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
  const auth = registerDevices(
    app,
    pool,
    engine,
    browser,
    keys,
    mobileOrigin,
    demo ? [] : Object.keys(demoUsers),
  )
  const searchHistory = async (req: FastifyRequest, owner: string) => {
    const { query, filter, before } = z
      .object({
        query: z.string().trim().max(2000),
        filter: z.enum(['all', 'starred', 'pending', 'audio']).default('all'),
        before: z.string().uuid().optional(),
      })
      .strict()
      .parse(req.body)
    return historyPage(pool, owner, query, filter, before)
  }
  app.post('/api/nota/history/search', async (req) => searchHistory(req, await auth(req)))
  if (!mobileOrigin) {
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
    await pool.query('DELETE FROM nota_sessions WHERE token_hash=$1', [token(req)])
    reply.header('Set-Cookie', cookieName + '=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0')
    return { ok: true }
  })
  app.get('/api/state', async (req) => state(pool, await auth(req)))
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
    const { text, wav } = submit.parse(req.body)
    // Text-only runs are trusted immediately. Hardware always requires a recording and review.
    const owner = await auth(req, !!wav)
    const key = z.string().uuid().parse(req.headers['idempotency-key'])
    const audio = wav === undefined ? undefined : Buffer.from(wav, 'base64')
    if (audio && !validWav(audio)) throw new HttpError(400, '需要 10 秒以内的单声道 16 kHz PCM16 WAV')
    if (!text && (!audio || !engine.asr)) throw new HttpError(400, '请输入原话或配置转写服务')
    const mode = processing(engine)
    if (req.headers['x-nota-mode'] && req.headers['x-nota-mode'] !== mode)
      throw new HttpError(409, '处理模式已更改，请刷新或重连后重新核对')
    const result = await admit(pool, owner, key, text, audio, mode)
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
      empty.parse(req.body)
      return decide(pool, owner, params.parse(req.params).id, action)
    })
  }
  app.patch('/api/nota/todos/:id', async (req) => {
    const owner = await auth(req)
    const { done } = z.object({ done: z.boolean() }).strict().parse(req.body)
    const { rows } = await pool.query(
      'UPDATE nota_todos t SET done=$3 FROM nota_runs r WHERE r.id=t.run AND r.owner=$1 AND t.id=$2 RETURNING t.*',
      [owner, params.parse(req.params).id, done],
    )
    if (!rows.length) throw new HttpError(404, '找不到待办')
    return rows[0]
  })
  if (web) app.register(serve, { root: fileURLToPath(new URL('../web/dist/', import.meta.url)) })
  return app
}
