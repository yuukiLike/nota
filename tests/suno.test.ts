import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { connectSuno, prepareOriginal, SunoError } from '../packages/suno/index.ts'
import { endpoint, sunoFetch } from '../packages/suno/oauth.ts'

const issuer = 'https://studio-api-prod.suno.com/api/v2/external/oauth'
const tool = {
  name: 'create_song',
  inputSchema: {
    type: 'object' as const,
    properties: { prompt: { type: 'string', maxLength: 12 } },
    required: ['prompt'],
  },
}
test('Suno · 仅准备唯一匹配且通过参数校验的原创请求', () => {
  for (const tools of [
    [],
    [tool, tool],
    [{ ...tool, name: 'upload' }],
    [{ ...tool, inputSchema: { ...tool.inputSchema, required: ['audio_id'] } }],
  ])
    assert.throws(() => prepareOriginal(tools, 'test'), SunoError)
  for (const text of ['   ', 'x'.repeat(13)])
    assert.throws(() => prepareOriginal([tool], text), SunoError)
  assert.deepEqual(prepareOriginal([tool], ' test '), { name: tool.name, arguments: { prompt: 'test' } })
})

// Real loopback callback and MCP SDK, fake remote discovery, registration, token exchange and RPC.
async function mockSession(t: TestContext, mode: 'list' | 'create', failCall = false) {
  const loopback = globalThis.fetch
  const calls: string[] = []
  const statuses: number[] = []
  let challenge = ''
  let scope = ''
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init: RequestInit) => {
    assert.equal(init.redirect, 'error')
    if (String(url).includes('/.well-known/oauth-protected-resource/'))
      return Response.json({ resource: endpoint, authorization_servers: [issuer] })
    if (String(url).includes('/.well-known/oauth-authorization-server/'))
      return Response.json({
        issuer,
        authorization_endpoint: issuer + '/authorize/',
        registration_endpoint: issuer + '/register/',
        token_endpoint: issuer + '/token/',
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
      })
    if (String(url) === issuer + '/register/')
      return Response.json({ ...JSON.parse(String(init.body)), client_id: 'test' })
    if (String(url) === issuer + '/token/') {
      const params = new URLSearchParams(String(init.body))
      assert.equal(params.get('code'), 'good')
      assert.equal(
        createHash('sha256').update(params.get('code_verifier')!).digest('base64url'),
        challenge,
      )
      return Response.json({ token_type: 'Bearer', access_token: 'fake' })
    }
    assert.equal(String(url), endpoint)
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fake')
    if (init.method === 'GET') return new Response(null, { status: 405 })
    const { method, params, id } = JSON.parse(String(init.body))
    const send = (result: object) => Response.json({ jsonrpc: '2.0', result, id })
    if (method === 'initialize')
      return send({
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'mock', version: '1' },
      })
    if (method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (method === 'tools/list')
      return send(params.cursor ? { tools: [tool] } : { tools: [], nextCursor: '2' })
    assert.equal(method, 'tools/call')
    calls.push(params.name)
    if (failCall) throw new Error('sensitive upstream error')
    return send({ content: [] })
  })

  const session = await connectSuno(mode, async (url) => {
    const params = url.searchParams
    scope = params.get('scope')!
    challenge = params.get('code_challenge')!
    const redirect = new URL(params.get('redirect_uri')!)
    assert.equal(redirect.hostname, '127.0.0.1')
    assert.equal(params.get('code_challenge_method'), 'S256')
    for (const state of ['bad', params.get('state')!]) {
      redirect.searchParams.set('state', state)
      redirect.searchParams.set('code', state === 'bad' ? 'bad' : 'good')
      statuses.push((await loopback(redirect)).status)
    }
  })
  t.after(() => session.close())
  assert.deepEqual(statuses, [400, 200])
  assert.deepEqual(session.tools, [tool])
  return { session, calls, scope }
}

test('Suno · 仅查看工具时不申请支出权限，拒绝执行和跨站地址', { timeout: 5000 }, async (t) => {
  const { session, calls, scope } = await mockSession(t, 'list')
  assert.equal(scope, 'api:v0')
  await assert.rejects(
    session.createOriginal('test', async () => true),
    /仅用于查看/,
  )
  await assert.rejects(sunoFetch('https://invalid.example/mcp'), SunoError)
  assert.deepEqual(calls, [])
})

test('Suno · 模拟确认和取消，每次授权至多提交一次', { timeout: 5000 }, async (t) => {
  const { session, calls, scope } = await mockSession(t, 'create')
  assert.match(scope, /credits:spend/)
  assert.equal(await session.createOriginal('test', async () => false), false)
  assert.deepEqual(calls, [])
  assert.equal(await session.createOriginal('test', async () => true), true)
  await assert.rejects(
    session.createOriginal('test', async () => true),
    /已提交过/,
  )
  assert.deepEqual(calls, [tool.name])
})

test('Suno · 提交后失联时不泄露错误详情，不重试扣费请求', { timeout: 5000 }, async (t) => {
  const { session, calls } = await mockSession(t, 'create', true)
  const submit = () => session.createOriginal('test', async () => true)
  await assert.rejects(
    submit,
    (error) => error instanceof SunoError && !error.message.includes('sensitive'),
  )
  await assert.rejects(submit, /已提交过/)
  assert.deepEqual(calls, [tool.name])
})
