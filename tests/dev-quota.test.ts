import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { pair } from '@nota/client'
import { createAPI } from '../apps/api/http.ts'
import { claim, finish, step } from '../apps/api/worker.ts'
import { sandbox } from './support.ts'

test('本地开发重置只释放当前账号今日额度，保留任务、录音和待办', async (t) => {
  const { urls, pools, engine, close } = await sandbox()
  const users = { alice: 'demo-only-alice', bob: 'demo-only-bob' }
  const apps = pools.map((pool) => createAPI(pool, engine, users, true, { devQuota: true }))
  const normal = createAPI(pools[0], engine, users)
  t.after(async () => {
    await Promise.all([...apps, normal].map((app) => app.close()))
    await close()
  })

  const origin = urls[0]
  const host = new URL(origin).host
  const [app, peer] = apps
  const post = (url: string, headers: Record<string, string>, payload: object = {}, instance = app) =>
    instance.inject({ method: 'POST', url, headers, payload })
  async function login(id: keyof typeof users) {
    const session = await post('/api/session', { host }, { id, password: users[id] })
    assert.equal(session.statusCode, 200)
    return { host, origin, cookie: 'nota_sid=' + session.cookies[0].value, 'x-nota-account': id }
  }
  const alice = await login('alice')
  const bob = await login('bob')
  const state = async (headers: Record<string, string> = alice) =>
    (await peer.inject({ method: 'GET', url: '/api/state', headers })).json()
  const submit = (payload: object, key = randomUUID(), instance = app, headers = alice) =>
    post('/api/nota/runs', { ...headers, 'idempotency-key': key }, payload, instance)
  const url = '/api/dev/quota/reset'
  const reset = (
    headers: Record<string, string> = alice,
    payload: object = {},
    remoteAddress = '127.0.0.1',
  ) => app.inject({ method: 'POST', url, headers, payload, remoteAddress })

  const key = randomUUID()
  const draft = { text: '帮我建一条买电池的待办。' }
  const { id } = (await submit(draft, key)).json()
  assert.ok(await step(pools[0], engine))
  const confirm = await post('/api/nota/runs/' + id + '/confirm', alice)
  assert.equal(confirm.statusCode, 200)
  const clip = {
    recordingId: randomUUID(),
    text: '备货',
    wav: readFileSync('fixtures/audio/direct.wav', 'base64'),
  }
  const voice = (await submit(clip)).json()
  const running = await claim(pools[0])
  assert.ok(running)
  assert.equal(running.id, voice.id)
  const yesterday = (await submit({ text: '昨日记录' })).json().id
  await pools[0].query('UPDATE nota_runs SET bill_day=bill_day-1 WHERE id=$1', [yesterday])
  await Promise.all(Array.from({ length: 8 }, () => submit({ text: '待处理' })))
  await submit(draft, key, peer, bob)
  const code = await post('/api/devices/code', alice, { kind: 'mobile' })
  const phone = await pair(urls[0], code.json().code, '测试手机')
  const bearer = { host, origin, authorization: 'Bearer ' + phone.token }
  assert.ok(!(await state(bearer)).devQuota)
  const before = await state()
  assert.equal(before.devQuota, true)
  assert.equal(before.used, 10)
  assert.equal(before.todos.length, 1)
  assert.equal((await submit(draft)).statusCode, 429)

  assert.equal((await post(url, alice, {}, normal)).statusCode, 404)
  assert.equal((await reset(bearer)).statusCode, 403)
  assert.equal((await reset({ ...alice, cookie: '' })).statusCode, 401)
  assert.equal((await reset({ host, origin, cookie: alice.cookie })).statusCode, 403)
  assert.equal((await reset({ host, cookie: alice.cookie, 'x-nota-account': 'alice' })).statusCode, 403)
  assert.equal((await reset({ ...alice, origin: 'http://localhost:3001' })).statusCode, 403)
  assert.equal((await reset({ ...alice, 'x-forwarded-for': '192.0.2.1' })).statusCode, 403)
  assert.equal((await reset(alice, {}, '192.0.2.1')).statusCode, 403)
  assert.equal((await reset({ ...alice, 'x-nota-account': 'bob' })).statusCode, 409)
  assert.equal((await reset(alice, { owner: 'bob' })).statusCode, 400)
  assert.equal((await state()).used, 10)

  assert.deepEqual((await reset()).json(), { ok: true })
  assert.deepEqual(await state(), { ...before, used: 0 })
  const prior = await pools[1].query('SELECT quota_reset_at FROM nota_runs WHERE id=$1', [yesterday])
  assert.equal(prior.rows[0].quota_reset_at, null)
  assert.equal((await state(bob)).used, 1)
  assert.equal((await state(bearer)).used, 0)
  assert.equal((await submit(draft, key)).json().id, id)
  assert.equal((await submit(clip)).json().id, voice.id)
  assert.equal((await state()).used, 0)
  const race = await Promise.all(
    Array.from({ length: 24 }, (_, i) => submit(draft, randomUUID(), apps[i % 2])),
  )
  assert.equal(race.filter((r) => r.statusCode === 202).length, 10)
  assert.equal(race.filter((r) => r.statusCode === 429).length, 14)
  assert.ok(await finish(pools[1], running, '旧任务失败'))
  assert.equal((await state()).used, 10)
  assert.deepEqual((await reset()).json(), { ok: true })
  assert.equal((await state()).used, 0)
})
