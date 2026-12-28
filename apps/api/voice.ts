import { execFile } from 'node:child_process'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import { validWav } from '@nota/agent'
import { transaction } from './postgres.ts'
import { HttpError } from './ledger.ts'
import { type BrowserAuth, throttle } from './devices.ts'

export const voiceModel = new URL('../../.nota/campplus.onnx', import.meta.url)
export const voiceKey = new URL('../../.nota/voice.key', import.meta.url)
const checksum = 'e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25'
export const checkModel = (file: Buffer) => createHash('sha256').update(file).digest('hex') === checksum

export interface VoiceEngine {
  key: Buffer
  extract(audio: Buffer): Promise<number[]>
}

export function localVoice(key = readFileSync(voiceKey)): VoiceEngine {
  if (key.length !== 32 || !checkModel(readFileSync(voiceModel))) throw Error('声纹密钥或模型文件无效')
  const helper = fileURLToPath(new URL('./extract.cjs', import.meta.url))
  return {
    key,
    extract: (audio) =>
      new Promise((resolve, reject) => {
        const child = execFile(
          process.execPath,
          [helper, fileURLToPath(voiceModel)],
          { timeout: 12000, maxBuffer: 65536, env: { PATH: process.env.PATH } },
          (error, result) => {
            try {
              if (error) throw error
              resolve(JSON.parse(result))
            } catch {
              reject(new HttpError(503, '本地声纹模型暂不可用，请运行 pnpm voice:check'))
            }
          },
        )
        child.stdin?.on('error', () => {}).end(audio)
      }),
  }
}

export function unit(vector: number[]) {
  const values = z.array(z.number().finite()).min(2).max(2048).parse(vector)
  const length = Math.hypot(...values)
  if (length < 1e-8 || !Number.isFinite(length)) throw new HttpError(422, '声纹特征不足，请重新录制')
  return values.map((v) => v / length)
}

export function similar(a: number[], b: number[]) {
  return a.length === b.length && a.reduce((sum, v, i) => sum + v * b[i], 0) >= 0.5
}

// A template is valid only for the account and model used for enrollment.
function seal(engine: VoiceEngine, owner: string, vector: number[]) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', engine.key, iv)
  cipher.setAAD(Buffer.from(checksum + owner))
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(vector)), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
}
function open(engine: VoiceEngine, owner: string, bytes: Buffer) {
  try {
    const decipher = createDecipheriv('aes-256-gcm', engine.key, bytes.subarray(0, 12))
    decipher.setAAD(Buffer.from(checksum + owner))
    decipher.setAuthTag(bytes.subarray(12, 28))
    return unit(
      JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString()),
    )
  } catch {
    throw new HttpError(409, '无法读取声纹，请删除后重新登记')
  }
}

function clip(base64: string) {
  const wav = Buffer.from(base64, 'base64')
  if (!validWav(wav) || wav.length < 64044) throw new HttpError(400, '请录制 2 到 10 秒清晰语音')
  // Reject quiet recordings before loading the model. This is not a liveness check.
  let active = 0
  for (let p = 44; p + 640 <= wav.length; p += 640) {
    let energy = 0
    for (let i = p; i < p + 640; i += 2) energy += wav.readInt16LE(i) ** 2
    if (energy / 320 > 200 ** 2) active++
  }
  if (active < 50) throw new HttpError(422, '有效声音太短或过轻，请靠近麦克风重录')
  return wav
}
export function registerVoice(
  app: FastifyInstance,
  pool: Pool,
  browser: BrowserAuth,
  engine?: VoiceEngine,
) {
  const limit = throttle(15)
  let busy = false
  app.get('/api/voice', async (req) => {
    const owner = await browser(req)
    const { rowCount } = await pool.query('SELECT 1 FROM nota_voiceprints WHERE owner=$1', [owner])
    return { enabled: !!engine, enrolled: !!rowCount }
  })
  app.delete('/api/voice', async (req) => {
    const owner = await browser(req)
    await transaction(pool, async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(33869,hashtext($1))', [owner])
      await c.query('DELETE FROM nota_voiceprints WHERE owner=$1', [owner])
    })
    return { ok: true }
  })
  for (const action of ['enroll', 'compare'] as const) {
    app.post('/api/voice/' + action, async (req) => {
      const owner = await browser(req)
      if (!engine) throw new HttpError(403, '请先启用本地声纹功能并使用独立账号')
      limit()
      const sample = z.object({ wav: z.string().max(430000), consent: z.literal(true) }).strict()
      const existing = z.object({ runId: z.string().uuid(), consent: z.literal(true) }).strict()
      const input = (action === 'enroll' ? sample : z.union([sample, existing])).parse(req.body)
      if (busy) throw new HttpError(429, '正在比对，请稍后再试')
      busy = true
      try {
        const wav =
          'wav' in input
            ? input.wav
            : (
                await pool.query('SELECT audio FROM nota_runs WHERE owner=$1 AND id=$2', [
                  owner,
                  input.runId,
                ])
              ).rows[0]?.audio?.toString('base64')
        if (!wav) throw new HttpError(404, '找不到录音')
        const audio = clip(wav)
        if (action === 'enroll')
          return await transaction(pool, async (c) => {
            await c.query('SELECT pg_advisory_xact_lock(33869,hashtext($1))', [owner])
            const vector = unit(await engine.extract(audio))
            const saved = await c.query(
              'INSERT INTO nota_voiceprints(owner,template) VALUES($1,$2) ON CONFLICT DO NOTHING',
              [owner, seal(engine, owner, vector)],
            )
            if (!saved.rowCount) throw new HttpError(409, '已经登记，请先删除旧声纹')
            return { enrolled: true }
          })
        const vector = unit(await engine.extract(audio))
        const {
          rows: [row],
        } = await pool.query('SELECT template FROM nota_voiceprints WHERE owner=$1', [owner])
        if (!row) throw new HttpError(409, '请先登记本人的声纹')
        return { similar: similar(open(engine, owner, row.template), vector) }
      } finally {
        busy = false
      }
    })
  }
}
