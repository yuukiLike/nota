import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { categories, vocabularyAgent, type Word, type Workspace } from '../../packages/agent/catalog.ts'
import { runVocabulary, spellings, suggestions } from '../../packages/agent/vocabulary.ts'
import { HttpError } from './ledger.ts'
import { transaction } from './postgres.ts'
import { withVocabulary } from './profile.ts'

const spelling = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^\p{C}]+$/u)
const fields = z
  .object({
    term: spelling,
    aliases: z.array(spelling).max(12),
    category: z.enum(categories),
    context: z.string().trim().max(160),
  })
  .strict()
const identity = z.object({ id: z.string().uuid() }).strict()
const revision = z.number().int().positive()
const text = z.string().trim().min(1).max(2000)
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
) {
  // Serialize spellings and aliases per account, including concurrent approvals and edits.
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
    const { before, after } = z.object({ before: text, after: text }).strict().parse(req.body)
    return change(req, async (db, owner, studio) => {
      const agent = settings(studio)
      const words = agent.tools.includes('search_vocabulary') ? await list(db, owner) : []
      const result = runVocabulary(agent, before, after, words)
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

  const save = (req: FastifyRequest, update: boolean) =>
    change(req, async (db, owner) => {
      const id = update ? identity.parse(req.params).id : undefined
      const entry = fields.extend({ revision: update ? revision : z.undefined() }).parse(req.body)
      const { term, aliases, category, context } = entry
      const keys = spellings(entry)
      if (new Set(keys).size !== keys.length) throw new HttpError(400, '规范词和别名不能重复')
      const existing = await list(db, owner)
      if (existing.some((w) => w.id !== id && spellings(w).some((key) => keys.includes(key))))
        throw new HttpError(409, '规范词或别名已占用，请检查已有词条和待确认项')
      const values = [owner, term, aliases, category, context]
      if (!id) {
        await db.query(
          "INSERT INTO nota_vocabulary(owner,term,aliases,category,context,source,confirmed) VALUES ($1,$2,$3,$4,$5,'manual',true)",
          values,
        )
      } else {
        // A deliberate confirmation in the review form is required for pending words.
        const saved = await db.query(
          'UPDATE nota_vocabulary SET term=$2,aliases=$3,category=$4,context=$5,confirmed=true,revision=revision+1,updated=clock_timestamp() WHERE owner=$1 AND id=$6 AND revision=$7',
          [...values, id, entry.revision],
        )
        if (!saved.rowCount) throw new HttpError(409, '词条已变更，请刷新后重试')
      }
      return list(db, owner)
    })
  app.post('/api/vocabulary', (req) => save(req, false))
  app.put('/api/vocabulary/:id', (req) => save(req, true))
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
