import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { type TestContext } from 'node:test'
import { ApiError, NotaClient, pair, pairBoard, type Board } from '@nota/client'
import { migrate } from '@nota/database'
import { step } from '../apps/api/worker.ts'
import { Outbox } from '../apps/bridge/outbox.ts'
import { bridgeUrl } from '../apps/bridge/server.ts'
import { sandbox } from './support.ts'

const warehouse: Board = { board: 'atoms3', id: 'a'.repeat(32), version: '1.0.0' }
const truck: Board = { board: 'atoms3r', id: 'b'.repeat(32), version: '1.0.0' }
const wav = readFileSync('fixtures/audio/tomatoTicket.wav', 'base64')
type Device = {
  id: string
  label: string
  kind: string
  board?: string
  version?: string
  first_activated_at?: string
}

async function setup(t: TestContext) {
  const { urls, pools, engine, close } = await sandbox()
  t.after(close)
  const db = pools[0]
  const headers = { 'Content-Type': 'application/json' }
  async function account(id: string) {
    const login = await fetch(urls[0] + '/api/session', {
      method: 'POST',
      headers,
      body: JSON.stringify({ id, password: 'demo-only-' + id }),
    })
    assert.equal(login.status, 200)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    const web = (path: string, body?: object, method = body ? 'POST' : 'GET') =>
      fetch(urls[0] + '/api/' + path, {
        method,
        headers: body ? { ...headers, cookie } : { cookie },
        body: JSON.stringify(body),
      })
    const code = async (kind: string) => (await (await web('devices/code', { kind })).json()).code
    const devices = async (): Promise<Device[]> => (await (await web('devices')).json()).devices
    const board = async (info: Board) =>
      new NotaClient(await pairBoard(urls[0], await code('atom'), info))
    const phone = async () => new NotaClient(await pair(urls[1], await code('mobile'), 'iOS · Nota'))
    return { web, devices, board, phone, cookie, code }
  }
  const alice = await account('alice')
  const bob = await account('bob')
  const a = await alice.board(warehouse)
  const b = await alice.board(truck)
  const one = await alice.phone()
  const two = await alice.phone()
  async function record(client: NotaClient, text: string, key = randomUUID()) {
    const { id } = await client.submit({ text, wav }, key)
    assert.ok(await step(db, engine))
    await one.decide(id, 'verify')
    return id
  }
  return { db, urls, engine, alice, bob, a, b, one, two, record }
}

test('桥接补传 · 服务已收录但回执丢失，重启原设备后账号只占用一个额度', async (t) => {
  const { alice, urls, one } = await setup(t)
  const dir = mkdtempSync(join(tmpdir(), 'nota-replay-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = pathToFileURL(dir + '/')
  const connection = await pairBoard(urls[0], await alice.code('atom'), warehouse)
  const client = new NotaClient(connection)
  const { processing } = await client.device()
  const delivery = new Outbox(root, connection, warehouse.id, processing, {
    async submit(input, key) {
      await client.submit(input, key)
      throw new ApiError('连接中断')
    },
  })
  const clip = { text: '明天要去吉林卖西红柿，需要买机票。', wav, recordingId: randomUUID() }
  assert.equal(await delivery.submit(clip, randomUUID()), null)
  const before = await one.state()
  assert.equal(before.runs[0].recordingId, clip.recordingId)
  const restored = new Outbox(root, connection, warehouse.id, processing, client)
  assert.deepEqual(await restored.flush(), { sent: 1, pending: 0, expired: 0 })
  // The same capture may also be retried by the owner's phone with a fresh request key.
  const phone = await one.submit(clip, randomUUID())
  assert.equal(phone.replay, true)
  assert.equal(phone.id, before.runs[0].id)
  const after = await one.state()
  assert.equal(after.used, 1)
  assert.equal(after.runs[0].source?.kind, 'atom')
  assert.deepEqual(
    after.runs.map((run) => run.id),
    [before.runs[0].id],
  )
})

test('远程桥接 · 拒绝非 HTTPS 入口及路径，保留代理实际返回的 HTTP 状态', async (t) => {
  for (const url of [
    'http://example.com',
    'https://example.com/api',
    'https://user@example.com',
    'https://example.com/',
  ]) {
    assert.throws(() => bridgeUrl(url))
  }
  const url = bridgeUrl('https://atom.example.com')
  const client = new NotaClient({ url, token: 'a'.repeat(64), owner: 'alice' })
  t.mock.method(globalThis, 'fetch', async () => new Response('Forbidden', { status: 403 }))
  await assert.rejects(client.device(), { status: 403 })
})

test('一账号多设备 · 来源由服务端认定，设备改名和账号解绑不丢历史', async (t) => {
  const { db, urls, alice, bob, a, b, one, two, record } = await setup(t)
  const devices = await alice.devices()
  assert.equal(devices.length, 4)
  const stale = await fetch(urls[0] + '/api/session', {
    method: 'DELETE',
    headers: { cookie: bob.cookie, 'X-Nota-Account': 'alice' },
  })
  assert.equal(stale.status, 409)
  assert.equal(stale.headers.get('set-cookie'), null)
  assert.equal((await bob.web('state')).status, 200)
  const depot = devices.find((d) => d.board === 'atoms3')!
  const vehicle = devices.find((d) => d.board === 'atoms3r')!
  const rename = (id: string, label: string) => alice.web('devices/' + id, { label }, 'PATCH')
  assert.equal((await rename(depot.id, '仓库')).status, 200)
  assert.equal((await rename(vehicle.id, '仓库')).status, 200)
  const names = (await one.state()).sources.filter((s) => s.kind === 'atom').map((s) => s.label)
  assert.equal(new Set(names).size, 2)
  assert.ok(names.every((name) => name.startsWith('仓库 · ')))
  assert.equal((await rename(vehicle.id, '货车')).status, 200)
  assert.equal((await rename(depot.id, '   ')).status, 400)
  assert.equal((await bob.web('devices/' + depot.id, { label: '接管' }, 'PATCH')).status, 404)
  assert.equal((await bob.web('devices/' + depot.id + '/firmware')).status, 404)
  assert.equal((await alice.web('devices/' + depot.id + '/firmware')).status, 200)
  await assert.rejects(one.reportBoard(warehouse), { status: 403 })
  await assert.rejects(a.reportBoard(truck), { status: 409 })
  await a.reportBoard({ ...warehouse, version: '1.1.0' })
  assert.equal((await alice.devices()).find((d) => d.id === depot.id)?.version, '1.1.0')
  assert.equal((await alice.devices()).find((d) => d.id === vehicle.id)?.version, '1.0.0')

  const input = '明天去吉林卖西红柿，需要买机票。'
  const key = randomUUID()
  const id = await record(a, input, key)
  assert.equal((await b.submit({ text: input, wav }, key)).replay, true)
  await record(b, '吉林客户已接货，只记一下。')
  await two.decide(id, 'confirm')
  const state = await one.state()
  assert.equal(state.used, 2)
  assert.equal(state.todos[0].source?.label, '仓库')
  assert.equal(new Set(state.sources.filter((s) => s.kind === 'mobile').map((s) => s.label)).size, 2)
  assert.deepEqual(
    (await two.history('吉林', undefined, depot.id)).items.map((r) => r.id),
    [id],
  )
  await one.toggle(state.todos[0].id, true)
  assert.equal((await two.state()).todos[0].done, true)
  assert.equal((await (await alice.web('state')).json()).used, 2)
  assert.equal(
    (await (await bob.web('history/search', { query: '', deviceId: depot.id })).json()).items.length,
    0,
  )
  const fake = await fetch(urls[0] + '/api/nota/runs', {
    method: 'POST',
    headers: {
      cookie: alice.cookie,
      'Content-Type': 'application/json',
      'Idempotency-Key': randomUUID(),
    },
    body: JSON.stringify({ text: '伪造来源', deviceId: depot.id }),
  })
  assert.equal(fake.status, 400)
  await rename(depot.id, '东仓')
  assert.equal((await two.state()).todos[0].source?.label, '东仓')
  assert.equal((await alice.web('devices/' + depot.id, undefined, 'DELETE')).status, 200)
  await assert.rejects(a.device(), { status: 401 })
  assert.equal((await b.device()).kind, 'atom')
  assert.equal((await alice.devices()).length, 3)
  const successor = await bob.board(warehouse)
  assert.equal((await successor.device()).owner, 'bob')
  const [transferred] = await bob.devices()
  assert.notEqual(transferred.id, depot.id)
  assert.equal(transferred.first_activated_at, depot.first_activated_at)
  assert.ok(!transferred.label.includes('东仓'))
  await migrate(db)
  assert.equal((await two.history('', undefined, depot.id)).items[0].source?.label, '东仓')
  assert.equal((await (await bob.web('state')).json()).runs.length, 0)
})

test('一账号多设备 · 手机并发认领只有一台成功，接管、撤销和完成后同步归属', async (t) => {
  const { alice, bob, a, one, two, record } = await setup(t)
  const id = await record(a, '提醒我明天晚上10点和合伙人开会。')
  await Promise.all([one.decide(id, 'confirm'), two.decide(id, 'confirm')])
  const { todos } = await one.state()
  assert.equal(todos.length, 1)
  const todo = todos[0].id
  assert.equal(todos[0].notification, 'off')
  const claim = (phone: NotaClient) => phone.claimReminder(todo)
  const results = await Promise.allSettled([claim(one), claim(two)])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(results.find((r) => r.status === 'rejected')?.reason.status, 409)
  const [winner, other] = results[0].status === 'fulfilled' ? [one, two] : [two, one]
  const ownership = async (phone: NotaClient) => (await phone.state()).todos[0].notification
  assert.equal(await ownership(winner), 'here')
  assert.equal(await ownership(other), 'other')
  await claim(winner)
  await assert.rejects((await bob.phone()).claimReminder(todo, true), { status: 404 })
  await assert.rejects(a.claimReminder(todo, true), { status: 403 })
  assert.equal((await alice.web('nota/todos/' + todo + '/reminder', { takeover: true })).status, 403)
  await other.claimReminder(todo, true)
  assert.equal(await ownership(winner), 'other')
  await other.disconnect()
  assert.equal(await ownership(winner), 'off')
  await claim(winner)
  await winner.toggle(todo, true)
  assert.equal(await ownership(winner), 'off')
  await assert.rejects(claim(winner), { status: 409 })
  assert.equal((await winner.state()).used, 1)
})

test('来源过滤 · 网页、旧记录、分页与配对凭据过期互相独立', async (t) => {
  const { db, alice, bob, one, a, record } = await setup(t)
  const run = await record(a, '今天收购西红柿')
  const source = (await one.state()).runs[0].source!
  await db.query(`INSERT INTO nota_runs(owner,request_key,fingerprint,bill_day,slot,input,verified,state,source_kind)
    SELECT 'alice',gen_random_uuid(),'legacy',current_date,1,'记录'||n,true,'failed',CASE WHEN n>1 THEN 'web' END
    FROM generate_series(1,22) n`)
  const page = await one.history('', undefined, 'web')
  assert.equal(page.items.length, 20)
  assert.ok(page.more)
  const end = await one.history('', page.items.at(-1)!.id, 'web')
  assert.equal(end.items.length, 1)
  assert.equal(end.items[0].source?.kind, 'web')
  assert.equal((await one.history('', undefined, 'unknown')).items.length, 1)
  await db.query('UPDATE nota_devices SET expires=now() WHERE id=$1', [source.id])
  await assert.rejects(a.device(), { status: 401 })
  await assert.rejects(bob.board(warehouse), { status: 409 })
  await alice.board({ ...warehouse, version: '1.2.0' })
  assert.equal((await one.history('', undefined, source.id!)).items[0].id, run)
  assert.equal((await alice.devices()).length, 4)
})

test('仓库收货、货车卖出 · 另一部手机跨设备查账，引用已核对的两条录音', async (t) => {
  const { db, engine, one, two, a, b, record, bob, alice } = await setup(t)
  const purchase = await record(a, '今天从老王那里收了 500 斤西红柿，每斤 2.3 元。')
  const sale = await record(b, '刚刚卖给东街超市 200 斤西红柿，每斤 3.5 元。')
  const question = { text: '今天西红柿还剩多少？赚了多少钱？' }
  await two.submit(question, randomUUID())
  assert.ok(await step(db, engine))
  const { runs, used } = await one.state()
  assert.equal(used, 3)
  assert.equal(runs[0].source?.kind, 'mobile')
  assert.notEqual(runs[1].source?.id, runs[2].source?.id)
  const result = runs[0].result!
  assert.deepEqual(
    result.sources.map((source) => source.id),
    [sale, purchase],
  )
  assert.match(result.summary, /还剩 300 斤.*收入 700 元.*成本 460 元.*毛利 240 元/)
  assert.deepEqual(runs[0].citation_labels, {
    [sale]: runs[1].source?.label,
    [purchase]: runs[2].source?.label,
  })
  await alice.web('devices/' + runs[1].source?.id, { label: '一号车' }, 'PATCH')
  assert.equal((await two.history('毛利')).items[0].citation_labels?.[sale], '一号车')
  const other = await bob.phone()
  await other.submit(question, randomUUID())
  assert.ok(await step(db, engine))
  const separate = (await other.state()).runs[0].result!
  assert.deepEqual(separate.sources, [])
  assert.doesNotMatch(separate.summary, /240/)
})

test('手机实际订阅 · 网页跨实例改名后刷新，被解绑后停止订阅', { timeout: 15000 }, async (t) => {
  const { one, alice } = await setup(t)
  const events = new EventEmitter()
  const wait = (event: string) => once(events, event, { signal: AbortSignal.timeout(5000) })
  const ready = wait('sync')
  const stop = one.watch(
    () => events.emit('sync'),
    (error) => events.emit('revoked', error.status),
  )
  try {
    await ready
    const devices = await alice.devices()
    const board = devices.find((device) => device.kind === 'atom')!
    const changed = wait('sync')
    assert.equal((await alice.web('devices/' + board.id, { label: '东仓' }, 'PATCH')).status, 200)
    await changed
    assert.equal((await one.state()).sources.find((source) => source.id === board.id)?.label, '东仓')
    const revoked = wait('revoked')
    await one.disconnect()
    assert.deepEqual(await revoked, [401])
  } finally {
    stop()
  }
})
