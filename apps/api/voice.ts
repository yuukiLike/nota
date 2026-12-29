import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { transaction, type Pool } from '@nota/database'
import { unit, similar, seal, open, clip, type VoiceEngine } from '@nota/speech/voice'
import { HttpError } from './ledger.ts'
import { type BrowserAuth, throttle } from './devices.ts'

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
