import { createHmac, randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import { HttpError } from './ledger.ts'
import { transaction } from './postgres.ts'
import { processing, type Engine } from './worker.ts'

export type BrowserAuth = (req: FastifyRequest) => Promise<string>
const kind = z.enum(['atom', 'mobile'])
const code = z.string().regex(/^[0-9A-F]{12}$/)
const pairing = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('mobile'),
      label: z
        .string()
        .trim()
        .min(1)
        .max(40)
        .regex(/^[^\p{C}]+$/u),
      code,
    })
    .strict(),
  z
    .object({
      kind: z.literal('atom'),
      board: z.enum(['atoms3', 'atoms3r']),
      id: z.string().regex(/^[a-f0-9]{32}$/),
      version: z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/),
      code,
    })
    .strict(),
])

// Bind credentials to the current account configuration, including demo → private transitions.
export function credentials(users: Record<string, string>) {
  const key = JSON.stringify(Object.entries(users).sort(([a], [b]) => (a < b ? -1 : 1)))
  const hash = (purpose: string, raw: string) =>
    createHmac('sha256', key)
      .update(purpose + ':' + raw)
      .digest('hex')
  const session = (req: FastifyRequest) =>
    hash('cookie', req.headers.cookie?.match(/(?:^|;\s*)nota_sid=([a-f0-9]{64})(?:;|$)/)?.[1] ?? '')
  return { hash, session }
}
export function checkOwner(req: FastifyRequest, owner: string) {
  const expected = req.headers['x-nota-account']
  if (expected && expected !== encodeURIComponent(owner))
    throw new HttpError(409, '登录账号已切换，请刷新后核对账号')
  return owner
}

export function throttle(limit: number) {
  let count = 0
  let until = 0
  return () => {
    if (Date.now() >= until) {
      count = 0
      until = Date.now() + 60_000
    }
    if (++count > limit) throw new HttpError(429, '尝试过于频繁，请稍后再试')
  }
}

export function registerDevices(
  app: FastifyInstance,
  pool: Pool,
  engine: Engine,
  browser: BrowserAuth,
  { hash, session }: ReturnType<typeof credentials>,
  mobileOrigin?: string,
  demoNames: string[] = [],
) {
  const rate = throttle(30)
  const device = async (req: FastifyRequest) => {
    const raw = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
    if (!raw || req.headers.cookie) throw new HttpError(401, '请使用设备凭据')
    const {
      rows: [row],
    } = await pool.query(
      'SELECT id,owner,kind FROM nota_devices WHERE token_hash=$1 AND expires>clock_timestamp()',
      [hash('device', raw)],
    )
    if (!row || (mobileOrigin && row.kind !== 'mobile'))
      throw new HttpError(401, '连接已过期或已解除，请重新配对')
    checkOwner(req, row.owner)
    return row
  }
  app.get('/api/devices', async (req) => {
    const owner = await browser(req)
    const devices = await pool.query(
      'SELECT id,kind,label,version,expires FROM nota_devices WHERE owner=$1 AND expires>now() ORDER BY created DESC',
      [owner],
    )
    const pending = await pool.query(
      'SELECT kind,expires FROM nota_pair_codes WHERE owner=$1 AND expires>now()',
      [owner],
    )
    return { devices: devices.rows, pending: pending.rows }
  })
  app.post('/api/devices/code', async (req) => {
    const owner = await browser(req)
    const input = z.object({ kind }).strict().parse(req.body)
    const pin = randomBytes(6).toString('hex').toUpperCase()
    const {
      rows: [row],
    } = await pool.query(
      `INSERT INTO nota_pair_codes(owner,kind,code_hash,issuer,expires)
       VALUES($1,$2,$3,$4,clock_timestamp()+interval '5 minutes')
       ON CONFLICT(owner,kind) DO UPDATE SET code_hash=excluded.code_hash,issuer=excluded.issuer,expires=excluded.expires
       RETURNING expires`,
      [owner, input.kind, hash('pin', pin), session(req)],
    )
    return { code: pin, expires: row.expires }
  })
  app.delete('/api/devices/code/:kind', async (req) => {
    const owner = await browser(req)
    await pool.query('DELETE FROM nota_pair_codes WHERE owner=$1 AND kind=$2', [
      owner,
      z.object({ kind }).parse(req.params).kind,
    ])
    return { ok: true }
  })
  app.post('/api/pair', async (req) => {
    rate()
    const data = pairing.parse(req.body)
    if (req.headers.authorization || req.headers.cookie || (mobileOrigin && data.kind !== 'mobile'))
      throw new HttpError(403, '请从新设备发起配对')
    const token = randomBytes(32).toString('hex')
    return transaction(pool, async (client) => {
      const {
        rows: [row],
      } = await client.query(
        `DELETE FROM nota_pair_codes c USING nota_sessions s
         WHERE c.code_hash=$1 AND c.kind=$2 AND c.expires>clock_timestamp()
         AND c.issuer=s.token_hash AND s.expires>clock_timestamp() RETURNING c.owner`,
        [hash('pin', data.code), data.kind],
      )
      if (!row) throw new HttpError(401, '配对码无效或已过期，请从电脑重新获取')
      const atom = data.kind === 'atom' ? data : undefined
      const label =
        data.kind === 'mobile' ? data.label : data.board.toUpperCase() + ' · ' + data.id.slice(-6)
      await client.query('DELETE FROM nota_devices WHERE expires<=now()')
      // Reserved demo names cannot own a private device after setup:local.
      if (atom && demoNames.length)
        await client.query('DELETE FROM nota_devices WHERE board_id=$1 AND owner=ANY($2::text[])', [
          atom.id,
          demoNames,
        ])
      const result = await client.query(
        `INSERT INTO nota_devices(owner,kind,label,board_id,version,token_hash)
         VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(board_id) DO UPDATE
         SET token_hash=excluded.token_hash,version=excluded.version,created=excluded.created,expires=excluded.expires
         WHERE nota_devices.owner=excluded.owner`,
        [row.owner, data.kind, label, atom?.id, atom?.version, hash('device', token)],
      )
      if (!result.rowCount) throw new HttpError(409, '此设备已绑定，请从原账号解除连接')
      return { token, owner: row.owner }
    })
  })
  app.delete('/api/devices/:id', async (req) => {
    const owner = await browser(req)
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params)
    await pool.query('DELETE FROM nota_devices WHERE owner=$1 AND id=$2', [owner, id])
    return { ok: true }
  })
  app.get('/api/device', async (req) => {
    const { owner, kind } = await device(req)
    return {
      owner,
      kind,
      model: engine.name,
      asr: !!engine.asr,
      localAsr: !!engine.localAsr,
      processing: processing(engine),
    }
  })
  app.delete('/api/device', async (req) => {
    const { id } = await device(req)
    await pool.query('DELETE FROM nota_devices WHERE id=$1', [id])
    return { ok: true }
  })
  // Devices cannot create other credentials, manage voiceprints or change accounts.
  return async (req: FastifyRequest, allowAtom = false): Promise<string> => {
    if (req.headers.authorization === undefined) return browser(req)
    const row = await device(req)
    if (!allowAtom && row.kind !== 'mobile') throw new HttpError(403, '硬件只可提交便签')
    return row.owner
  }
}
