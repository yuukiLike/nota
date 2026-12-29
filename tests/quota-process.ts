import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { pair } from '@nota/client'
import { embedded, poolFor, transaction } from '@nota/database'
import { port } from './support.ts'

const account = { id: 'alice', password: 'demo-only-alice' }
const runs = 'nota/runs'
const recording = {
  recordingId: randomUUID(),
  text: '帮我建一条买电池的待办。',
  wav: readFileSync('fixtures/audio/direct.wav', 'base64'),
}
const key = randomUUID()
const dir = mkdtempSync(join(tmpdir(), 'nota-process-'))
const db = await embedded(dir, await port())
const pool = poolFor(db.connectionString)

function start() {
  // Run the normal API and worker entrypoint, without loading the developer's .env.
  const child = spawn(process.execPath, ['--import', 'tsx', 'apps/api/start.ts'], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      PATH: process.env.PATH,
      NOTA_USERS: JSON.stringify({ [account.id]: account.password }),
      NOTA_DATABASE_URL: db.connectionString,
      NOTA_PORT: '0',
      NOTA_SKIP_LAB: '1',
      NOTA_LAB_DATA: dir,
    },
  })
  const exit = once(child, 'exit')
  const lines = createInterface({ input: child.stdout })
  const ready = once(lines, 'line', { signal: AbortSignal.timeout(15_000) }).then(([line]) => {
    const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    assert.ok(url, 'API 没有报告回环地址')
    return url
  })
  return {
    pid: child.pid,
    url: Promise.race([
      ready,
      exit.then(() => {
        throw Error('API 启动期间退出')
      }),
    ]),
    async stop() {
      child.kill('SIGTERM')
      const force = setTimeout(() => child.kill('SIGKILL'), 5000)
      try {
        const [code] = await exit
        return code
      } finally {
        clearTimeout(force)
      }
    },
  }
}

async function withProcesses<T>(work: (first: string, second: string) => Promise<T>) {
  const first = start()
  const second = start()
  try {
    assert.notEqual(first.pid, second.pid)
    const [a, b] = await Promise.all([first.url, second.url])
    assert.notEqual(a, b)
    return await work(a, b)
  } finally {
    const codes = await Promise.all([first.stop(), second.stop()])
    assert.deepEqual(codes, [0, 0], 'API 未正常结束')
  }
}

type Headers = Record<string, string>
function client(url: string, headers: Headers) {
  return async (path: string, body?: object, key?: string) => {
    const response = await fetch(url + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...headers,
        ...(body && { 'Content-Type': 'application/json' }),
        ...(key && { 'Idempotency-Key': key }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    })
    assert.ok(response.ok || response.status === 429, path + ' HTTP ' + response.status)
    return { status: response.status, data: await response.json() }
  }
}

async function until(sql: string, count: number) {
  const deadline = Date.now() + 10_000
  while ((await pool.query(sql)).rowCount !== count) {
    if (Date.now() >= deadline) throw Error('等待超时：' + sql)
    await sleep(25)
  }
}
const orders = async () =>
  (
    await pool.query(
      'SELECT id,serial,request_key,bill_day,slot,generation,state FROM nota_runs ORDER BY serial',
    )
  ).rows

try {
  const saved = await withProcesses(async (a, b) => {
    const login = await fetch(a + '/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(account),
      signal: AbortSignal.timeout(10_000),
    })
    assert.equal(login.status, 200)
    assert.equal((await login.json()).owner, account.id)
    const session = { cookie: login.headers.get('set-cookie')!.split(';')[0] }
    const web = client(a, session)
    const pin = await web('devices/code', { kind: 'mobile' })
    const phone = await pair(b, pin.data.code, '测试手机')
    const bearer = { authorization: 'Bearer ' + phone.token }
    const mobile = client(b, bearer)

    const original = await web(runs, recording, key)
    assert.equal(original.status, 202)
    const id = original.data.id
    for (let i = 0; i < 8; i++) {
      const order = await mobile(runs, { text: '入库记录 ' + i }, randomUUID())
      assert.equal(order.status, 202)
    }
    await until("SELECT id FROM nota_runs WHERE state='ready'", 9)
    await mobile(runs + '/' + id + '/verify', {})
    const todo = (await mobile(runs + '/' + id + '/confirm', {})).data
    assert.ok(todo.id)
    assert.equal((await web('state')).data.used, 9)
    assert.equal((await mobile('state')).data.used, 9)

    const attempts = [web, mobile].map((post, i) => ({
      post,
      body: { text: '最后一次 ' + i },
      key: randomUUID(),
    }))
    // Hold the account row until both independent transactions have arrived.
    // Returning the promises in an object releases the lock before awaiting them.
    const { waiting } = await transaction(pool, async (gate) => {
      await gate.query('SELECT id FROM nota_accounts WHERE id=$1 FOR UPDATE', [account.id])
      const waiting = Promise.allSettled(attempts.map(({ post, body, key }) => post(runs, body, key)))
      await until(
        "SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%nota_accounts%'",
        2,
      )
      return { waiting }
    })
    const replies = (await waiting).map((result) => {
      if (result.status === 'rejected') throw result.reason
      return result.value
    })
    assert.deepEqual(replies.map((r) => r.status).sort(), [202, 429])
    const winner = replies.findIndex((r) => r.status === 202)
    const accepted = replies[winner].data
    assert.equal(accepted.replay, false)
    await until("SELECT id FROM nota_runs WHERE state='ready'", 10)
    const state = (await web('state')).data
    assert.equal(state.used, 10)
    assert.equal(state.runs.length, 10)
    assert.equal(state.runs.at(-1).id, id)
    assert.equal(state.runs.at(-1).recordingId, recording.recordingId)
    assert.equal(state.runs[0].id, accepted.id)
    assert.equal(state.runs[0].source.kind, winner === 0 ? 'web' : 'mobile')
    assert.equal(state.todos.length, 1)
    assert.equal(state.todos[0].id, todo.id)
    assert.equal(state.todos[0].run, id)
    assert.deepEqual((await mobile('state')).data, state)
    const ledger = await orders()
    assert.equal(ledger.length, 10)
    assert.equal(new Set(ledger.map((row) => row.slot)).size, 10)
    console.log(
      '✓ 两个独立 Node 进程，网页和手机同时等锁争抢第 10 次 → 1 个 202、1 个 429，10 个独立槽位',
    )
    const last = { body: attempts[winner].body, key: attempts[winner].key, id: accepted.id }
    return { session, bearer, id, state, ledger, last }
  })

  await withProcesses(async (a, b) => {
    const mobile = client(a, saved.bearer)
    const web = client(b, saved.session)
    const replay = await mobile(runs, recording, key)
    assert.equal(replay.status, 200)
    assert.deepEqual(replay.data, { id: saved.id, state: 'ready', replay: true })
    const retry = await web(runs, recording, randomUUID())
    assert.deepEqual(retry, replay)
    const last = await web(runs, saved.last.body, saved.last.key)
    assert.equal(last.status, 200)
    assert.deepEqual(last.data, { id: saved.last.id, state: 'ready', replay: true })
    const confirmed = await web(runs + '/' + saved.id + '/confirm', {})
    assert.equal(confirmed.data.id, saved.state.todos[0].id)
    assert.equal((await mobile(runs, { text: '重启后新增' }, randomUUID())).status, 429)
    assert.deepEqual((await web('state')).data, saved.state)
    assert.deepEqual((await mobile('state')).data, saved.state)
    assert.deepEqual(await orders(), saved.ledger)
    console.log(
      '✓ 两进程全部重启，原录音换请求编号、重放第 10 单并再次确认 → 任务和待办未变，用量仍为 10',
    )
  })
} finally {
  await pool.end()
  await db.stop()
  rmSync(dir, { recursive: true, force: true })
}
