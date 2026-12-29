import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { vocabularyAgent, type Word, type Workspace } from '../../packages/agent/catalog.ts'
import { runVocabulary, suggestions } from '../../packages/agent/vocabulary.ts'
import { HttpError } from './ledger.ts'
import { transaction } from './postgres.ts'
import { withVocabulary } from './profile.ts'

const identity = z.object({ id: z.string().uuid() }).strict()
const revision = z.number().int().positive()
const columns = 'id,term,aliases,category,context,source,confirmed,revision,updated'

async function list(db: PoolClient | Pool, owner: string): Promise<Word[]> {
  return (
    await db.query(
      'SELECT ' + columns + ' FROM nota_vocabulary WHERE owner=$1 ORDER BY confirmed,updated DESC',
      [owner],
    )
  ).rows
}

function settings(studio: Workspace | null) {
  if (!studio) return vocabularyAgent
  return withVocabulary(studio).agents.find((a) => a.id === 'vocabulary')!
}

export function registerVocabulary(
  app: FastifyInstance,
  pool: Pool,
  browser: (req: FastifyRequest) => Promise<string>,
  previewReceipt: (owner: string, audio: Buffer, original: string) => string,
) {
  // Serialize spellings and aliases per account, including concurrent approvals and extractions.
  const change = async <T>(
    req: FastifyRequest,
    fn: (db: PoolClient, owner: string, studio: Workspace | null) => Promise<T>,
  ) => {
    const owner = await browser(req)
    return transaction(pool, async (db) => {
      const { rows } = await db.query('SELECT studio FROM nota_accounts WHERE id=$1 FOR UPDATE', [owner])
      return fn(db, owner, rows[0].studio)
    })
  }
  app.get('/api/vocabulary', async (req) => list(pool, await browser(req)))
  app.post('/api/vocabulary/analyze', async (req) => {
    const { id, original, receipt } = identity
      .extend({
        original: z.string().min(1).max(2000),
        receipt: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .parse(req.body)
    return change(req, async (db, owner, studio) => {
      // The corrected text must come from the same account's submitted recording.
      // Verify the local preview without persisting a second transcript.
      const {
        rows: [run],
      } = await db.query(
        "SELECT audio,input FROM nota_runs WHERE owner=$1 AND id=$2 AND audio IS NOT NULL AND processing IN ('offline/local','live/local')",
        [owner, id],
      )
      if (
        !run ||
        !timingSafeEqual(Buffer.from(receipt), Buffer.from(previewReceipt(owner, run.audio, original)))
      )
        throw new HttpError(409, '找不到匹配的转写记录')
      const agent = settings(studio)
      const result = await runVocabulary(agent, original, run.input, () => list(db, owner))
      // Save only the proposed fragments. The source sentence stays out of the vocabulary.
      for (const pair of result.candidates) {
        await db.query(
          "INSERT INTO nota_vocabulary (owner,term,aliases,category,source,confirmed) VALUES ($1,$2,$3,'通用','correction',false)",
          [owner, pair.term, [pair.alias]],
        )
      }
      return result
    })
  })
  app.post('/api/vocabulary/matches', async (req) => {
    const owner = await browser(req)
    const { input } = z
      .object({ input: z.string().min(1).max(2000) })
      .strict()
      .parse(req.body)
    const { rows } = await pool.query('SELECT studio FROM nota_accounts WHERE id=$1', [owner])
    if (!settings(rows[0].studio).tools.includes('search_vocabulary'))
      throw new HttpError(403, '词库助手的查询权限已关闭')
    return suggestions(await list(pool, owner), input)
  })

  // Approval is deliberately limited to the exact correction that was proposed.
  app.post('/api/vocabulary/:id/confirm', (req) =>
    change(req, async (db, owner) => {
      const { id } = identity.parse(req.params)
      const body = z.object({ revision }).strict().parse(req.body)
      const saved = await db.query(
        "UPDATE nota_vocabulary SET confirmed=true,revision=revision+1,updated=clock_timestamp() WHERE owner=$1 AND id=$2 AND revision=$3 AND NOT confirmed AND source='correction'",
        [owner, id, body.revision],
      )
      if (!saved.rowCount) throw new HttpError(409, '候选已变更，请刷新后重试')
      return list(db, owner)
    }),
  )
  app.delete('/api/vocabulary/:id', (req) =>
    change(req, async (db, owner) => {
      const { id } = identity.parse(req.params)
      const body = z.object({ revision }).strict().parse(req.body)
      const removed = await db.query(
        'DELETE FROM nota_vocabulary WHERE owner=$1 AND id=$2 AND revision=$3',
        [owner, id, body.revision],
      )
      if (!removed.rowCount) throw new HttpError(409, '词条已变更，请刷新后重试')
      return list(db, owner)
    }),
  )
}
