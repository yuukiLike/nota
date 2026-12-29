import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkProxyOrigins, createAPI, demoUsers } from '../apps/api/http.ts'
import { sandbox } from './support.ts'

const users = { alice: 'demo-only-alice', bob: 'demo-only-bob' }
const mobileOrigin = 'https://mobile.example.invalid'
const bridgeOrigin = 'https://atom.example.invalid:8443'
const board = { id: 'a'.repeat(32), board: 'atoms3r', version: '1.0.0' }
const wav = readFileSync('fixtures/audio/direct.wav', 'base64')

test('远程入口仅支持独立的 HTTPS 域名', () => {
  checkProxyOrigins(undefined, bridgeOrigin)
  checkProxyOrigins(mobileOrigin, bridgeOrigin)
  for (const origin of [
    'http://atom.example.invalid',
    'https://user@atom.example.invalid',
    bridgeOrigin + '/',
    bridgeOrigin + '/api',
    bridgeOrigin + '?test',
    bridgeOrigin + '#test',
    'invalid',
  ]) {
    assert.throws(() => checkProxyOrigins(undefined, origin), /HTTPS/)
  }
  for (const sameHost of [mobileOrigin, mobileOrigin + ':8443', mobileOrigin + '.']) {
    assert.throws(() => checkProxyOrigins(mobileOrigin, sameHost), /不同域名/)
  }
})

test('独立 ATOM 与手机代理共用账号，限制设备类型和允许的操作', async (t) => {
  const { pools, engine, close } = await sandbox()
  const local = createAPI(pools[0], engine, users, false)
  const mobile = createAPI(pools[1], engine, users, false, { mobileOrigin })
  const hardware = createAPI(
    pools[1],
    { ...engine, localAsr: true, asr: async () => '帮我建一条买电池的待办。' },
    users,
    false,
    { bridgeOrigin },
  )
  t.after(async () => {
    await Promise.all([local.close(), mobile.close(), hardware.close()])
    await close()
  })
  assert.throws(() => createAPI(pools[0], engine, demoUsers, false, { bridgeOrigin }), /独立账号/)
  assert.throws(() => createAPI(pools[0], engine, { ...demoUsers }, false, { bridgeOrigin }), /独立账号/)
  assert.throws(() => createAPI(pools[0], engine, users, true, { bridgeOrigin }), /不能开放网页/)
  assert.throws(
    () => createAPI(pools[0], engine, users, false, { bridgeOrigin, mobileOrigin }),
    /分别监听/,
  )

  function client(app: typeof local, origin: string) {
    const host = new URL(origin).host
    return (
      method: 'GET' | 'HEAD' | 'POST' | 'PATCH' | 'DELETE',
      path: string,
      headers: Record<string, string> = {},
      payload?: object,
    ) => app.inject({ method, url: '/api/' + path, headers: { host, ...headers }, payload })
  }
  const desk = client(local, 'http://localhost')
  const phone = client(mobile, mobileOrigin)
  const bridge = client(hardware, bridgeOrigin)
  async function login(id: keyof typeof users) {
    const res = await desk('POST', 'session', {}, { id, password: users[id] })
    assert.equal(res.statusCode, 200)
    return { cookie: String(res.headers['set-cookie']).split(';')[0] }
  }
  async function pin(session: { cookie: string }, kind: 'atom' | 'mobile') {
    const res = await desk('POST', 'devices/code', session, { kind })
    assert.equal(res.statusCode, 200)
    return res.json().code
  }
  const alice = await login('alice')
  const bob = await login('bob')
  const pairBoard = { kind: 'atom', ...board, code: await pin(alice, 'atom') }
  const pairPhone = { kind: 'mobile', label: '手机', code: await pin(alice, 'mobile') }
  assert.equal((await phone('POST', 'pair', {}, pairBoard)).statusCode, 403)
  assert.equal((await bridge('POST', 'pair', {}, pairPhone)).statusCode, 403)
  const connected = await bridge('POST', 'pair', {}, pairBoard)
  const paired = await phone('POST', 'pair', {}, pairPhone)
  assert.equal(connected.statusCode, 200)
  assert.equal(paired.statusCode, 200)
  const atomToken = { authorization: 'Bearer ' + connected.json().token }
  const phoneToken = { authorization: 'Bearer ' + paired.json().token }

  await t.test('拒绝其他 Host、浏览器请求和未开放的方法或路由', async () => {
    const forbidden: Record<string, string>[] = [
      { host: 'atom.example.invalid' },
      { host: '127.0.0.1:3004', 'x-forwarded-host': new URL(bridgeOrigin).host },
      { host: new URL(mobileOrigin).host },
      { origin: bridgeOrigin },
      { 'sec-fetch-site': 'same-origin' },
      { 'sec-fetch-dest': 'document' },
      alice,
    ]
    for (const extra of forbidden) {
      assert.equal((await bridge('GET', 'device', { ...atomToken, ...extra })).statusCode, 403)
    }
    for (const path of [
      'state',
      'devices',
      'config',
      'voice',
      'examples/direct',
      'nota/events',
      'nota/changes',
    ]) {
      assert.equal((await bridge('GET', path, atomToken)).statusCode, 403, path)
    }
    for (const path of [
      'session',
      'devices/code',
      'nota/history/search',
      'nota/runs/' + randomUUID() + '/verify',
    ]) {
      assert.equal((await bridge('POST', path, atomToken, {})).statusCode, 403, path)
    }
    assert.equal((await bridge('DELETE', 'device', atomToken)).statusCode, 403)
    assert.equal((await bridge('HEAD', 'device', atomToken)).statusCode, 403)
    assert.equal((await bridge('GET', 'device')).statusCode, 401)
  })

  await t.test('凭据按设备和账号校验，同一账号的手机可以读取录音便签', async () => {
    assert.equal((await phone('GET', 'device', atomToken)).statusCode, 401)
    assert.equal((await bridge('GET', 'device', phoneToken)).statusCode, 401)
    assert.equal((await bridge('POST', 'nota/preview', phoneToken, { wav })).statusCode, 401)
    const other = { ...atomToken, 'x-nota-account': 'bob' }
    assert.equal((await bridge('GET', 'device', other)).statusCode, 409)
    assert.equal((await bridge('PATCH', 'device/board', other, board)).statusCode, 409)
    const steal = await bridge('POST', 'pair', {}, { ...pairBoard, code: await pin(bob, 'atom') })
    assert.equal(steal.statusCode, 409)
    const profile = await bridge('GET', 'device', atomToken)
    assert.equal(profile.json().kind, 'atom')
    assert.equal(profile.json().owner, 'alice')
    assert.equal((await bridge('PATCH', 'device/board', atomToken, board)).statusCode, 200)
    const preview = await bridge('POST', 'nota/preview', atomToken, { wav })
    assert.deepEqual(preview.json(), { text: '帮我建一条买电池的待办。' })
    const headers = { ...atomToken, 'idempotency-key': randomUUID() }
    assert.equal((await bridge('POST', 'nota/runs', headers, { text: '仅文字' })).statusCode, 403)
    const result = await bridge('POST', 'nota/runs', headers, { ...preview.json(), wav })
    assert.equal(result.statusCode, 202)
    const path = 'nota/runs/' + result.json().id
    assert.equal((await bridge('GET', path, atomToken)).statusCode, 403)
    assert.equal((await desk('GET', path, bob)).statusCode, 404)
    const state = (await phone('GET', 'state', phoneToken)).json()
    assert.equal(state.used, 1)
    assert.equal(state.runs[0].id, result.json().id)
    assert.equal(state.runs[0].source.kind, 'atom')
    assert.equal(state.runs[0].verified, false)
    const device = 'devices/' + state.runs[0].source.id
    await desk('DELETE', device, alice)
    assert.equal((await bridge('GET', 'device', atomToken)).statusCode, 401)
    assert.equal((await phone('GET', 'state', phoneToken)).statusCode, 200)
  })
})
