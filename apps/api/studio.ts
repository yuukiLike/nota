import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import { InvalidOutput, localModel, noteFlow, runAgent } from '@nota/agent'
import { noteTools, type Workspace } from '../../packages/agent/catalog.ts'
import { HttpError } from './ledger.ts'

import { runVocabulary, vocabularyFlow } from '../../packages/agent/vocabulary.ts'
import { profile, withVocabulary } from './profile.ts'
const workspace = z
  .object({
    revision: z.number().int().nonnegative().max(2147483646),
    active: z.string(),
    agents: z.array(profile).min(1).max(13),
  })
  .strict()

function initial(system: string): Workspace {
  return {
    revision: 0,
    active: 'notes',
    agents: [
      { id: 'notes', name: '便签助手', prompt: system, rounds: 3, tools: noteTools.map((t) => t.id) },
    ],
  }
}

// The same two compiled graphs serve every account. Permissions stay per profile.
const workflows = { notes: await noteFlow(), vocabulary: await vocabularyFlow() }

export function registerStudio(
  app: FastifyInstance,
  pool: Pool,
  browser: (req: FastifyRequest) => Promise<string>,
  system: string,
) {
  app.get('/api/studio', async (req) => {
    const owner = await browser(req)
    const { rows } = await pool.query('SELECT studio FROM nota_accounts WHERE id=$1', [owner])
    const defaults = withVocabulary(initial(system))
    return {
      workspace: withVocabulary(rows[0].studio ?? defaults),
      defaults: defaults.agents,
      workflows,
    }
  })
  app.put('/api/studio', async (req) => {
    const owner = await browser(req)
    const config = workspace.parse(req.body)
    const { agents, active, revision } = config
    const ids = new Set(agents.map((a) => a.id))
    if (
      !ids.has('notes') ||
      !ids.has('vocabulary') ||
      active === 'vocabulary' ||
      !ids.has(active) ||
      ids.size !== agents.length ||
      new Set(agents.map((a) => a.name.toLowerCase())).size !== agents.length
    )
      throw new HttpError(400, '请保留内置助手，选择默认 Agent 并使用不同的名称')
    const next = { ...config, revision: revision + 1 }
    const saved = await pool.query(
      "UPDATE nota_accounts SET studio=$2 WHERE id=$1 AND coalesce((studio->>'revision')::int,0)=$3",
      [owner, next, revision],
    )
    if (!saved.rowCount) throw new HttpError(409, '其他页面已修改配置。请重新载入后再编辑')
    return next
  })
  // Always isolated from the account ledger, remote services and personal notes.
  app.post('/api/studio/test', async (req) => {
    await browser(req)
    const { agent, input, history } = z
      .object({
        agent: profile,
        input: z.string().trim().min(1).max(2000),
        history: z.string().trim().max(2000),
      })
      .strict()
      .parse(req.body)
    try {
      const path: string[] = []
      if (agent.id === 'vocabulary') {
        const { trace } = await runVocabulary(agent, history, input, async () => [], path)
        return { ...trace, path }
      }
      const result = await runAgent(
        input,
        agent.prompt,
        localModel(),
        async (query) =>
          history.toLowerCase().includes(query.toLowerCase()) ? [{ id: 'sample', text: history }] : [],
        agent,
        path,
      )
      return { ...result, path }
    } catch (e) {
      if (e instanceof InvalidOutput) throw new HttpError(422, e.message)
      throw e
    }
  })
}
