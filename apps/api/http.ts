import { readFileSync } from 'node:fs'
import { validWav } from '@nota/agent'
import fastify, { type FastifyRequest } from 'fastify'
import serve from '@fastify/static'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { Pool } from 'pg'
import { admit, decide, digest, getRun, HttpError, state } from './ledger.ts'
import { type Engine } from './worker.ts'

export const demoUsers = { 林舟: '', 小北: '' }
export function accounts(): Record<string, string> {
  const raw = process.env.NOTA_USERS
  if (!raw) {
    if (process.env.NOTA_LIVE === '1') throw Error('真实模式需配置 NOTA_USERS')
    return demoUsers
  }
  const users = z.record(z.string().min(1).max(40), z.string().min(10)).parse(JSON.parse(raw))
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
function token(req: FastifyRequest) {
  return digest(req.headers.cookie?.match(/(?:^|;\s*)nota_sid=([a-f0-9]{64})(?:;|$)/)?.[1] ?? '')
}
export function createAPI(pool: Pool, engine: Engine, users: Record<string, string>, web = true) {
  const app = fastify({ bodyLimit: 450000 })
  const demo = users === demoUsers
  const auth = async (req: FastifyRequest): Promise<string> => {
    const row = (
      await pool.query(
        'SELECT owner FROM nota_sessions WHERE token_hash=$1 AND expires>clock_timestamp()',
        [token(req)],
      )
    ).rows[0]
    if (!row || !Object.hasOwn(users, row.owner)) throw new HttpError(401, '请先登录')
    const expected = req.headers['x-nota-account']
    if (expected && expected !== encodeURIComponent(row.owner))
      throw new HttpError(409, '登录账号已切换，请刷新后核对账号')
    return row.owner
  }
  app.addHook('onRequest', async (req, reply) => {
    const { host, origin } = req.headers
    if (
      !host ||
      !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
      (origin && origin !== 'http://' + host) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    ) {
      throw new HttpError(403, '仅接受本机同源请求')
    }
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
  })
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof HttpError) return reply.code(error.status).send({ error: error.message })
    if (
      error instanceof z.ZodError ||
      (error instanceof Error && 'statusCode' in error && Number(error.statusCode) < 500)
    )
      return reply.code(400).send({ error: '请检查请求参数或输入长度' })
    req.log.error('API 处理失败')
    return reply.code(500).send({ error: '服务暂时不可用，请按原请求重试' })
  })
  app.get('/api/config', async (req) => ({
    demo: demo ? Object.keys(users) : [],
    model: engine.name,
    asr: !!engine.asr,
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
    const { id, password } = login.parse(req.body)
    const correct =
      Object.hasOwn(users, id) &&
      typeof users[id] === 'string' &&
      timingSafeEqual(Buffer.from(digest(users[id])), Buffer.from(digest(password)))
    if (!correct) throw new HttpError(401, '账号或密码不正确')
    const session = randomBytes(32).toString('hex')
    await pool.query('INSERT INTO nota_accounts(id) VALUES($1) ON CONFLICT DO NOTHING', [id])
    await pool.query('DELETE FROM nota_sessions WHERE token_hash=$1 OR expires<=now()', [token(req)])
    await pool.query('INSERT INTO nota_sessions(token_hash,owner) VALUES($1,$2)', [digest(session), id])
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
  app.post('/api/nota/runs', async (req, reply) => {
    const owner = await auth(req)
    const key = z.string().uuid().parse(req.headers['idempotency-key'])
    const { text, wav } = submit.parse(req.body)
    const audio = wav === undefined ? undefined : Buffer.from(wav, 'base64')
    if (audio && !validWav(audio)) throw new HttpError(400, '需要 10 秒以内的单声道 16 kHz PCM16 WAV')
    if (!text && (!audio || !engine.asr)) throw new HttpError(400, '请输入原话或配置转写服务')
    const result = await admit(pool, owner, key, text, audio)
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
    return reply.type('audio/wav').send(rows[0].audio)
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
