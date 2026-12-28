import test from 'node:test'
import assert from 'node:assert/strict'
import { chatModel, InvalidOutput, provider, runAgent, ServiceError } from '../packages/agent/index.ts'

const preset = { NOTA_MINIMAX_KEY: 'test-minimax-key' }

test('MiniMax · 一个密钥可用于 A/B，区域限于预设地址，B 可单独换模型', () => {
  const config = provider('A', preset)
  assert.deepEqual(config, {
    base: 'https://api.minimax.cn/v1',
    model: 'MiniMax-M4',
    key: preset.NOTA_MINIMAX_KEY,
  })
  assert.deepEqual(provider('B', preset), config)
  const global = { ...preset, NOTA_MINIMAX_REGION: 'global', NOTA_MINIMAX_MODEL: 'MiniMax-M3' }
  assert.equal(provider('A', global).base, 'https://api.minimax.io/v1')
  assert.equal(provider('B', global).model, global.NOTA_MINIMAX_MODEL)
  assert.equal(provider('B', { ...global, NOTA_B_MODEL: 'MiniMax-M4' }).model, 'MiniMax-M4')
  assert.throws(() => provider('A', { ...preset, NOTA_MINIMAX_REGION: 'other' }), /REGION/)
  assert.throws(() => provider('B', { NOTA_MINIMAX_KEY: ' ' }), ServiceError)
})

test('MiniMax · 手动配置优先，显式远端和 ASR 均不借用预设密钥', () => {
  const custom = { ...preset, NOTA_A_URL: 'https://custom.invalid/v1/', NOTA_A_MODEL: 'custom' }
  assert.throws(() => provider('A', custom), /缺少模型密钥/)
  assert.throws(() => provider('B', custom), /缺少模型密钥/)
  assert.throws(() => provider('ASR', preset), /配置不完整/)
  assert.throws(
    () => provider('ASR', { ...preset, NOTA_ASR_URL: custom.NOTA_A_URL, NOTA_ASR_MODEL: 'asr' }),
    /缺少模型密钥/,
  )
  const withKey = { ...custom, NOTA_A_KEY: 'custom-key' }
  assert.deepEqual(provider('B', withKey), {
    base: 'https://custom.invalid/v1',
    model: 'custom',
    key: 'custom-key',
  })
  const other = { ...withKey, NOTA_B_URL: 'https://other.invalid/v1' }
  assert.throws(() => provider('B', other), /缺少模型密钥/)
  assert.equal(provider('B', { ...other, NOTA_B_KEY: 'other-key' }).key, 'other-key')
  assert.equal(provider('B', { ...other, NOTA_B_URL: 'http://localhost:8080/v1' }).key, undefined)
})

test('MiniMax · 代理检索后带回工具调用上下文，结果仅保留答案与引用', async (t) => {
  const requests: Request[] = []
  const action = {
    id: 'lookup',
    type: 'function',
    function: { name: 'search_notes', arguments: JSON.stringify({ query: '北辰' }) },
  }
  const first = { content: null, reasoning_content: 'context-only', tool_calls: [action] }
  const last = { content: '最终为 12 套。', reasoning_content: 'context-only', tool_calls: null }
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    requests.push(new Request(input, init))
    return Response.json({
      choices: [{ message: requests.length === 1 ? first : last }],
      usage: { total_tokens: 25 },
    })
  })
  const result = await runAgent('查北辰', 'system', chatModel(provider('B', preset)), async () => [
    { id: 'n1', text: '北辰最终 12 套。' },
  ])
  assert.equal(requests.length, 2)
  for (const request of requests) {
    assert.equal(request.url, 'https://api.minimax.cn/v1/chat/completions')
    assert.equal(request.redirect, 'error')
    assert.equal(request.headers.get('authorization'), 'Bearer ' + preset.NOTA_MINIMAX_KEY)
  }
  const payload = await requests[1].json()
  assert.equal(payload.parallel_tool_calls, false)
  assert.equal(payload.reasoning_effort, 'low')
  assert.equal(payload.temperature, undefined)
  assert.equal(payload.max_completion_tokens, 4096)
  assert.deepEqual(payload.messages[2], { role: 'assistant', ...first })
  assert.equal(payload.messages[3].tool_call_id, action.id)
  assert.equal(result.summary, last.content)
  assert.equal(result.tokens, 50)
  assert.deepEqual(
    result.sources.map((s) => s.id),
    ['n1'],
  )
  assert.doesNotMatch(JSON.stringify(result), /context-only|test-minimax-key/)
})

test('MiniMax · 不接受截断的答案，服务错误不暴露上游响应', async (t) => {
  const model = chatModel(provider('A', preset))
  const responses = [
    { choices: [{ finish_reason: 'length', message: { content: '还没写完' } }] },
    { error: { message: 'private' } },
    { base_resp: { status_code: 1008, status_msg: 'private' } },
  ]
  t.mock.method(globalThis, 'fetch', async () => Response.json(responses.shift()))
  await assert.rejects(model([]), InvalidOutput)
  for (let i = 0; i < 2; i++)
    await assert.rejects(model([]), (e) => e instanceof ServiceError && !e.message.includes('private'))
})
