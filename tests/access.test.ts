import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createAPI } from '../apps/api/http.ts'
import { sandbox } from './support.ts'

const users = { alice: 'demo-only-alice', bob: 'demo-only-bob' }
const host = 'mobile.example.invalid'
const mobileOrigin = 'https://' + host
const atom = { kind: 'atom', board: 'atoms3r', id: 'a'.repeat(32), version: '1.0.0' }
const mobile = { kind: 'mobile', label: '测试手机' }
type Headers = Record<string, string>
const bearer = (token: string) => ({ authorization: 'Bearer ' + token })

test('接入边界 · 两个 API 共用临时 PostgreSQL', async (t) => {
  const { pools, engine, close } = await sandbox()
  const [db] = pools
  let extracts = 0
  const voice = {
    key: randomBytes(32),
    extract: async () => {
      extracts++
      return [3, 4]
    },
  }
  const local = createAPI(db, engine, users, false, { voice })
  const proxy = createAPI(pools[1], engine, users, false, { mobileOrigin })
  t.after(async () => {
    await Promise.all([local.close(), proxy.close()])
    await close()
  })

  const client =
    (app: typeof local, defaults: Headers = {}) =>
    (
      url: string,
      headers: Headers = {},
      payload?: object,
      method: 'GET' | 'POST' | 'DELETE' = payload ? 'POST' : 'GET',
    ) =>
      app.inject({ method, url: '/api/' + url, headers: { ...defaults, ...headers }, payload })
  const desk = client(local)
  const remote = client(proxy, { host })
  async function login(id: keyof typeof users) {
    const res = await desk('session', {}, { id, password: users[id] })
    assert.equal(res.statusCode, 200)
    return { cookie: String(res.headers['set-cookie']).split(';')[0] }
  }
  async function code(headers: Headers, kind = 'mobile') {
    const res = await desk('devices/code', headers, { kind })
    assert.equal(res.statusCode, 200)
    return res.json().code as string
  }
  const alice = await login('alice')
  const bob = await login('bob')

  await t.test('过期、登出、错类型均不可配对，同一码并发只成功一次', async () => {
    const stale = await code(alice)
    await db.query("UPDATE nota_pair_codes SET expires=now()-interval '1 second'")
    assert.equal((await remote('pair', {}, { ...mobile, code: stale })).statusCode, 401)
    const session = await login('alice')
    const loggedOut = await code(session)
    assert.equal((await desk('session', session, undefined, 'DELETE')).statusCode, 200)
    assert.equal((await remote('pair', {}, { ...mobile, code: loggedOut })).statusCode, 401)
    const pin = await code(alice)
    assert.equal((await desk('pair', {}, { ...atom, code: pin })).statusCode, 401)
    const replies = await Promise.all(
      [desk, remote, desk, remote].map((call) => call('pair', {}, { ...mobile, code: pin })),
    )
    assert.deepEqual(replies.map((r) => r.statusCode).sort(), [200, 401, 401, 401])
  })

  await t.test('代理拒绝登录、浏览器身份、错误 Host 与硬件，手机不可创建凭据', async () => {
    const paired = await remote('pair', {}, { ...mobile, code: await code(bob) })
    assert.equal(paired.statusCode, 200)
    const phone = bearer(paired.json().token)
    assert.equal((await remote('state', phone)).json().owner, 'bob')
    const forbidden: Headers[] = [{ host: 'localhost' }, { origin: mobileOrigin }, alice]
    for (const extra of forbidden)
      assert.equal((await remote('state', { ...phone, ...extra })).statusCode, 403)
    assert.equal((await desk('state', { ...alice, host })).statusCode, 403)
    assert.equal((await remote('session', {}, { id: 'bob', password: users.bob })).statusCode, 403)
    assert.equal((await desk('session', phone, { id: 'bob', password: users.bob })).statusCode, 403)
    assert.equal((await desk('session', { ...phone, ...bob }, undefined, 'DELETE')).statusCode, 403)
    assert.equal((await remote('pair', {}, { ...atom, code: await code(bob, 'atom') })).statusCode, 403)
    assert.equal((await remote('state', { ...phone, 'x-nota-account': 'alice' })).statusCode, 409)
    assert.equal((await desk('state', { ...phone, ...alice })).statusCode, 401)
    for (const call of [desk, remote]) {
      assert.equal((await call('devices/code', phone, { kind: 'mobile' })).statusCode, 403)
      assert.equal((await call('voice', phone)).statusCode, 403)
    }
  })

  await t.test('硬件只可提交，其他账号无法接管或解除绑定', async () => {
    const paired = await desk('pair', {}, { ...atom, code: await code(alice, 'atom') })
    assert.equal(paired.statusCode, 200)
    const board = bearer(paired.json().token)
    const bare = await desk(
      'nota/runs',
      { ...board, 'idempotency-key': randomUUID() },
      { text: '跳过核对' },
    )
    assert.equal(bare.statusCode, 403)
    const request = await desk(
      'nota/runs',
      { ...board, 'idempotency-key': randomUUID() },
      { text: '测试', wav: readFileSync('fixtures/audio/direct.wav').toString('base64') },
    )
    assert.equal(request.statusCode, 202)
    const path = 'nota/runs/' + request.json().id
    for (const route of ['state', 'devices', 'voice', 'examples/direct', path, path + '/audio'])
      assert.equal((await desk(route, board)).statusCode, 403, route)
    assert.equal((await desk(path + '/confirm', board, {})).statusCode, 403)
    assert.equal((await desk('devices/code', board, { kind: 'mobile' })).statusCode, 403)
    assert.equal((await remote('device', board)).statusCode, 401)
    assert.equal((await desk(path, bob)).statusCode, 404)
    assert.equal((await desk('pair', {}, { ...atom, code: await code(bob, 'atom') })).statusCode, 409)
    const device = (await desk('devices', alice))
      .json()
      .devices.find((d: { kind: string }) => d.kind === 'atom')
    await desk('devices/' + device.id, bob, undefined, 'DELETE')
    assert.equal((await desk('device', board)).json().owner, 'alice')
    await db.query("UPDATE nota_devices SET expires=now()-interval '1 second' WHERE id=$1", [device.id])
    assert.equal((await desk('device', board)).statusCode, 401)
  })

  await t.test('声纹须主动同意，跨账号复制和篡改无效，删除后不可比对', async () => {
    const wav = readFileSync('fixtures/audio/remember.wav').toString('base64')
    const clip = { wav, consent: true }
    for (const route of ['voice/enroll', 'voice/compare'])
      assert.equal((await desk(route, alice, { wav, consent: false })).statusCode, 400)
    assert.equal((await desk('nota/preview', alice, { wav })).statusCode, 403)
    const silent = Buffer.from(wav, 'base64').fill(0, 44).toString('base64')
    assert.equal((await desk('voice/enroll', alice, { wav: silent, consent: true })).statusCode, 422)
    assert.equal(extracts, 0)
    assert.equal((await desk('voice/enroll', alice, clip)).statusCode, 200)
    assert.equal((await desk('voice/enroll', alice, clip)).statusCode, 409)
    assert.deepEqual((await desk('voice/compare', alice, clip)).json(), { similar: true })
    assert.equal((await desk('voice/compare', bob, clip)).statusCode, 409)
    await db.query(
      "INSERT INTO nota_voiceprints(owner,template) SELECT 'bob',template FROM nota_voiceprints WHERE owner='alice'",
    )
    assert.equal((await desk('voice/compare', bob, clip)).statusCode, 409)
    await db.query("UPDATE nota_voiceprints SET template=substring(template FROM 2) WHERE owner='alice'")
    assert.equal((await desk('voice/compare', alice, clip)).statusCode, 409)
    assert.equal((await desk('voice', alice, undefined, 'DELETE')).statusCode, 200)
    assert.deepEqual((await desk('voice', alice)).json(), { enabled: true, enrolled: false })
    assert.equal((await desk('voice', bob)).json().enrolled, true)
    assert.equal((await desk('voice/compare', alice, clip)).statusCode, 409)
  })
})
