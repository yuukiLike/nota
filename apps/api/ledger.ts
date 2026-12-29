import { createHash } from 'node:crypto'
import type { Result } from '@nota/agent/types'
import type { AppleReservation, Todo } from '@nota/client'
import { selectedAgent } from './profile.ts'
import { transaction, type Pool, type PoolClient } from '@nota/database'
import type { Identity } from './devices.ts'

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
const today = "(clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date"
const charged = "state <> 'failed' AND quota_reset_at IS NULL"

export async function resetDevQuota(pool: Pool, owner: string) {
  return transaction(pool, async (c) => {
    // Serialize with admission. A submission after this reset always counts.
    await c.query('SELECT id FROM nota_accounts WHERE id=$1 FOR UPDATE', [owner])
    await c.query(
      `UPDATE nota_runs SET quota_reset_at=statement_timestamp()
       WHERE owner=$1 AND ${charged}
         AND bill_day=(statement_timestamp() AT TIME ZONE 'Asia/Shanghai')::date`,
      [owner],
    )
    return { ok: true }
  })
}

// Called with the account row locked. A replay must work even at 10/10,
// after midnight, and after a worker has replaced the empty input with ASR text.
async function findReplay(
  c: PoolClient,
  owner: string,
  key: string,
  fingerprint: string,
  hasAudio: boolean,
  recordingId?: string,
) {
  const fields = 'SELECT id,state,fingerprint,recording_id FROM nota_runs WHERE owner=$1 AND '
  const request = await c.query(
    fields +
      `(request_key=$2 OR id=(SELECT run FROM nota_request_aliases WHERE owner=$1 AND request_key=$2))`,
    [owner, key],
  )
  let prior = request.rows[0]
  if (!prior && hasAudio) {
    // Legacy clients have no capture UUID. Limit content matching to their
    // identical, nonfailed uploads on the same billing day.
    const recording = recordingId
      ? await c.query(fields + 'recording_id=$2', [owner, recordingId])
      : await c.query(
          fields +
            `recording_id IS NULL AND fingerprint=$2 AND bill_day=${today}
          AND state<>'failed' ORDER BY serial LIMIT 1`,
          [owner, fingerprint],
        )
    prior = recording.rows[0]
  }
  if (!prior) return
  if (prior.fingerprint !== fingerprint || (recordingId && prior.recording_id !== recordingId))
    throw new HttpError(409, '同一提交或录音编号的内容不一致，请先核对已有记录')
  if (!request.rowCount)
    await c.query('INSERT INTO nota_request_aliases(owner,request_key,run) VALUES($1,$2,$3)', [
      owner,
      key,
      prior.id,
    ])
  return { id: prior.id, state: prior.state, replay: true }
}

export async function admit(
  pool: Pool,
  source: Identity,
  key: string,
  input: string,
  audio: Buffer | undefined,
  processing: string,
  recordingId?: string,
) {
  const { owner } = source
  const fingerprint = digest(JSON.stringify([input, audio?.toString('base64')]))
  return transaction(pool, async (c) => {
    // At READ COMMITTED the statement after this lock sees the previous owner's commit.
    const account = await c.query('SELECT studio FROM nota_accounts WHERE id=$1 FOR UPDATE', [owner])
    const prior = await findReplay(c, owner, key, fingerprint, !!audio, recordingId)
    if (prior) return prior
    const result = await c.query(
      'WITH billing AS (SELECT ' +
        today +
        ' AS day) ' +
        'INSERT INTO nota_runs(owner,request_key,fingerprint,bill_day,slot,input,audio,verified,processing,agent,device_id,source_kind,recording_id) ' +
        'SELECT $1,$2,$3,day,n,$4,$5,$6,$7,$8,$9,$10,$11 FROM billing,generate_series(1,10) AS s(n) ' +
        `WHERE NOT EXISTS (SELECT FROM nota_runs WHERE owner=$1 AND bill_day=day AND slot=n AND ${charged}) ` +
        'ORDER BY n LIMIT 1 RETURNING id,state',
      [
        owner,
        key,
        fingerprint,
        input,
        audio,
        !audio,
        processing,
        selectedAgent(account.rows[0].studio),
        source.id,
        source.kind,
        recordingId,
      ],
    )
    if (!result.rowCount) throw new HttpError(429, '今日 10 次已用完，上海时间零点恢复')
    return { ...result.rows[0], replay: false }
  })
}
const sourceJoin = 'LEFT JOIN nota_device_sources d ON d.id=r.device_id AND d.owner=r.owner'
const source = `json_build_object('id',r.device_id,'kind',coalesce(r.source_kind,'unknown'),
  'label',coalesce(d.label,CASE WHEN r.source_kind='web' THEN '网页' ELSE '早期记录' END)) AS source`
// Resolve cited devices at read time. Renames apply to old answers without
// changing the stored agent output or sharing device names with the model.
const citations = `(SELECT json_object_agg(cited.id, device.label)
  FROM jsonb_array_elements(r.result->'sources') ref
  JOIN nota_runs cited ON cited.id=(ref->>'id')::uuid AND cited.owner=r.owner
  JOIN nota_device_sources device ON device.id=cited.device_id AND device.owner=r.owner
  ) AS citation_labels`
const fields = `r.id,r.recording_id AS "recordingId",r.input,r.created,r.state,r.result,r.failure,r.verified,r.audio IS NOT NULL AS audio,
  r.expires,r.agent->>'name' AS agent_name,${source},${citations},
  CASE WHEN r.proposal='pending' AND r.expires<=clock_timestamp() THEN 'expired' ELSE r.proposal END AS proposal`
export async function getRun(pool: Pool, owner: string, id: string) {
  const row = (
    await pool.query(`SELECT ${fields} FROM nota_runs r ${sourceJoin} WHERE r.owner=$1 AND r.id=$2`, [
      owner,
      id,
    ])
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
  deviceId?: string,
) {
  const conditions = {
    all: 'true',
    starred: 'starred',
    audio: 'audio IS NOT NULL',
    pending: "state='ready' AND (NOT verified OR (proposal='pending' AND r.expires>clock_timestamp()))",
  }
  const byKind = deviceId === 'web' || deviceId === 'unknown'
  const { rows } = await pool.query(
    `SELECT ${fields},starred FROM nota_runs r ${sourceJoin}
     WHERE r.owner=$1 AND ${conditions[filter]}
       AND ($4::uuid IS NULL OR r.device_id=$4)
       AND ($5::text IS NULL OR coalesce(r.source_kind,'unknown')=$5)
       AND ($2::uuid IS NULL OR serial < (SELECT serial FROM nota_runs WHERE owner=$1 AND id=$2))
       AND ($3::text='' OR strpos(lower(input), lower($3))>0
            OR strpos(lower(result->>'summary'), lower($3))>0
            OR strpos(lower(result->'proposal'->>'title'), lower($3))>0)
     ORDER BY serial DESC LIMIT 21`,
    [owner, before, query, byKind ? null : deviceId, byKind ? deviceId : null],
  )
  return { items: rows.slice(0, 20), more: rows.length > 20 }
}

const todoSelect = `SELECT t.id,t.run,t.title,t.created,t.done,t.remind_at,${source},
  r.result->'proposal'->'calendar' AS calendar,
  CASE WHEN t.apple_saved THEN 'saved' WHEN t.apple_attempt IS NULL THEN 'off'
       WHEN t.apple_device_id=$2 OR t.apple_mac_id=$3 THEN 'here' ELSE 'other' END AS apple,
  CASE WHEN phone.id IS NULL THEN 'off' WHEN phone.id=$2 THEN 'here' ELSE 'other' END AS notification
  FROM nota_todos t JOIN nota_runs r ON r.id=t.run ${sourceJoin}
  LEFT JOIN nota_devices phone ON phone.id=t.notification_device_id AND phone.owner=r.owner
    AND phone.revoked_at IS NULL AND phone.expires>now()
  WHERE r.owner=$1`

export async function confirmedTodo(pool: Pool, owner: string, mac: string, id: string): Promise<Todo> {
  const {
    rows: [row],
  } = await pool.query(
    `${todoSelect} AND t.id=$4 AND r.state='ready' AND r.verified AND r.proposal='confirmed'`,
    [owner, null, mac, id],
  )
  if (!row) throw new HttpError(404, '找不到已确认的待办')
  return { ...row, created: row.created.toISOString(), remind_at: row.remind_at?.toISOString() ?? null }
}

export async function state(pool: Pool, owner: string, viewer: string | null, mac?: string) {
  const [count, runs, todos, sources] = await Promise.all([
    pool.query(
      `SELECT count(*)::int AS used FROM nota_runs WHERE owner=$1 AND ${charged} AND bill_day=${today}`,
      [owner],
    ),
    pool.query(
      `SELECT ${fields} FROM nota_runs r ${sourceJoin} WHERE r.owner=$1 ORDER BY serial DESC LIMIT 200`,
      [owner],
    ),
    pool.query(`${todoSelect} ORDER BY t.created DESC`, [owner, viewer, mac]),
    pool.query(
      `SELECT id,kind,label FROM nota_device_sources d WHERE owner=$1 AND
         ((revoked_at IS NULL AND (kind='atom' OR expires>now()))
          OR EXISTS (SELECT 1 FROM nota_runs r WHERE r.owner=$1 AND r.device_id=d.id))
       UNION ALL SELECT NULL,'web','网页'
       UNION ALL SELECT NULL,'unknown','早期记录'
         WHERE EXISTS (SELECT 1 FROM nota_runs WHERE owner=$1 AND source_kind IS NULL)
       ORDER BY kind,label,id`,
      [owner],
    ),
  ])
  return {
    owner,
    used: count.rows[0].used,
    runs: runs.rows,
    todos: todos.rows,
    sources: sources.rows,
    mac: mac ? true : undefined,
  }
}

// A calendar alarm is part of the confirmed event. Never silently omit an
// elapsed alarm or also turn it into a separate Nota reminder.
export function proposalDeadline(proposal?: Result['proposal']) {
  if (!proposal?.calendar) return proposal?.remindAt ?? null
  const { startAt, endAt, alarmMinutesBefore } = proposal.calendar
  const start = Date.parse(startAt)
  const deadline = new Date(start - (alarmMinutesBefore ?? 0) * 60_000)
  if (
    proposal.remindAt != null ||
    !(start < Date.parse(endAt)) ||
    !Number.isFinite(deadline.getTime()) ||
    (alarmMinutesBefore !== undefined &&
      (!Number.isSafeInteger(alarmMinutesBefore) || alarmMinutesBefore <= 0))
  )
    throw new HttpError(409, '日程时间无效，请核对后重新提交')
  return deadline
}

export async function decide(
  pool: Pool,
  owner: string,
  id: string,
  action: 'verify' | 'cancel' | 'confirm',
  verify = false,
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
    const proposal = row.result?.proposal
    if (row.proposal === 'confirmed') {
      const saved = await c.query(
        'SELECT id,run,title,done,created,remind_at FROM nota_todos WHERE run=$1',
        [id],
      )
      return { ...saved.rows[0], calendar: proposal?.calendar }
    }
    if (action === 'cancel' && row.proposal) {
      await c.query("UPDATE nota_runs SET proposal='cancelled' WHERE id=$1", [id])
      return { cancelled: true }
    }
    if (!row.verified && !verify) throw new HttpError(409, '请先核对录音原话')
    if (!proposal) throw new HttpError(409, '没有可确认的提议')
    // Verify only as part of a valid confirmation. An expired or cancelled
    // proposal must not make an unchecked transcript available to search.
    const accepted = await c.query(
      `UPDATE nota_runs SET proposal='confirmed',verified=true
       WHERE id=$1 AND proposal='pending' AND expires>clock_timestamp()
       AND ($2::timestamptz IS NULL OR $2>clock_timestamp())`,
      [id, proposalDeadline(proposal)],
    )
    if (!accepted.rowCount) throw new HttpError(409, '提议无效、已放弃或已过期')
    const saved = await c.query(
      'INSERT INTO nota_todos(run,title,remind_at) VALUES($1,$2,$3) RETURNING id,run,title,done,created,remind_at',
      [id, proposal.title, proposal.remindAt],
    )
    return { ...saved.rows[0], calendar: proposal.calendar }
  })
}

async function activePhone(c: PoolClient, owner: string, id: string) {
  const active = await c.query(
    'SELECT 1 FROM nota_devices WHERE id=$1 AND owner=$2 AND revoked_at IS NULL AND expires>now()',
    [id, owner],
  )
  return !!active.rowCount
}

export async function claimReminder(pool: Pool, user: Identity, todo: string, takeover: boolean) {
  if (user.kind !== 'mobile') throw new HttpError(403, '请在接收提醒的手机上操作')
  await transaction(pool, async (c) => {
    const {
      rows: [row],
    } = await c.query(
      `SELECT t.notification_device_id AS phone, t.apple_attempt, t.apple_saved,
              t.remind_at>clock_timestamp() AND NOT t.done AS eligible
       FROM nota_todos t JOIN nota_runs r ON r.id=t.run
       WHERE t.id=$1 AND r.owner=$2 FOR UPDATE OF t`,
      [todo, user.owner],
    )
    if (!row) throw new HttpError(404, '找不到待办')
    if (!row.eligible) throw new HttpError(409, '只能开启尚未完成且未到期的提醒')
    if (row.apple_saved) throw new HttpError(409, '已保存到 Apple 提醒事项')
    if (row.phone === user.id) return
    if (row.apple_attempt) throw new HttpError(409, '正在核对 Apple 写入结果，暂时不能更换提醒手机')
    if (row.phone && !takeover && (await activePhone(c, user.owner, row.phone)))
      throw new HttpError(409, '此提醒已指定其他手机，请刷新后确认是否接管')
    await c.query('UPDATE nota_todos SET notification_device_id=$2 WHERE id=$1', [todo, user.id])
  })
  return { ok: true }
}

type Writer = Identity | { kind: 'mac'; owner: string; id: string }
type Reserve = { action: 'reserve' }
type Receipt = { action: 'complete' | 'release'; attempt: string }

export function writeApple(
  pool: Pool,
  user: Writer,
  todo: string,
  input: Reserve,
): Promise<AppleReservation>
export function writeApple(pool: Pool, user: Writer, todo: string, input: Receipt): Promise<{ ok: true }>
export function writeApple(
  pool: Pool,
  user: Writer,
  todo: string,
  input: Reserve | Receipt,
): Promise<AppleReservation | { ok: true }>
export async function writeApple(
  pool: Pool,
  user: Writer,
  todo: string,
  input: Reserve | Receipt,
): Promise<AppleReservation | { ok: true }> {
  if ((user.kind !== 'mobile' && user.kind !== 'mac') || !user.id)
    throw new HttpError(403, '请在已配对的手机或本机 Mac 上操作')
  const phoneId = user.kind === 'mobile' ? user.id : null
  const macId = user.kind === 'mac' ? user.id : null
  return transaction(pool, async (c) => {
    const {
      rows: [row],
    } = await c.query(
      `SELECT t.apple_device_id=$3 OR t.apple_mac_id=$4 AS here,
              t.apple_attempt, t.apple_saved, t.notification_device_id,
              t.done, t.remind_at, r.result->'proposal' AS proposal
       FROM nota_todos t JOIN nota_runs r ON r.id=t.run
       WHERE t.id=$1 AND r.owner=$2 AND r.state='ready' AND r.verified AND r.proposal='confirmed'
       FOR UPDATE OF t`,
      [todo, user.owner, phoneId, macId],
    )
    if (!row) throw new HttpError(404, '找不到已确认的待办')

    // Completing a pending native write is safe after the item is done or due.
    // A delayed response must never affect a newer attempt on the same phone.
    if (input.action !== 'reserve') {
      if (!row.here || row.apple_attempt !== input.attempt)
        throw new HttpError(409, '写入编号或设备不匹配，请刷新后核对')
      if (input.action === 'release') {
        if (row.apple_saved) throw new HttpError(409, '已保存到 Apple，不能撤销写入记录')
        await c.query(
          'UPDATE nota_todos SET apple_device_id=NULL,apple_mac_id=NULL,apple_attempt=NULL WHERE id=$1',
          [todo],
        )
      } else if (!row.apple_saved) {
        await c.query('UPDATE nota_todos SET apple_saved=true,notification_device_id=NULL WHERE id=$1', [
          todo,
        ])
      }
      return { ok: true }
    }

    if (row.apple_saved) return { status: 'saved' }
    if (row.here) return { status: 'recover', attempt: row.apple_attempt }
    if (row.apple_attempt) throw new HttpError(409, '请在原设备核对 Apple 写入结果')
    if (row.done) throw new HttpError(409, '已完成的待办不能写入 Apple')
    const phone = row.notification_device_id
    if (phone && phone !== phoneId && (await activePhone(c, user.owner, phone)))
      throw new HttpError(409, '请在接收提醒的原设备上操作')
    const reserved = await c.query(
      `UPDATE nota_todos SET apple_device_id=$2,apple_mac_id=$3,apple_attempt=gen_random_uuid()
       WHERE id=$1 AND ($4::timestamptz IS NULL OR $4>clock_timestamp())
       RETURNING apple_attempt`,
      [todo, phoneId, macId, row.remind_at ?? proposalDeadline(row.proposal)],
    )
    if (!reserved.rowCount) throw new HttpError(409, '日程或提醒时间已过')
    return { status: 'reserved', attempt: reserved.rows[0].apple_attempt }
  })
}
