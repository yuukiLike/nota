import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import test from 'node:test'
import { NotaClient, pair, pairBoard } from '@nota/client'
import { migrate } from '@nota/database'
import { claim, finish } from '../apps/api/worker.ts'
import { sandbox } from './support.ts'

type Headers = Record<string, string>
async function login(url: string, id: string) {
  const response = await fetch(url + '/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, password: 'demo-only-' + id }),
  })
  assert.equal(response.status, 200)
  return { cookie: response.headers.get('set-cookie')!.split(';')[0] }
}

async function code(url: string, headers: Headers, kind: string) {
  const response = await fetch(url + '/api/devices/code', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ kind }),
  })
  assert.equal(response.status, 200)
  return (await response.json()).code
}

async function cursor(url: string, headers: Headers, since?: string) {
  const response = await fetch(url + '/api/nota/changes' + (since ? '?since=' + since : ''), {
    headers,
    signal: AbortSignal.timeout(4_000),
  })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(Object.keys(body), ['cursor'])
  assert.match(body.cursor, /^[a-f0-9-]+$/)
  return body.cursor as string
}

async function events(url: string, headers: Headers) {
  const response = await fetch(url + '/api/nota/events', { headers, signal: AbortSignal.timeout(8_000) })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type')!, /^text\/event-stream/)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  async function read() {
    while (!buffer.includes('\n\n')) {
      const { value, done } = await reader.read()
      if (done) {
        assert.equal(buffer, '')
        return null
      }
      buffer += value
    }
    const end = buffer.indexOf('\n\n')
    const frame = buffer.slice(0, end)
    buffer = buffer.slice(end + 2)
    return frame
  }
  assert.equal(await read(), 'data: ready')
  return read
}

test('多端同步 · 两个 API 只向同账号通知已提交的变更', async (t) => {
  const {
    urls: [a, b],
    pools: [db],
    close,
  } = await sandbox()
  t.after(close)
  await migrate(db)
  const alice = await login(a, 'alice')
  const bob = await login(b, 'bob')
  const mobile = await pair(b, await code(a, alice, 'mobile'), '手机')
  const phone = new NotaClient(mobile)
  const board = { board: 'atoms3', id: '1'.repeat(32), version: '1.0.0' } as const
  const hardware = await pairBoard(a, await code(a, alice, 'atom'), board)
  const atom = new NotaClient(hardware)
  for (const path of ['events', 'changes']) {
    const address = a + '/api/nota/' + path
    assert.equal((await fetch(address)).status, 401)
    const headers = { authorization: 'Bearer ' + hardware.token }
    assert.equal((await fetch(address, { headers })).status, 403)
    const wrong = { ...alice, 'x-nota-account': 'bob' }
    assert.equal((await fetch(address, { headers: wrong })).status, 409)
  }

  const [desk, other, initial] = await Promise.all([events(a, alice), events(a, bob), cursor(a, bob)])
  const auth = { authorization: 'Bearer ' + mobile.token }
  const first = await cursor(b, auth)
  const baseline = await cursor(a, alice)
  await db.query("BEGIN; UPDATE nota_devices SET label='未提交'; ROLLBACK")
  await atom.reportBoard(board)
  await db.query("UPDATE nota_sessions SET expires=expires+interval '1 minute' WHERE owner='bob'")
  assert.equal(await other(), 'data: sync')
  assert.notEqual(await cursor(a, bob), initial)
  assert.equal(await cursor(a, alice), baseline)
  assert.equal(await cursor(b, auth), first)

  const poll = cursor(b, auth, first)
  const { id } = await phone.submit({ text: '录音与待办的正文不能出现在通知中' }, randomUUID())
  assert.equal(await desk(), 'data: sync')
  const submitted = await poll
  assert.notEqual(submitted, first)
  const job = await claim(db)
  assert.ok(job)
  assert.equal(job.id, id)
  assert.equal(await desk(), 'data: sync')
  assert.ok(
    await finish(db, job, {
      summary: '整理',
      events: [],
      sources: [],
      proposal: { title: '待办', sourceIds: [] },
      calls: 1,
      tokens: null,
    }),
  )
  assert.equal(await desk(), 'data: sync')
  assert.notEqual(await cursor(b, auth, submitted), submitted)
  await phone.decide(id, 'confirm')
  assert.equal(await desk(), 'data: sync')
  const [todo] = (await phone.state()).todos
  await phone.toggle(todo.id, true)
  assert.equal(await desk(), 'data: sync')
  await atom.reportBoard({ ...board, version: '1.1.0' })
  assert.equal(await desk(), 'data: sync')

  const notices = new EventEmitter()
  const next = () => once(notices, 'notice', { signal: AbortSignal.timeout(4_000) })
  const ready = next()
  const stop = phone.watch(
    () => notices.emit('notice', 'refresh'),
    (e) => notices.emit('notice', e.status),
  )
  t.after(stop)
  assert.deepEqual(await ready, ['refresh'])
  const change = next()
  await db.query("UPDATE nota_devices SET label='新名称' WHERE kind='mobile'")
  assert.deepEqual(await change, ['refresh'])
  assert.equal(await desk(), 'data: sync')
  const revoked = next()
  await phone.disconnect()
  assert.deepEqual(await revoked, [401])
  assert.equal(await desk(), 'data: sync')
  assert.equal((await fetch(a + '/api/nota/events', { headers: auth })).status, 401)
  for (const [headers, read] of [
    [bob, other],
    [alice, desk],
  ] as const) {
    const response = await fetch(b + '/api/session', { method: 'DELETE', headers })
    assert.equal(response.status, 200)
    assert.equal(await read(), null)
    assert.equal((await fetch(a + '/api/nota/changes', { headers })).status, 401)
  }
})

test('同步断线 · 单个监听连接，重连时旧游标立即失效，关停时释放订阅', async () => {
  const {
    urls: [url],
    pools: [db],
    close,
  } = await sandbox()
  let reopened
  try {
    const user = await login(url, 'alice')
    const [first, second, since] = await Promise.all([
      events(url, user),
      events(url, user),
      cursor(url, user),
    ])
    // Only the listener in this disposable embedded database is interrupted.
    const stopped = await db.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query='LISTEN nota_sync' AND state='idle'",
    )
    assert.equal(stopped.rowCount, 1)
    assert.equal(await first(), null)
    assert.equal(await second(), null)
    assert.notEqual(await cursor(url, user, since), since)
    reopened = await events(url, user)
  } finally {
    await close()
  }
  assert.equal(await reopened(), null)
})
