import { createHmac, randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { HttpError } from './ledger.ts'
import { transaction, type Pool } from '@nota/database'
import { processing, type Engine } from './worker.ts'
import { getRelease } from '../../firmware/release.ts'

export type BrowserAuth = (req: FastifyRequest) => Promise<string>
const kind = z.enum(['atom', 'mobile'])
const code = z.string().regex(/^[0-9A-F]{12}$/)
const deviceParams = z.object({ id: z.string().uuid() })
const deviceLabel = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^\p{C}]+$/u)
const boardInfo = z
  .object({
    board: z.enum(['atoms3', 'atoms3r']),
    id: z.string().regex(/^[a-f0-9]{32}$/),
    version: z.string().regex(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/),
  })
  .strict()
const pairing = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mobile'), label: deviceLabel, code }).strict(),
  boardInfo.extend({ kind: z.literal('atom'), code }),
])

export type Identity = { owner: string; id: string | null; kind: 'atom' | 'mobile' | 'web' }

// Revoke credentials and release the physical board, keeping this owner's history referentially intact.
const revoke = `UPDATE nota_devices SET revoked_at=clock_timestamp(), expires=clock_timestamp(),
  board_id=NULL, token_hash=id::text WHERE revoked_at IS NULL AND `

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
  proxyKind?: 'mobile' | 'atom',
  demoNames: string[] = [],
) {
  const rate = throttle(30)
  const device = async (req: FastifyRequest) => {
    const raw = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
    if (!raw || req.headers.cookie) throw new HttpError(401, '请使用设备凭据')
    const {
      rows: [row],
    } = await pool.query(
      `SELECT id,owner,kind, last_seen IS NULL OR last_seen < now()-interval '1 minute' AS touch
       FROM nota_devices WHERE token_hash=$1 AND revoked_at IS NULL AND expires>clock_timestamp()`,
      [hash('device', raw)],
    )
    if (!row || (proxyKind && row.kind !== proxyKind))
      throw new HttpError(401, '连接已过期或已解除，请重新配对')
    checkOwner(req, row.owner)
    if (row.touch)
      await pool.query('UPDATE nota_devices SET last_seen=now() WHERE id=$1 AND revoked_at IS NULL', [
        row.id,
      ])
    return row
  }
  app.get('/api/devices', async (req) => {
    const owner = await browser(req)
    const devices = await pool.query(
      `SELECT d.id,d.kind,d.label,d.version,d.expires,d.last_seen,h.board,h.first_activated_at
       FROM nota_devices d LEFT JOIN nota_hardware h USING(board_id)
       WHERE d.owner=$1 AND d.revoked_at IS NULL AND (d.kind='atom' OR d.expires>now())
       ORDER BY d.created DESC`,
      [owner],
    )
    const pending = await pool.query(
      'SELECT kind,expires FROM nota_pair_codes WHERE owner=$1 AND expires>now()',
      [owner],
    )
    return { devices: devices.rows, pending: pending.rows }
  })
  app.patch('/api/devices/:id', async (req) => {
    const owner = await browser(req)
    const { id } = deviceParams.parse(req.params)
    const { label } = z.object({ label: deviceLabel }).strict().parse(req.body)
    const updated = await pool.query(
      'UPDATE nota_devices SET label=$3 WHERE owner=$1 AND id=$2 AND revoked_at IS NULL',
      [owner, id, label],
    )
    if (!updated.rowCount) throw new HttpError(404, '找不到设备')
    return { ok: true }
  })
  app.get('/api/devices/:id/firmware', async (req) => {
    const owner = await browser(req)
    const { id } = deviceParams.parse(req.params)
    const {
      rows: [row],
    } = await pool.query(
      `SELECT h.board,d.version FROM nota_devices d JOIN nota_hardware h USING(board_id)
       WHERE d.owner=$1 AND d.id=$2 AND d.revoked_at IS NULL`,
      [owner, id],
    )
    if (!row) throw new HttpError(404, '找不到硬件设备')
    if (!process.env.NOTA_FIRMWARE_URL || !process.env.NOTA_FIRMWARE_PUBLIC_KEY)
      return { status: 'unconfigured' }
    try {
      const {
        release: { from, version },
      } = await getRelease(row.board)
      const status =
        row.version === version ? 'current' : row.version === from ? 'available' : 'incompatible'
      return { status, version, from }
    } catch {
      throw new HttpError(502, '无法获取或核验固件清单，请检查发布源与签名')
    }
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
    if (
      req.headers.authorization !== undefined ||
      req.headers.cookie !== undefined ||
      (proxyKind && data.kind !== proxyKind)
    )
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
      if (atom) {
        await client.query(
          'INSERT INTO nota_hardware(board_id,board) VALUES($1,$2) ON CONFLICT DO NOTHING',
          [atom.id, atom.board],
        )
        const hardware = await client.query('SELECT board FROM nota_hardware WHERE board_id=$1', [
          atom.id,
        ])
        if (hardware.rows[0].board !== atom.board) throw new HttpError(409, '设备型号与首次激活记录不符')
      }
      // Reserved demo names cannot own a private device after setup:local.
      if (atom && demoNames.length)
        await client.query(revoke + 'board_id=$1 AND owner=ANY($2::text[])', [atom.id, demoNames])
      const result = await client.query(
        `INSERT INTO nota_devices(owner,kind,label,board_id,version,token_hash,last_seen)
         VALUES($1,$2,$3,$4,$5,$6,now()) ON CONFLICT(board_id) DO UPDATE
         SET token_hash=excluded.token_hash,version=excluded.version,last_seen=now(),expires=excluded.expires
         WHERE nota_devices.owner=excluded.owner`,
        [row.owner, data.kind, label, atom?.id, atom?.version, hash('device', token)],
      )
      if (!result.rowCount) throw new HttpError(409, '此设备已绑定，请从原账号解除连接')
      return { token, owner: row.owner }
    })
  })
  app.delete('/api/devices/:id', async (req) => {
    const owner = await browser(req)
    const { id } = deviceParams.parse(req.params)
    await pool.query(revoke + 'owner=$1 AND id=$2', [owner, id])
    return { ok: true }
  })
  app.patch('/api/device/board', async (req) => {
    const current = await device(req)
    if (current.kind !== 'atom') throw new HttpError(403, '仅限硬件上报版本')
    const info = boardInfo.parse(req.body)
    const result = await pool.query(
      `UPDATE nota_devices d SET version=$4,last_seen=now() FROM nota_hardware h
       WHERE d.id=$1 AND d.board_id=$2 AND h.board_id=d.board_id AND h.board=$3
         AND d.revoked_at IS NULL AND d.expires>now()`,
      [current.id, info.id, info.board, info.version],
    )
    if (!result.rowCount) throw new HttpError(409, '设备标识或板型不符，请核对当前连接')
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
    await pool.query(revoke + 'id=$1', [id])
    return { ok: true }
  })
  // Devices cannot create other credentials, manage voiceprints or change accounts.
  return async (req: FastifyRequest, allowAtom = false): Promise<Identity> => {
    if (req.headers.authorization === undefined)
      return { owner: await browser(req), id: null, kind: 'web' }
    const row = await device(req)
    if (!allowAtom && row.kind !== 'mobile') throw new HttpError(403, '硬件只可提交便签')
    return { owner: row.owner, id: row.id, kind: row.kind }
  }
}
