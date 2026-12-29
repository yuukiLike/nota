import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NotaClient, pair, pairBoard, type Todo } from '@nota/client'
import { migrate } from '@nota/database'
import { createAPI } from '../apps/api/http.ts'
import { HttpError, writeApple } from '../apps/api/ledger.ts'
import { step } from '../apps/api/worker.ts'
import { sandbox } from './support.ts'

const calendar = '添加到日历，明天下午三点到四点和老王开会，提前十五分钟提醒我。'
const reminder = '提醒我明天晚上10点和合伙人开会。'
const ordinary = '帮我建一条买电池的待办。'

test('SDK 不接受异常的 Apple 写入授权或回执', async (t) => {
  const client = new NotaClient({ url: 'http://127.0.0.1', owner: 'alice', token: 'test-only' })
  const id = randomUUID()
  const attempt = randomUUID()
  let result: object = { status: 'reserved' }
  t.mock.method(globalThis, 'fetch', async () => Response.json(result))
  await assert.rejects(client.reserveApple(id), { status: 0 })
  result = { status: 'unknown', attempt }
  await assert.rejects(client.reserveApple(id), { status: 0 })
  result = { ok: false }
  await assert.rejects(client.completeApple(id, attempt), { status: 0 })
  await assert.rejects(client.releaseApple(id, attempt), { status: 0 })
})

test('Apple 写入由已确认的待办协调，不保存原生条目标识', async (t) => {
  const { urls, pools, engine, close } = await sandbox()
  t.after(close)
  const db = pools[0]
  async function account(id: string) {
    const headers = { 'Content-Type': 'application/json' }
    const session = await fetch(urls[0] + '/api/session', {
      method: 'POST',
      headers,
      body: JSON.stringify({ id, password: 'demo-only-' + id }),
    })
    assert.equal(session.status, 200)
    const cookie = session.headers.get('set-cookie')!.split(';')[0]
    const web = (path: string, body?: object, method = body ? 'POST' : 'GET') =>
      fetch(urls[0] + '/api/' + path, {
        method,
        headers: body ? { ...headers, cookie } : { cookie },
        body: JSON.stringify(body),
      })
    const code = async (kind: string) => (await (await web('devices/code', { kind })).json()).code
    return { web, code, cookie }
  }
  const { web, code, cookie } = await account('alice')
  const bob = await account('bob')
  const first = await pair(urls[0], await code('mobile'), '一号机')
  const one = new NotaClient(first)
  const two = new NotaClient(await pair(urls[1], await code('mobile'), '二号机'))
  const other = new NotaClient(await pair(urls[1], await bob.code('mobile'), '其他账号'))
  const atom = new NotaClient(
    await pairBoard(urls[0], await code('atom'), {
      board: 'atoms3',
      id: 'd'.repeat(32),
      version: '1.0.0',
    }),
  )
  async function submit(text: string, wav?: string) {
    const { id } = await one.submit({ text, wav }, randomUUID())
    assert.ok(await step(db, engine))
    return id
  }
  async function todo(run: string, client = one) {
    const item = (await client.state()).todos.find((row) => row.run === run)
    assert.ok(item)
    return item
  }
  async function reserve(client: NotaClient, id: string) {
    const result = await client.reserveApple(id)
    assert.equal(result.status, 'reserved')
    return result.attempt
  }

  await t.test('核对录音并确认日程后，两台手机并发仅一台可创建，回执可补交', async () => {
    const run = await submit(calendar, readFileSync('fixtures/audio/direct.wav', 'base64'))
    const draft = (await one.state()).runs[0].result?.proposal
    assert.equal(draft?.calendar?.alarmMinutesBefore, 15)
    assert.equal(draft.remindAt, undefined)
    assert.deepEqual((await one.state()).todos, [])
    await assert.rejects(one.reserveApple(run), { status: 404 })
    await assert.rejects(one.decide(run, 'confirm'), { status: 409 })
    await one.decide(run, 'verify')
    await Promise.all([one.decide(run, 'confirm'), two.decide(run, 'confirm')])
    const item = await todo(run)
    assert.deepEqual(item.calendar, draft.calendar)
    assert.equal(item.remind_at, null)
    assert.equal(item.apple, 'off')
    const path = 'nota/todos/' + item.id + '/apple'
    assert.equal((await web(path, { action: 'reserve' })).status, 403)
    await assert.rejects(atom.reserveApple(item.id), { status: 403 })
    await assert.rejects(other.reserveApple(item.id), { status: 404 })
    const extra = await fetch(urls[0] + '/api/' + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + first.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reserve', appleId: 'private', account: 'private' }),
    })
    assert.equal(extra.status, 400)

    const results = await Promise.allSettled([reserve(one, item.id), reserve(two, item.id)])
    const success = results.find((r) => r.status === 'fulfilled')
    assert.ok(success)
    assert.equal(results.find((r) => r.status === 'rejected')?.reason.status, 409)
    const attempt = success.value
    const [writer, peer] = results[0] === success ? [one, two] : [two, one]
    assert.equal((await todo(run, writer)).apple, 'here')
    assert.equal((await todo(run, peer)).apple, 'other')
    await assert.rejects(peer.completeApple(item.id, attempt), { status: 409 })
    await assert.rejects(peer.releaseApple(item.id, attempt), { status: 409 })
    await assert.rejects(other.completeApple(item.id, attempt), { status: 404 })
    await peer.toggle(item.id, true)
    assert.deepEqual(await writer.reserveApple(item.id), { status: 'recover', attempt })
    await writer.completeApple(item.id, attempt)
    await writer.completeApple(item.id, attempt)
    await assert.rejects(writer.releaseApple(item.id, attempt), { status: 409 })
    await peer.toggle(item.id, false)
    assert.deepEqual(await peer.reserveApple(item.id), { status: 'saved' })
    assert.equal((await todo(run, peer)).apple, 'saved')
    const webState = await (await web('state')).json()
    assert.equal(webState.todos[0].apple, 'saved')
    assert.equal(webState.used, 1)
    assert.ok(!JSON.stringify(webState).includes(attempt))
  })

  await t.test('提前提醒已到期时不能确认或开启新写入，已写入的日程仍能补回执', async () => {
    const expired = await one.submit({ text: calendar }, randomUUID())
    await db.query("UPDATE nota_runs SET created=created-interval '3 days' WHERE id=$1", [expired.id])
    assert.ok(await step(db, engine))
    assert.equal((await one.state()).runs[0].proposal, 'expired')
    await assert.rejects(one.decide(expired.id, 'confirm'), { status: 409 })
    const run = await submit(calendar)
    const original = (await one.state()).runs[0].result!.proposal!.calendar!
    const late = { ...original, startAt: new Date(Date.now() + 5 * 60_000).toISOString() }
    const changeTime = (event: typeof original) =>
      db.query(
        "UPDATE nota_runs SET result=jsonb_set(result,'{proposal,calendar}',$2::jsonb) WHERE id=$1",
        [run, JSON.stringify(event)],
      )
    await changeTime(late)
    await assert.rejects(one.decide(run, 'confirm'), { status: 409 })
    await changeTime(original)
    await one.decide(run, 'confirm')
    const { id } = await todo(run)
    await changeTime(late)
    await assert.rejects(one.reserveApple(id), { status: 409 })
    await changeTime(original)
    const attempt = await reserve(one, id)
    await changeTime(late)
    assert.deepEqual(await one.reserveApple(id), { status: 'recover', attempt })
    await one.completeApple(id, attempt)
    assert.equal((await todo(run)).apple, 'saved')
  })

  await t.test('提醒原归属保持到成功，明确失败可释放，旧回执不能覆盖新写入', async () => {
    const run = await submit(reminder)
    await one.decide(run, 'confirm')
    const { id } = await todo(run)
    await one.claimReminder(id)
    await assert.rejects(two.reserveApple(id), { status: 409 })
    const first = await reserve(one, id)
    assert.equal((await todo(run)).notification, 'here')
    await assert.rejects(two.claimReminder(id, true), { status: 409 })
    await one.releaseApple(id, first)
    assert.equal((await todo(run)).apple, 'off')
    assert.equal((await todo(run)).notification, 'here')
    const retry = await reserve(one, id)
    assert.notEqual(retry, first)
    await assert.rejects(one.completeApple(id, first), { status: 409 })
    await assert.rejects(one.releaseApple(id, first), { status: 409 })
    await one.releaseApple(id, retry)
    await two.claimReminder(id, true)
    const next = await reserve(two, id)
    await two.completeApple(id, next)
    for (const phone of [one, two]) {
      assert.equal((await todo(run, phone)).notification, 'off')
      assert.equal((await todo(run, phone)).apple, 'saved')
      await assert.rejects(phone.claimReminder(id, true), { status: 409 })
    }
  })

  await t.test('Mac 仅接受本机同源账号操作，与手机隔离身份并共用同一笔写入', async (t) => {
    const run = await submit(calendar)
    await one.decide(run, 'confirm')
    const item = await todo(run)
    const users = { alice: 'demo-only-alice', bob: 'demo-only-bob' }
    // Force equal UUIDs to test that a bearer token cannot stand in for a Mac.
    const writer = { kind: 'mac' as const, owner: 'alice', id: item.source!.id! }
    let pending: string | undefined
    let creates = 0
    const mac = {
      ...writer,
      async save(value: Todo) {
        assert.deepEqual(value, { ...item, apple: value.apple })
        const result = await writeApple(pools[1], writer, value.id, { action: 'reserve' })
        if (result.status === 'saved') return
        if (result.status === 'reserved') {
          pending = result.attempt
          creates++
          throw new HttpError(503, '回执尚未同步')
        }
        assert.equal(result.attempt, pending)
        await writeApple(pools[1], writer, value.id, { action: 'complete', attempt: result.attempt })
      },
    }
    const app = createAPI(db, engine, users, false, { mac })
    const proxy = createAPI(db, engine, users, false, { mobileOrigin: 'https://mobile.invalid', mac })
    t.after(async () => {
      await Promise.all([app.close(), proxy.close()])
    })
    const path = '/api/mac/todos/' + item.id
    const browser = { host: 'localhost:3000', origin: 'http://localhost:3000', cookie }
    const bearer = { authorization: 'Bearer ' + first.token }
    const state = async (headers: Record<string, string>) =>
      (await app.inject({ method: 'GET', url: '/api/state', headers })).json()
    const post = (
      headers: Record<string, string>,
      payload: object = {},
      url = path,
      remoteAddress = '127.0.0.1',
    ) => app.inject({ method: 'POST', url, headers, payload, remoteAddress })
    assert.equal((await state({ host: browser.host, cookie })).mac, true)
    assert.equal((await state({ ...browser, cookie: bob.cookie })).mac, undefined)
    assert.equal((await state({ host: browser.host, ...bearer })).mac, undefined)
    assert.equal((await post({ ...browser, cookie: bob.cookie })).statusCode, 403)
    assert.equal((await post({ ...browser, ...bearer })).statusCode, 403)
    assert.equal((await post({ ...browser, cookie: '' })).statusCode, 401)
    assert.equal((await post({ host: browser.host, cookie })).statusCode, 403)
    assert.equal((await post({ ...browser, origin: 'http://localhost:3001' })).statusCode, 403)
    assert.equal((await post({ ...browser, 'x-forwarded-for': '192.0.2.1' })).statusCode, 403)
    assert.equal((await post(browser, {}, path, '192.0.2.1')).statusCode, 403)
    assert.equal((await post(browser, { title: '篡改日程' })).statusCode, 400)
    assert.equal((await post(browser, {}, '/api/mac/todos/' + run)).statusCode, 404)
    const denied = await proxy.inject({
      method: 'POST',
      url: path,
      headers: { host: 'mobile.invalid', ...bearer },
      payload: {},
    })
    assert.equal(denied.statusCode, 403)
    assert.equal(creates, 0)

    const failed = await post(browser)
    assert.equal(failed.statusCode, 503)
    assert.equal(failed.json().error, '回执尚未同步')
    assert.ok(pending)
    assert.equal((await state(browser)).todos[0].apple, 'here')
    assert.equal((await state({ host: browser.host, ...bearer })).todos[0].apple, 'other')
    assert.equal((await (await web('state')).json()).todos[0].apple, 'other')
    await assert.rejects(one.reserveApple(item.id), { status: 409 })
    await assert.rejects(one.completeApple(item.id, pending), { status: 409 })
    await assert.rejects(one.releaseApple(item.id, pending), { status: 409 })
    await assert.rejects(
      writeApple(db, { ...writer, id: randomUUID() }, item.id, { action: 'reserve' }),
      { status: 409 },
    )
    assert.deepEqual(
      (await post({ host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', cookie })).json(),
      { ok: true },
    )
    assert.equal((await todo(run, two)).apple, 'saved')
    assert.deepEqual(await two.reserveApple(item.id), { status: 'saved' })
    let status = 200
    for (let i = 0; i < 10 && status === 200; i++) status = (await post(browser)).statusCode
    assert.equal(status, 429)
    assert.equal(creates, 1)

    const otherRun = await submit(reminder)
    await one.decide(otherRun, 'confirm')
    const { id } = await todo(otherRun)
    const race = await Promise.allSettled([
      writeApple(pools[1], writer, id, { action: 'reserve' }),
      one.reserveApple(id),
    ])
    const win = race.find((result) => result.status === 'fulfilled')
    assert.equal(win?.value.status, 'reserved')
    assert.equal(race.find((result) => result.status === 'rejected')?.reason.status, 409)
    await assert.rejects(two.claimReminder(id, true), { status: 409 })
    if (race[0] === win)
      await writeApple(db, writer, id, { action: 'release', attempt: win.value.attempt })
    else await one.releaseApple(id, win.value.attempt)
    await one.claimReminder(id)
    await assert.rejects(writeApple(db, writer, id, { action: 'reserve' }), { status: 409 })
    const attempt = await reserve(one, id)
    await assert.rejects(writeApple(db, writer, id, { action: 'complete', attempt }), { status: 409 })
    await one.releaseApple(id, attempt)
  })

  await t.test('无日期待办可导出，解绑、迁移或完成后重开都不能抢占未知结果', async () => {
    const run = await submit(ordinary)
    await one.decide(run, 'confirm')
    const { id } = await todo(run)
    await two.toggle(id, true)
    await assert.rejects(one.reserveApple(id), { status: 409 })
    await two.toggle(id, false)
    const attempts = await Promise.all([one.reserveApple(id), one.reserveApple(id)])
    assert.deepEqual(attempts.map((a) => a.status).sort(), ['recover', 'reserved'])
    const { devices } = await (await web('devices')).json()
    const device = devices.find((d: { label: string }) => d.label === '一号机')
    assert.equal((await web('devices/' + device.id, undefined, 'DELETE')).status, 200)
    await assert.rejects(one.reserveApple(id), { status: 401 })
    await migrate(db)
    await two.toggle(id, true)
    await two.toggle(id, false)
    assert.equal((await todo(run, two)).apple, 'other')
    await assert.rejects(two.reserveApple(id), { status: 409 })
    const reinstalled = new NotaClient(await pair(urls[0], await code('mobile'), '一号机'))
    await assert.rejects(reinstalled.reserveApple(id), { status: 409 })
  })
})
