import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { claim, finish, step } from '../apps/api/worker.ts'
import { sandbox } from './support.ts'

const { urls, pools, engine, close } = await sandbox()
const pool = pools[0]
const path = '/api/nota/runs'
const json = { 'Content-Type': 'application/json' }
async function session(id: string, service = 0) {
  const response = await fetch(urls[service] + '/api/session', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ id, password: 'demo-only-' + id }),
  })
  assert.equal(response.status, 200)
  return response.headers.get('set-cookie')!.split(';')[0]
}
async function send(
  cookie: string,
  route: string,
  body?: object,
  service = 0,
  key?: string,
  method?: string,
) {
  const res = await fetch(urls[service] + route, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { cookie, ...(body ? json : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(body),
  })
  const data = await res.json()
  if (res.status >= 500) throw Error('HTTP ' + res.status + ' ' + route)
  return { status: res.status, data }
}
try {
  const [a, a2, b] = await Promise.all([session('alice'), session('alice', 1), session('bob')])
  const post = (key: string, text: string, service = 0) =>
    send(service ? a2 : a, path, { text }, service, key)
  const state = async (cookie = a) => (await send(cookie, '/api/state')).data
  const drain = async () => {
    while (await step(pool, engine)) {
      /* drain the real queue */
    }
  }
  const key = randomUUID()
  const text = '北辰试单先做 30 套，改成 12 套。只记一下。'
  const ask = '按北辰试单最后定的数量，帮我建一条联系仓库备货的待办。'
  assert.equal((await send('', path, { text }, 0, key)).status, 401)
  assert.equal((await send(a, path, { text, owner: 'bob' }, 0, key)).status, 400)
  const repeat = await Promise.all(Array.from({ length: 32 }, (_, i) => post(key, text, i % 2)))
  const id = repeat[0].data.id
  assert.ok(id)
  assert.equal(new Set(repeat.map((r) => r.data.id)).size, 1)
  assert.equal(repeat.filter((r) => r.data.replay === false).length, 1)
  assert.equal((await post(key, text + '改')).status, 409)
  assert.equal((await send(b, path + '/' + id)).status, 404)
  assert.equal((await state()).used, 1)
  console.log('✓ 32 次同键重放 → 同一订单，占 1 次。换内容 409，跨账号读取 404')
  await drain()
  const drafted = await post(randomUUID(), ask)
  const card = path + '/' + drafted.data.id
  await drain()
  const draft = (await send(a, card)).data
  assert.equal(draft.result.sources[0].id, id)
  assert.match(draft.result.proposal.title, /12 套/)
  assert.equal((await state()).todos.length, 0)
  assert.equal((await send(b, card + '/confirm', {})).status, 404)
  assert.equal((await send(a, card + '/confirm', { title: '替换标题' })).status, 400)
  const confirmations = await Promise.all(
    Array.from({ length: 16 }, (_, i) => send(a, card + '/confirm', {}, i % 2)),
  )
  assert.equal(new Set(confirmations.map((t) => t.data.id)).size, 1)
  const todo = confirmations[0].data.id
  assert.ok(todo)
  assert.equal((await state()).used, 2)
  assert.equal((await state()).todos.length, 1)
  assert.equal(
    (await send(b, '/api/nota/todos/' + todo, { done: true }, 1, undefined, 'PATCH')).status,
    404,
  )
  assert.equal(
    (await send(a, '/api/nota/todos/' + todo, { done: true }, 1, undefined, 'PATCH')).data.done,
    true,
  )
  console.log('✓ 先查再拟，确认前零写入。16 次确认 → 1 条待办，不重复扣次')
  await Promise.all(Array.from({ length: 7 }, () => post(randomUUID(), '待领取任务')))
  assert.equal((await state()).used, 9)
  const race = await Promise.all(
    Array.from({ length: 64 }, (_, i) => post(randomUUID(), '抢最后一次 ' + i, i % 2)),
  )
  assert.equal(race.filter((r) => r.status === 202).length, 1)
  assert.equal(race.filter((r) => r.status === 429).length, 63)
  assert.equal((await state()).used, 10)
  assert.equal((await post(key, text)).status, 200)
  assert.equal((await state(b)).used, 0)
  const bobRun = await send(b, path, { text: ask }, 1, key)
  assert.equal(bobRun.status, 202)
  assert.equal((await state(b)).used, 1)
  console.log('✓ 2 个 HTTP 实例、2 个连接池，64 次抢最后 1 次 → 1 个 202，63 个 429。另一账号仍能提交')
  const old = (await claim(pool))!
  await pool.query("UPDATE nota_runs SET lease_until=now()-interval '1 minute' WHERE id=$1", [old.id])
  const next = (await claim(pools[1]))!
  assert.equal(next.id, old.id)
  assert.equal(await finish(pool, next, '模拟终败'), true)
  assert.equal((await state()).used, 9)
  const replacement = await post(randomUUID(), '补位')
  assert.equal(replacement.status, 202)
  assert.equal(await finish(pool, old, draft.result), false)
  assert.equal((await state()).used, 10)
  await drain()
  assert.equal((await send(b, path + '/' + bobRun.data.id)).data.result.sources.length, 0)
  const check = await pool.query(
    "SELECT count(*)::int AS n, count(DISTINCT slot)::int AS slots FROM nota_runs WHERE owner='alice' AND state<>'failed'",
  )
  assert.deepEqual(check.rows[0], { n: 10, slots: 10 })
  console.log('✓ 终败退 1 次并成功补位，过期 Worker 无法覆盖。SQL 实查有效记录 10，独立槽位 10')
  // Move a fixture to yesterday only inside the disposable test database.
  await pool.query("UPDATE nota_runs SET bill_day=bill_day-1 WHERE owner='alice'")
  assert.equal((await state()).used, 0)
  assert.equal((await post(key, text)).data.id, id)
  assert.equal((await state()).used, 0)
  const wav = readFileSync('fixtures/audio/remember.wav').toString('base64')
  const voice = await send(a, path, { wav, text: '蓝鲸项目最终 5 套。' }, 0, randomUUID())
  assert.equal(voice.status, 202)
  await drain()
  const lookup = async () => {
    const result = await post(randomUUID(), '蓝鲸项目最后几套？')
    await drain()
    return (await send(a, path + '/' + result.data.id)).data.result.sources.length
  }
  assert.equal(await lookup(), 0)
  await send(a, path + '/' + voice.data.id + '/verify', {})
  assert.equal(await lookup(), 1)
  console.log('✓ 模拟跨日，旧键重试不占新额度。录音核对前查不到，核对后可检索')
  const later = async () => {
    const r = await post(randomUUID(), '帮我建一条买电池的待办。')
    await drain()
    return path + '/' + r.data.id
  }
  const cancelled = await later()
  await send(a, cancelled + '/cancel', {})
  assert.equal((await send(a, cancelled + '/confirm', {})).status, 409)
  const stale = await later()
  await pool.query("UPDATE nota_runs SET expires=now()-interval '1 second' WHERE id=$1", [
    stale.split('/').pop(),
  ])
  assert.equal((await send(a, stale + '/confirm', {})).status, 409)
  assert.equal((await state()).todos.length, 1)
  console.log('✓ 已放弃或已过期的提议不能执行')
} finally {
  await close()
}
