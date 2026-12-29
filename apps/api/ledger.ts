import { createHash } from 'node:crypto'
import { selectedAgent } from './profile.ts'
import { transaction, type Pool, type PoolClient } from '@nota/database'

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
const today = "(clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date"

export async function admit(
  pool: Pool,
  owner: string,
  key: string,
  input: string,
  audio: Buffer | undefined,
  processing: string,
) {
  const fingerprint = digest(JSON.stringify([input, audio?.toString('base64')]))
  return transaction(pool, async (c) => {
    // At READ COMMITTED the statement after this lock sees the previous owner's commit.
    const account = await c.query('SELECT studio FROM nota_accounts WHERE id=$1 FOR UPDATE', [owner])
    const prior = (
      await c.query('SELECT id,fingerprint,state FROM nota_runs WHERE owner=$1 AND request_key=$2', [
        owner,
        key,
      ])
    ).rows[0]
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new HttpError(409, '同一提交编号的内容不一致')
      return { id: prior.id, state: prior.state, replay: true }
    }
    const result = await c.query(
      'WITH billing AS (SELECT ' +
        today +
        ' AS day) ' +
        'INSERT INTO nota_runs(owner,request_key,fingerprint,bill_day,slot,input,audio,verified,processing,agent) ' +
        'SELECT $1,$2,$3,day,n,$4,$5,$6,$7,$8 FROM billing,generate_series(1,10) AS s(n) ' +
        "WHERE NOT EXISTS (SELECT FROM nota_runs WHERE owner=$1 AND bill_day=day AND slot=n AND state<>'failed') " +
        'ORDER BY n LIMIT 1 RETURNING id,state',
      [owner, key, fingerprint, input, audio, !audio, processing, selectedAgent(account.rows[0].studio)],
    )
    if (!result.rowCount) throw new HttpError(429, '今日 10 次已用完，上海时间零点恢复')
    return { ...result.rows[0], replay: false }
  })
}
const fields =
  "id,input,created,state,result,failure,verified,audio IS NOT NULL AS audio,expires,agent->>'name' AS agent_name," +
  "CASE WHEN proposal='pending' AND expires<=clock_timestamp() THEN 'expired' ELSE proposal END AS proposal"
export async function getRun(pool: Pool, owner: string, id: string) {
  const row = (
    await pool.query('SELECT ' + fields + ' FROM nota_runs WHERE owner=$1 AND id=$2', [owner, id])
  ).rows[0]
  if (!row) throw new HttpError(404, '找不到记录')
  return row
}

// Page by the last visible run, so new arrivals cannot displace older results.
export async function historyPage(
  pool: Pool,
  owner: string,
  query: string,
  filter: 'all' | 'starred' | 'pending' | 'audio',
  before?: string,
) {
  const conditions = {
    all: 'true',
    starred: 'starred',
    audio: 'audio IS NOT NULL',
    pending: "state='ready' AND (NOT verified OR (proposal='pending' AND expires>clock_timestamp()))",
  }
  const { rows } = await pool.query(
    `SELECT ${fields},starred FROM nota_runs
     WHERE owner=$1 AND ${conditions[filter]}
       AND ($2::uuid IS NULL OR serial < (SELECT serial FROM nota_runs WHERE owner=$1 AND id=$2))
       AND ($3::text='' OR strpos(lower(input), lower($3))>0
            OR strpos(lower(result->>'summary'), lower($3))>0
            OR strpos(lower(result->'proposal'->>'title'), lower($3))>0)
     ORDER BY serial DESC LIMIT 21`,
    [owner, before, query],
  )
  return { items: rows.slice(0, 20), more: rows.length > 20 }
}

export async function state(pool: Pool, owner: string) {
  const [count, runs, todos] = await Promise.all([
    pool.query(
      "SELECT count(*)::int AS used FROM nota_runs WHERE owner=$1 AND state<>'failed' AND bill_day=" +
        today,
      [owner],
    ),
    pool.query('SELECT ' + fields + ' FROM nota_runs WHERE owner=$1 ORDER BY serial DESC LIMIT 200', [
      owner,
    ]),
    pool.query(
      'SELECT t.* FROM nota_todos t JOIN nota_runs r ON r.id=t.run WHERE r.owner=$1 ORDER BY t.created DESC',
      [owner],
    ),
  ])
  return { owner, used: count.rows[0].used, runs: runs.rows, todos: todos.rows }
}

export async function decide(
  pool: Pool,
  owner: string,
  id: string,
  action: 'verify' | 'cancel' | 'confirm',
) {
  return transaction(pool, async (c: PoolClient) => {
    const row = (
      await c.query('SELECT * FROM nota_runs WHERE owner=$1 AND id=$2 FOR UPDATE', [owner, id])
    ).rows[0]
    if (!row) throw new HttpError(404, '找不到记录')
    if (row.state !== 'ready') throw new HttpError(409, '尚未处理完成')
    if (action === 'verify') {
      await c.query('UPDATE nota_runs SET verified=true WHERE id=$1', [id])
      return { verified: true }
    }
    if (row.proposal === 'confirmed')
      return (await c.query('SELECT * FROM nota_todos WHERE run=$1', [id])).rows[0]
    if (action === 'cancel' && row.proposal) {
      await c.query("UPDATE nota_runs SET proposal='cancelled' WHERE id=$1", [id])
      return { cancelled: true }
    }
    if (!row.verified) throw new HttpError(409, '请先核对录音原话')
    const remindAt = row.result?.proposal?.remindAt ?? null
    const accepted = await c.query(
      `UPDATE nota_runs SET proposal='confirmed'
       WHERE id=$1 AND proposal='pending' AND expires>clock_timestamp()
       AND ($2::timestamptz IS NULL OR $2>clock_timestamp())`,
      [id, remindAt],
    )
    if (!accepted.rowCount) throw new HttpError(409, '提议无效、已放弃或已过期')
    return (
      await c.query('INSERT INTO nota_todos(run,title,remind_at) VALUES($1,$2,$3) RETURNING *', [
        id,
        row.result.proposal.title,
        remindAt,
      ])
    ).rows[0]
  })
}
