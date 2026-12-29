import type { Profile } from '../../packages/agent/catalog.ts'
import type { Pool } from 'pg'
import { InvalidOutput, ServiceError, runAgent, type Model, type Result } from '@nota/agent'

export type Engine = {
  model: Model
  system: string
  name: string
  live?: boolean
  localAsr?: boolean
  asr?: (audio: Uint8Array) => Promise<string>
}
export function processing(engine: Engine) {
  return (
    (engine.live ? 'live' : 'offline') +
    '/' +
    (!engine.asr ? 'manual' : engine.localAsr ? 'local' : 'service')
  )
}
export type Job = {
  id: string
  owner: string
  input: string
  agent: Profile | null
  generation: number
  processing: string
  serial: string
  audio: Buffer | null
}
export async function claim(pool: Pool): Promise<Job | undefined> {
  await pool.query(
    "UPDATE nota_runs SET state='failed',failure='处理进程多次中断',lease_until=NULL " +
      "WHERE state='running' AND generation>=2 AND lease_until<=clock_timestamp()",
  )
  return (
    await pool.query(
      "WITH next AS (SELECT id FROM nota_runs WHERE state='queued' OR " +
        "(state='running' AND generation<2 AND lease_until<=clock_timestamp()) " +
        'ORDER BY serial LIMIT 1 FOR UPDATE SKIP LOCKED) ' +
        "UPDATE nota_runs r SET state='running',generation=generation+1,lease_until=clock_timestamp()+interval '120 seconds' " +
        'FROM next WHERE r.id=next.id RETURNING r.id,r.owner,r.input,r.audio,r.generation,r.serial,r.processing,r.agent',
    )
  ).rows[0]
}
export async function finish(pool: Pool, job: Job, outcome: Result | string) {
  const failed = typeof outcome === 'string'
  const pending = !failed && !!outcome.proposal
  const saved = await pool.query(
    'UPDATE nota_runs SET state=$3,result=$4,failure=$5,lease_until=NULL,proposal=$6,' +
      "expires=CASE WHEN $6::text IS NOT NULL THEN clock_timestamp()+interval '15 minutes' END " +
      "WHERE id=$1 AND state='running' AND generation=$2 AND lease_until>clock_timestamp()",
    [
      job.id,
      job.generation,
      failed ? 'failed' : 'ready',
      failed ? null : outcome,
      failed ? outcome : null,
      pending ? 'pending' : null,
    ],
  )
  return saved.rowCount === 1
}
export async function step(pool: Pool, engine: Engine) {
  const job = await claim(pool)
  if (!job) return false
  let result: Result
  try {
    // Never send a queued local recording to a newly configured cloud provider after a restart.
    if (job.processing !== processing(engine))
      throw new ServiceError('处理模式已更改，请核对配置后重新提交')
    if (!job.input && job.audio) {
      if (!engine.asr) throw new ServiceError('未配置语音转写')
      job.input = await engine.asr(job.audio)
      const saved = await pool.query(
        "UPDATE nota_runs SET input=$3 WHERE id=$1 AND generation=$2 AND state='running' AND lease_until>clock_timestamp()",
        [job.id, job.generation, job.input],
      )
      if (!saved.rowCount) return true
    }
    result = await runAgent(
      job.input,
      job.agent?.prompt ?? engine.system,
      engine.model,
      async (query) => {
        const rows = await pool.query(
          "SELECT id,input AS text FROM nota_runs WHERE owner=$1 AND serial<$2 AND verified AND state='ready' " +
            "AND result->'events'='[]'::jsonb AND strpos(lower(input),lower($3))>0 ORDER BY serial DESC LIMIT 5",
          [job.owner, job.serial, query],
        )
        return rows.rows
      },
      job.agent ?? undefined,
    )
  } catch (err) {
    await finish(
      pool,
      job,
      err instanceof InvalidOutput || err instanceof ServiceError ? err.message : '处理异常，请重试',
    )
    return true
  }
  await finish(pool, job, result)
  return true
}
export function worker(pool: Pool, engine: Engine) {
  let stopped = false
  const loop = async () => {
    while (!stopped) {
      try {
        if (await step(pool, engine)) continue
      } catch {
        console.error('Worker 暂时无法获取或保存任务')
      }
      await new Promise((r) => setTimeout(r, 350))
    }
  }
  const running = loop()
  return async () => {
    stopped = true
    await running
  }
}
